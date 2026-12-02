import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredAuthUser {
  uid: string;
  email: string;
  emailLower: string;
  passwordHash: string;
  displayName: string;
  photoUrl: string;
  isAdmin: boolean;
  resetCodeHash?: string;
  resetCodeExpiresAt?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSession {
  tokenHash: string;
  uid: string;
  rememberMe: boolean;
  expiresAt: number;
  createdAt: string;
}

export interface StoredDirectoryEntry {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  businessName: string;
  loginCount: number;
  firstLoginAt: string;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantLedgerData {
  settings: Record<string, unknown> | null;
  profile: Record<string, unknown> | null;
  receiptTemplate: Record<string, unknown> | null;
  businesses: Array<Record<string, unknown>>;
  businessesCleared: boolean;
  expenseCategories: Array<Record<string, unknown>>;
  categoriesSeeded: boolean;
  expenses: Array<Record<string, unknown>>;
  products: Array<Record<string, unknown>>;
  customers: Array<Record<string, unknown>>;
  businessPartners: Array<Record<string, unknown>>;
  personalLoans: Array<Record<string, unknown>>;
  pathaoParcels: Array<Record<string, unknown>>;
  customerReceipts: Array<Record<string, unknown>>;
  activityLogs: Array<Record<string, unknown>>;
}

const DATA_ROOT = path.resolve(process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data'));
const SYSTEM_DIR = path.join(DATA_ROOT, 'system');
const TENANTS_DIR = path.join(DATA_ROOT, 'tenants');

const USERS_FILE = path.join(SYSTEM_DIR, 'auth-users.json');
const SESSIONS_FILE = path.join(SYSTEM_DIR, 'sessions.json');
const DIRECTORY_FILE = path.join(SYSTEM_DIR, 'directory.json');

const locks = new Map<string, Promise<unknown>>();

export function getDataRootDir(): string {
  return DATA_ROOT;
}

export function isSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function assertSafeId(id: string, label = 'identifier'): string {
  const clean = String(id || '').trim();
  if (!isSafeId(clean)) {
    throw new Error(`Invalid ${label}.`);
  }
  return clean;
}

export function generateServerId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14) || 'id';
  return `${cleanPrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

export function withStorageLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(lockKey) || Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(
    () => {
      if (locks.get(lockKey) === settled) {
        locks.delete(lockKey);
      }
    },
    () => {
      if (locks.get(lockKey) === settled) {
        locks.delete(lockKey);
      }
    }
  );
  locks.set(lockKey, settled);
  return next;
}

async function ensureDir(dirPath: string): Promise<void> {
  await fs.promises.mkdir(dirPath, { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return fallback;
    throw err;
  }
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDir(dir);
  const tmpFile = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
  );
  await fs.promises.writeFile(tmpFile, JSON.stringify(data), 'utf8');
  await fs.promises.rename(tmpFile, filePath);
}

export async function initializeStorageDirectories(): Promise<void> {
  await ensureDir(SYSTEM_DIR);
  await ensureDir(TENANTS_DIR);
}

export async function readAuthUsers(): Promise<StoredAuthUser[]> {
  return readJsonFile<StoredAuthUser[]>(USERS_FILE, []);
}

export async function mutateAuthUsers<T>(
  mutator: (users: StoredAuthUser[]) => Promise<{ next: StoredAuthUser[]; result: T }> | { next: StoredAuthUser[]; result: T }
): Promise<T> {
  return withStorageLock('system:users', async () => {
    const users = await readAuthUsers();
    const { next, result } = await mutator(users);
    await writeJsonAtomic(USERS_FILE, next);
    return result;
  });
}

export async function readSessions(): Promise<StoredSession[]> {
  const sessions = await readJsonFile<StoredSession[]>(SESSIONS_FILE, []);
  const now = Date.now();
  return sessions.filter((s) => s.expiresAt > now);
}

export async function mutateSessions<T>(
  mutator: (sessions: StoredSession[]) => Promise<{ next: StoredSession[]; result: T }> | { next: StoredSession[]; result: T }
): Promise<T> {
  return withStorageLock('system:sessions', async () => {
    const now = Date.now();
    const existing = (await readJsonFile<StoredSession[]>(SESSIONS_FILE, [])).filter(
      (s) => s.expiresAt > now
    );
    const { next, result } = await mutator(existing);
    await writeJsonAtomic(SESSIONS_FILE, next.filter((s) => s.expiresAt > now));
    return result;
  });
}

export async function readDirectoryEntries(): Promise<StoredDirectoryEntry[]> {
  return readJsonFile<StoredDirectoryEntry[]>(DIRECTORY_FILE, []);
}

export async function mutateDirectoryEntries<T>(
  mutator: (
    entries: StoredDirectoryEntry[]
  ) => Promise<{ next: StoredDirectoryEntry[]; result: T }> | { next: StoredDirectoryEntry[]; result: T }
): Promise<T> {
  return withStorageLock('system:directory', async () => {
    const entries = await readDirectoryEntries();
    const { next, result } = await mutator(entries);
    await writeJsonAtomic(DIRECTORY_FILE, next);
    return result;
  });
}

function emptyLedger(): TenantLedgerData {
  return {
    settings: null,
    profile: null,
    receiptTemplate: null,
    businesses: [],
    businessesCleared: false,
    expenseCategories: [],
    categoriesSeeded: false,
    expenses: [],
    products: [],
    customers: [],
    businessPartners: [],
    personalLoans: [],
    pathaoParcels: [],
    customerReceipts: [],
    activityLogs: [],
  };
}

function tenantDir(uid: string): string {
  const safeUid = assertSafeId(uid, 'user ID');
  return path.join(TENANTS_DIR, safeUid);
}

function tenantLedgerPath(uid: string): string {
  return path.join(tenantDir(uid), 'ledger.json');
}

function tenantBlobPath(uid: string, kind: 'receipts' | 'photos', parentId: string, assetId?: string): string {
  const safeParent = assertSafeId(parentId, 'record ID');
  const blobsDir = path.join(tenantDir(uid), 'blobs', kind, safeParent);
  if (!assetId) return blobsDir;
  const safeAsset = assertSafeId(assetId, 'asset ID');
  return path.join(blobsDir, `${safeAsset}.json`);
}

export async function readTenantLedger(uid: string): Promise<TenantLedgerData> {
  const raw = await readJsonFile<Partial<TenantLedgerData>>(tenantLedgerPath(uid), {});
  return {
    ...emptyLedger(),
    ...raw,
    businesses: Array.isArray(raw.businesses) ? raw.businesses : [],
    expenseCategories: Array.isArray(raw.expenseCategories) ? raw.expenseCategories : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
    products: Array.isArray(raw.products) ? raw.products : [],
    customers: Array.isArray(raw.customers) ? raw.customers : [],
    businessPartners: Array.isArray(raw.businessPartners) ? raw.businessPartners : [],
    personalLoans: Array.isArray(raw.personalLoans) ? raw.personalLoans : [],
    pathaoParcels: Array.isArray(raw.pathaoParcels) ? raw.pathaoParcels : [],
    customerReceipts: Array.isArray(raw.customerReceipts) ? raw.customerReceipts : [],
    activityLogs: Array.isArray(raw.activityLogs) ? raw.activityLogs : [],
  };
}

export async function mutateTenantLedger<T>(
  uid: string,
  mutator: (
    ledger: TenantLedgerData
  ) => Promise<{ next: TenantLedgerData; result: T }> | { next: TenantLedgerData; result: T }
): Promise<T> {
  const safeUid = assertSafeId(uid, 'user ID');
  return withStorageLock(`tenant:${safeUid}`, async () => {
    const current = await readTenantLedger(safeUid);
    const { next, result } = await mutator(current);
    await writeJsonAtomic(tenantLedgerPath(safeUid), next);
    return result;
  });
}

export async function listTenantBlobs(
  uid: string,
  kind: 'receipts' | 'photos',
  parentId: string
): Promise<Array<Record<string, unknown>>> {
  const dir = tenantBlobPath(uid, kind, parentId);
  try {
    const names = await fs.promises.readdir(dir);
    const items: Array<Record<string, unknown>> = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const item = await readJsonFile<Record<string, unknown> | null>(path.join(dir, name), null);
      if (item) items.push(item);
    }
    return items.sort((a, b) => {
      const am = Date.parse(String(a.createdAt || '')) || 0;
      const bm = Date.parse(String(b.createdAt || '')) || 0;
      return am - bm;
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return [];
    throw err;
  }
}

export async function saveTenantBlob(
  uid: string,
  kind: 'receipts' | 'photos',
  parentId: string,
  assetId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const filePath = tenantBlobPath(uid, kind, parentId, assetId);
  await writeJsonAtomic(filePath, payload);
}

export async function deleteTenantBlob(
  uid: string,
  kind: 'receipts' | 'photos',
  parentId: string,
  assetId: string
): Promise<void> {
  const filePath = tenantBlobPath(uid, kind, parentId, assetId);
  await fs.promises.rm(filePath, { force: true });
}

export async function deleteAllTenantBlobs(
  uid: string,
  kind: 'receipts' | 'photos',
  parentId: string
): Promise<void> {
  const dir = tenantBlobPath(uid, kind, parentId);
  await fs.promises.rm(dir, { recursive: true, force: true });
}

export async function listAllTenantLedgers(): Promise<Array<{ uid: string; ledger: TenantLedgerData }>> {
  try {
    const entries = await fs.promises.readdir(TENANTS_DIR, { withFileTypes: true });
    const results: Array<{ uid: string; ledger: TenantLedgerData }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
      const ledger = await readTenantLedger(entry.name);
      results.push({ uid: entry.name, ledger });
    }
    return results;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return [];
    throw err;
  }
}
