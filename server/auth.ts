import crypto from 'node:crypto';
import type express from 'express';
import {
  generateServerId,
  mutateAuthUsers,
  mutateDirectoryEntries,
  mutateSessions,
  readAuthUsers,
  readSessions,
  type StoredAuthUser,
} from './storage.ts';

export const SESSION_COOKIE_NAME = 'ektally_session';
const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SHORT_MS = 24 * 60 * 60 * 1000;

export interface AuthenticatedUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  isAdmin: boolean;
  emailVerified: boolean;
}

export interface AuthedRequest extends express.Request {
  authUser?: AuthenticatedUser;
  authTokenHash?: string;
}

const DEFAULT_ADMIN_EMAILS = ['shihabahmmed700@gmail.com'];

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const configured = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const allowed = configured.length > 0 ? configured : DEFAULT_ADMIN_EMAILS;
  return allowed.includes(email.trim().toLowerCase());
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = String(storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isHttpsRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (proto === 'https') return true;
  const ssl = String(req.headers['x-forwarded-ssl'] || req.headers['front-end-https'] || '')
    .trim()
    .toLowerCase();
  return ssl === 'on' || ssl === 'true' || ssl === '1';
}

export function setSessionCookie(
  req: express.Request,
  res: express.Response,
  rawToken: string,
  rememberMe: boolean
): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (rememberMe) {
    parts.push(`Max-Age=${Math.floor(SESSION_TTL_REMEMBER_MS / 1000)}`);
  }
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: express.Request, res: express.Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function toPublicAuthUser(u: StoredAuthUser): AuthenticatedUser {
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoUrl || '',
    isAdmin: Boolean(u.isAdmin || isAdminEmail(u.email)),
    emailVerified: true,
  };
}

export async function createSessionForUser(
  uid: string,
  rememberMe: boolean
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashOpaqueToken(rawToken);
  const now = Date.now();
  const ttl = rememberMe ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS;
  await mutateSessions((sessions) => {
    const trimmed = sessions.filter((s) => s.uid === uid).slice(-9);
    const others = sessions.filter((s) => s.uid !== uid);
    return {
      next: [
        ...others,
        ...trimmed,
        {
          tokenHash,
          uid,
          rememberMe,
          expiresAt: now + ttl,
          createdAt: new Date(now).toISOString(),
        },
      ],
      result: undefined,
    };
  });
  return rawToken;
}

export async function revokeSessionByHash(tokenHash: string): Promise<void> {
  await mutateSessions((sessions) => ({
    next: sessions.filter((s) => s.tokenHash !== tokenHash),
    result: undefined,
  }));
}

export async function resolveSessionUser(
  req: express.Request
): Promise<{ user: AuthenticatedUser; tokenHash: string } | null> {
  let rawToken = '';
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    rawToken = authHeader.slice(7).trim();
  }
  if (!rawToken) {
    const cookies = parseCookies(req);
    rawToken = cookies[SESSION_COOKIE_NAME] || '';
  }
  if (!rawToken) return null;

  const tokenHash = hashOpaqueToken(rawToken);
  const sessions = await readSessions();
  const matchedSession = sessions.find((s) => s.tokenHash === tokenHash);
  if (!matchedSession || matchedSession.expiresAt <= Date.now()) {
    return null;
  }

  const users = await readAuthUsers();
  const matchedUser = users.find((u) => u.uid === matchedSession.uid);
  if (!matchedUser) return null;

  return {
    user: toPublicAuthUser(matchedUser),
    tokenHash,
  };
}

export function enforceCsrfHeader(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const hasBearer = String(req.headers.authorization || '').toLowerCase().startsWith('bearer ');
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (hasBearer || requestedWith === 'XMLHttpRequest') {
    next();
    return;
  }
  res.status(403).json({
    error: 'Missing required security header (X-Requested-With).',
  });
}

export async function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const resolved = await resolveSessionUser(req);
    if (!resolved) {
      res.status(401).json({ error: 'Authentication required. Please sign in again.' });
      return;
    }
    (req as AuthedRequest).authUser = resolved.user;
    (req as AuthedRequest).authTokenHash = resolved.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const authed = (req as AuthedRequest).authUser;
  if (!authed) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!authed.isAdmin) {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  next();
}

export async function recordUserLoginDirectory(
  user: AuthenticatedUser,
  defaults?: { businessName?: string; ownerName?: string },
  incrementLoginCount = true
): Promise<void> {
  const nowIso = new Date().toISOString();
  const displayName = (defaults?.ownerName?.trim() || user.displayName || user.email.split('@')[0] || 'User').slice(0, 120);
  const businessName = (defaults?.businessName?.trim() || 'EkTally').slice(0, 140);

  await mutateDirectoryEntries((entries) => {
    const idx = entries.findIndex((e) => e.userId === user.uid);
    if (idx === -1) {
      const entry = {
        id: user.uid,
        userId: user.uid,
        email: user.email.slice(0, 254),
        displayName,
        businessName,
        loginCount: 1,
        firstLoginAt: nowIso,
        lastLoginAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return { next: [...entries, entry], result: undefined };
    }

    const existing = entries[idx];
    const nextEntry = {
      ...existing,
      email: user.email.slice(0, 254),
      displayName: displayName || existing.displayName,
      businessName: businessName || existing.businessName || 'EkTally',
      loginCount: incrementLoginCount
        ? Math.min(1000000, (existing.loginCount || 1) + 1)
        : Math.max(1, existing.loginCount || 1),
      lastLoginAt: incrementLoginCount ? nowIso : existing.lastLoginAt || nowIso,
      updatedAt: nowIso,
    };
    const next = [...entries];
    next[idx] = nextEntry;
    return { next, result: undefined };
  });
}

export async function registerUserAccount(input: {
  email: string;
  password: string;
  displayName: string;
}): Promise<StoredAuthUser> {
  const cleanEmail = input.email.trim().slice(0, 254);
  const emailLower = cleanEmail.toLowerCase();
  const cleanName = input.displayName.trim().slice(0, 120) || cleanEmail.split('@')[0] || 'Owner';
  const nowIso = new Date().toISOString();

  return mutateAuthUsers((users) => {
    if (users.some((u) => u.emailLower === emailLower)) {
      const err = new Error('An account with this email already exists.') as Error & { code?: string };
      err.code = 'auth/email-already-in-use';
      throw err;
    }
    const uid = generateServerId('usr');
    const created: StoredAuthUser = {
      uid,
      email: cleanEmail,
      emailLower,
      passwordHash: hashPassword(input.password),
      displayName: cleanName,
      photoUrl: '',
      isAdmin: isAdminEmail(cleanEmail),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return { next: [...users, created], result: created };
  });
}
