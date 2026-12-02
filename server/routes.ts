import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import {
  type AuthedRequest,
  clearSessionCookie,
  createSessionForUser,
  enforceCsrfHeader,
  hashOpaqueToken,
  hashPassword,
  isAdminEmail,
  recordUserLoginDirectory,
  registerUserAccount,
  requireAdmin,
  requireAuth,
  resolveSessionUser,
  revokeSessionByHash,
  setSessionCookie,
  toPublicAuthUser,
  verifyPassword,
} from './auth.ts';
import {
  assertSafeId,
  deleteAllTenantBlobs,
  deleteTenantBlob,
  generateServerId,
  listAllTenantLedgers,
  listTenantBlobs,
  mutateAuthUsers,
  mutateDirectoryEntries,
  mutateTenantLedger,
  readAuthUsers,
  readDirectoryEntries,
  readTenantLedger,
  saveTenantBlob,
  type TenantLedgerData,
} from './storage.ts';

const BUSINESS_EXPENSE_CATEGORIES: Record<string, string> = {
  facebook_ads: 'Facebook & Meta Ads',
  marketing_promo: 'Marketing & Influencers',
  photoshoot_model: 'Photoshoot & Model Costs',
  operations_packaging: 'Packaging & Courier',
  raw_materials: 'Raw Materials & Stock',
  rent_utilities: 'Rent & Office Utilities',
};

const PERSONAL_EXPENSE_CATEGORIES: Record<string, string> = {
  groceries_bazaar: 'Groceries & Bazaar',
  bills_utilities: 'Bills & Utilities',
  transportation: 'Transportation & CNG/Uber',
  personal_shopping: 'Personal Shopping',
  family_health: 'Family & Healthcare',
  dining_out: 'Dining & Tea/Coffee',
};

function getTodayDhakaDate(): string {
  const now = new Date();
  const dhaka = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
  const y = dhaka.getFullYear();
  const m = String(dhaka.getMonth() + 1).padStart(2, '0');
  const d = String(dhaka.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function clampMoney(n: unknown): number {
  return Math.max(0, Math.min(999999999, Math.round((Number(n) || 0) * 100) / 100));
}

function resolveExpensePaymentServer(input: {
  amount: number;
  paidAmount?: number;
  dueAmount?: number;
  paymentStatus?: 'paid' | 'partial' | 'due';
}): { paidAmount: number; dueAmount: number; paymentStatus: 'paid' | 'partial' | 'due' } {
  const total = clampMoney(input.amount);
  if (
    input.paidAmount === undefined &&
    input.dueAmount === undefined &&
    input.paymentStatus === undefined
  ) {
    return { paidAmount: total, dueAmount: 0, paymentStatus: 'paid' };
  }

  let paid: number;
  let due: number;

  if (input.paidAmount !== undefined && !Number.isNaN(Number(input.paidAmount))) {
    paid = Math.max(0, Math.min(total, clampMoney(input.paidAmount)));
    due = Math.max(0, Math.round((total - paid) * 100) / 100);
  } else if (input.dueAmount !== undefined && !Number.isNaN(Number(input.dueAmount))) {
    due = Math.max(0, Math.min(total, clampMoney(input.dueAmount)));
    paid = Math.max(0, Math.round((total - due) * 100) / 100);
  } else if (input.paymentStatus === 'due') {
    paid = 0;
    due = total;
  } else {
    paid = total;
    due = 0;
  }

  const paymentStatus: 'paid' | 'partial' | 'due' =
    due <= 0.001 ? 'paid' : paid <= 0.001 ? 'due' : 'partial';

  return { paidAmount: paid, dueAmount: due, paymentStatus };
}

function normalizeCustomerItemsServer(customer: {
  items?: Array<{
    id?: string;
    productId?: string;
    sku?: string;
    productName?: string;
    productSize?: string;
    quantity?: number;
    unitPrice?: number;
  }>;
  productName?: unknown;
  productSize?: unknown;
  quantity?: unknown;
  unitPrice?: unknown;
}) {
  if (Array.isArray(customer.items) && customer.items.length > 0) {
    const cleaned = customer.items
      .slice(0, 30)
      .map((item) => ({
        ...(item.id ? { id: String(item.id).trim().slice(0, 64) } : {}),
        ...(item.productId ? { productId: String(item.productId).trim().slice(0, 128) } : {}),
        ...(item.sku ? { sku: String(item.sku).trim().slice(0, 60) } : {}),
        productName: String(item.productName || '').trim().slice(0, 160),
        productSize: String(item.productSize || '').trim().slice(0, 40),
        quantity: Math.max(0, Math.min(99999, Number(item.quantity) || 0)),
        unitPrice: clampMoney(item.unitPrice),
      }))
      .filter(
        (item) =>
          Boolean(item.productName) ||
          Boolean(item.productSize) ||
          item.unitPrice > 0
      );
    if (cleaned.length > 0) return cleaned;
  }

  const legacyName = String(customer.productName || '').trim().slice(0, 160);
  const legacySize = String(customer.productSize || '').trim().slice(0, 40);
  const legacyQty = Math.max(0, Math.min(99999, Number(customer.quantity) || 0));
  const legacyUnitPrice = clampMoney(customer.unitPrice);

  if (legacyName || legacySize || legacyUnitPrice > 0) {
    return [
      {
        productName: legacyName,
        productSize: legacySize,
        quantity: legacyQty > 0 ? legacyQty : 1,
        unitPrice: legacyUnitPrice,
      },
    ];
  }
  return [];
}

function resolveCustomerPaymentServer(customer: Record<string, unknown>) {
  const items = normalizeCustomerItemsServer(
    customer as Parameters<typeof normalizeCustomerItemsServer>[0]
  );
  const itemsSubtotal =
    Math.round(items.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0) * 100) / 100;
  const deliveryCharge = Math.max(0, Number(customer.deliveryCharge) || 0);
  const currentOrderTotal = Math.round((itemsSubtotal + deliveryCharge) * 100) / 100;
  const spentTotal = Math.max(0, Math.round((Number(customer.totalSpent) || 0) * 100) / 100);
  const baseTotal = currentOrderTotal > 0 ? currentOrderTotal : spentTotal;

  const hasExplicitPaid =
    customer.paidAmount !== undefined && !Number.isNaN(Number(customer.paidAmount));
  const hasExplicitDue =
    customer.dueAmount !== undefined && !Number.isNaN(Number(customer.dueAmount));

  let paidAmount = 0;
  let dueAmount = 0;
  const orderStatus = String(customer.orderStatus || 'pending');

  if (hasExplicitPaid || hasExplicitDue) {
    paidAmount = hasExplicitPaid ? clampMoney(customer.paidAmount) : 0;
    dueAmount = hasExplicitDue
      ? clampMoney(customer.dueAmount)
      : Math.max(0, Math.round((baseTotal - paidAmount) * 100) / 100);

    if (paidAmount === 0 && dueAmount === 0 && baseTotal > 0) {
      if (orderStatus === 'received') paidAmount = baseTotal;
      else if (orderStatus === 'due') dueAmount = baseTotal;
    }
  } else if (orderStatus === 'received') {
    paidAmount = baseTotal;
  } else if (orderStatus === 'due') {
    dueAmount = baseTotal;
  }

  const billTotal = Math.max(baseTotal, Math.round((paidAmount + dueAmount) * 100) / 100);
  return { billTotal, paidAmount, dueAmount };
}

function appendActivityLog(
  ledger: TenantLedgerData,
  uid: string,
  actorEmail: string,
  entry: {
    mode: 'business' | 'personal';
    businessId?: string;
    action: string;
    summary: string;
    entityType: string;
    entityId: string;
    amount: number;
    currency: 'BDT' | 'USD';
  }
): TenantLedgerData {
  const nowIso = new Date().toISOString();
  const logItem = {
    id: generateServerId('log'),
    userId: uid,
    actorEmail: (actorEmail || 'user@ektally.local').slice(0, 254),
    businessId: (entry.mode === 'business' ? entry.businessId || '' : '').slice(0, 128),
    mode: entry.mode,
    action: entry.action,
    summary: entry.summary.trim().slice(0, 240) || 'Updated record',
    entityType: entry.entityType,
    entityId: entry.entityId,
    amount: clampMoney(entry.amount),
    currency: entry.currency,
    createdAt: nowIso,
  };
  const nextLogs = [logItem, ...ledger.activityLogs].slice(0, 200);
  return { ...ledger, activityLogs: nextLogs };
}

function ensureLedgerDefaults(
  ledger: TenantLedgerData,
  user: { uid: string; email: string; displayName: string },
  defaults?: { businessName?: string; ownerName?: string }
): { ledger: TenantLedgerData; changed: boolean } {
  let next = { ...ledger };
  let changed = false;
  const nowIso = new Date().toISOString();

  if (!next.settings) {
    next.settings = {
      id: user.uid,
      userId: user.uid,
      businessName: (defaults?.businessName?.trim() || 'EkTally').slice(0, 140),
      ownerName: (
        defaults?.ownerName?.trim() ||
        user.displayName?.trim() ||
        user.email.split('@')[0] ||
        'Owner'
      ).slice(0, 120),
      currencyCode: 'BDT',
      currencySymbol: '৳',
      lowStockThreshold: 5,
      usdToBdtRate: 120,
      personalMonthlyBudget: 35000,
      address: 'Dhaka, Bangladesh',
      phone: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    changed = true;
  }

  if (!next.profile) {
    next.profile = {
      id: user.uid,
      userId: user.uid,
      displayName: (
        defaults?.ownerName?.trim() ||
        user.displayName?.trim() ||
        user.email.split('@')[0] ||
        'Owner'
      ).slice(0, 120),
      photoUrl: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    changed = true;
  }

  if (next.businesses.length === 0 && !next.businessesCleared) {
    const bizName = (
      defaults?.businessName?.trim() ||
      String((next.settings as Record<string, unknown>)?.businessName || 'EkTally').trim() ||
      'EkTally'
    ).slice(0, 140);
    next.businesses = [
      {
        id: `biz_default_${user.uid}`,
        userId: user.uid,
        name: bizName,
        isDefault: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    changed = true;
  }

  if (!next.categoriesSeeded) {
    const existingKeys = new Set(
      next.expenseCategories.map((c) => `${String(c.mode)}:${String(c.key)}`)
    );
    const additions: Array<Record<string, unknown>> = [];
    for (const [key, label] of Object.entries(BUSINESS_EXPENSE_CATEGORIES)) {
      if (existingKeys.has(`business:${key}`)) continue;
      additions.push({
        id: `${user.uid}_business_${key}`.slice(0, 128),
        userId: user.uid,
        mode: 'business',
        key,
        label,
        photoUrl: '',
        quantity: 0,
        unitPrice: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    for (const [key, label] of Object.entries(PERSONAL_EXPENSE_CATEGORIES)) {
      if (existingKeys.has(`personal:${key}`)) continue;
      additions.push({
        id: `${user.uid}_personal_${key}`.slice(0, 128),
        userId: user.uid,
        mode: 'personal',
        key,
        label,
        photoUrl: '',
        quantity: 0,
        unitPrice: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    next.expenseCategories = [...next.expenseCategories, ...additions];
    next.categoriesSeeded = true;
    changed = true;
  }

  return { ledger: next, changed };
}

const registerBodySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
  displayName: z.string().trim().min(2, 'Your name is required.').max(120),
  businessName: z.string().trim().min(1, 'Business name is required.').max(140).default('EkTally'),
});

const loginBodySchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128),
  rememberMe: z.boolean().optional().default(true),
});

const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(6).max(128),
});

const resetWithCodeBodySchema = z.object({
  email: z.string().trim().email().max(254),
  resetCode: z.string().trim().min(4).max(32),
  newPassword: z.string().min(6).max(128),
});

const stagedAssetSchema = z.object({
  id: z.string().max(128).optional(),
  fileName: z.string().max(200).default('asset.jpg'),
  mimeType: z.enum(['image/jpeg', 'image/webp', 'image/png']).default('image/jpeg'),
  caption: z.string().max(300).optional().default(''),
  width: z.coerce.number().int().min(1).max(8000).default(100),
  height: z.coerce.number().int().min(1).max(8000).default(100),
  sizeBytes: z.coerce.number().int().min(1).max(800000).default(1),
  dataUrl: z.string().max(750000).default(''),
  thumbDataUrl: z.string().max(90000).optional(),
  isExisting: z.boolean().optional(),
});

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.use(enforceCsrfHeader);

  // =========================================================================
  // Auth Endpoints
  // =========================================================================

  router.get('/auth/me', async (req, res, next) => {
    try {
      const resolved = await resolveSessionUser(req);
      if (!resolved) {
        res.json({ user: null, isAdmin: false });
        return;
      }
      res.json({
        user: {
          uid: resolved.user.uid,
          email: resolved.user.email,
          displayName: resolved.user.displayName,
          photoURL: resolved.user.photoURL,
          emailVerified: true,
        },
        isAdmin: resolved.user.isAdmin,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/register', async (req, res, next) => {
    try {
      const parsed = registerBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid registration details.',
          code: 'auth/invalid-argument',
        });
        return;
      }

      const created = await registerUserAccount({
        email: parsed.data.email,
        password: parsed.data.password,
        displayName: parsed.data.displayName,
      });

      const pubUser = toPublicAuthUser(created);
      await mutateTenantLedger(created.uid, (ledger) => {
        const { ledger: next } = ensureLedgerDefaults(ledger, pubUser, {
          businessName: parsed.data.businessName,
          ownerName: parsed.data.displayName,
        });
        return { next, result: undefined };
      });

      await recordUserLoginDirectory(
        pubUser,
        {
          businessName: parsed.data.businessName,
          ownerName: parsed.data.displayName,
        },
        true
      );

      const token = await createSessionForUser(created.uid, true);
      setSessionCookie(req, res, token, true);

      res.status(201).json({
        user: {
          uid: pubUser.uid,
          email: pubUser.email,
          displayName: pubUser.displayName,
          photoURL: pubUser.photoURL,
          emailVerified: true,
        },
        isAdmin: pubUser.isAdmin,
        token,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/email-already-in-use') {
        res.status(409).json({
          error: 'An account with this email already exists.',
          code,
        });
        return;
      }
      next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid login details.',
          code: 'auth/invalid-credential',
        });
        return;
      }

      const emailLower = parsed.data.email.trim().toLowerCase();
      const users = await readAuthUsers();
      const matched = users.find((u) => u.emailLower === emailLower);

      if (!matched || !verifyPassword(parsed.data.password, matched.passwordHash)) {
        res.status(401).json({
          error: 'Invalid email or password.',
          code: 'auth/invalid-credential',
        });
        return;
      }

      const pubUser = toPublicAuthUser(matched);
      let resolvedBizName = 'EkTally';
      let resolvedOwnerName = pubUser.displayName;
      await mutateTenantLedger(matched.uid, (ledger) => {
        const { ledger: next } = ensureLedgerDefaults(ledger, pubUser);
        const s = (next.settings || {}) as Record<string, unknown>;
        if (typeof s.businessName === 'string' && s.businessName.trim()) {
          resolvedBizName = s.businessName.trim();
        }
        if (typeof s.ownerName === 'string' && s.ownerName.trim()) {
          resolvedOwnerName = s.ownerName.trim();
        }
        return { next, result: undefined };
      });

      await recordUserLoginDirectory(
        pubUser,
        { businessName: resolvedBizName, ownerName: resolvedOwnerName },
        true
      );

      const token = await createSessionForUser(matched.uid, parsed.data.rememberMe);
      setSessionCookie(req, res, token, parsed.data.rememberMe);

      res.json({
        user: {
          uid: pubUser.uid,
          email: pubUser.email,
          displayName: pubUser.displayName,
          photoURL: pubUser.photoURL,
          emailVerified: true,
        },
        isAdmin: pubUser.isAdmin,
        token,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', async (req, res, next) => {
    try {
      const resolved = await resolveSessionUser(req);
      if (resolved) {
        await revokeSessionByHash(resolved.tokenHash);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.put('/auth/profile', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const bodySchema = z.object({
        displayName: z.string().trim().min(2, 'Your name is required.').max(120),
        photoUrl: z.string().max(90000).optional().default(''),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data.' });
        return;
      }

      const cleanName = parsed.data.displayName.trim().slice(0, 120);
      const cleanPhoto = (parsed.data.photoUrl || '').slice(0, 80000);
      const nowIso = new Date().toISOString();

      await mutateAuthUsers((users) => {
        const next = users.map((u) =>
          u.uid === authed.uid
            ? { ...u, displayName: cleanName, photoUrl: cleanPhoto, updatedAt: nowIso }
            : u
        );
        return { next, result: undefined };
      });

      const savedProfile = await mutateTenantLedger(authed.uid, (ledger) => {
        const profile = {
          id: authed.uid,
          userId: authed.uid,
          displayName: cleanName,
          photoUrl: cleanPhoto,
          createdAt: (ledger.profile?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        };
        const settings = ledger.settings
          ? { ...ledger.settings, ownerName: cleanName, updatedAt: nowIso }
          : ledger.settings;
        return {
          next: { ...ledger, profile, settings },
          result: profile,
        };
      });

      await mutateDirectoryEntries((entries) => ({
        next: entries.map((e) =>
          e.userId === authed.uid ? { ...e, displayName: cleanName, updatedAt: nowIso } : e
        ),
        result: undefined,
      }));

      res.json({ profile: savedProfile });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/change-password', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = changePasswordBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid password payload.',
          code: 'auth/weak-password',
        });
        return;
      }

      if (parsed.data.currentPassword === parsed.data.newPassword) {
        res.status(400).json({
          error: 'New password must be different from your current password.',
        });
        return;
      }

      await mutateAuthUsers((users) => {
        const idx = users.findIndex((u) => u.uid === authed.uid);
        if (idx === -1) {
          const err = new Error('Account not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const target = users[idx];
        if (!verifyPassword(parsed.data.currentPassword, target.passwordHash)) {
          const err = new Error('Current password is incorrect.') as Error & {
            code?: string;
            status?: number;
          };
          err.code = 'auth/wrong-password';
          err.status = 400;
          throw err;
        }
        const next = [...users];
        next[idx] = {
          ...target,
          passwordHash: hashPassword(parsed.data.newPassword),
          updatedAt: new Date().toISOString(),
        };
        return { next, result: undefined };
      });

      res.json({ ok: true });
    } catch (err) {
      const custom = err as Error & { status?: number; code?: string };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message, code: custom.code });
        return;
      }
      next(err);
    }
  });

  router.post('/auth/reset-password', async (req, res, next) => {
    try {
      const parsed = resetWithCodeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset details.' });
        return;
      }

      const emailLower = parsed.data.email.trim().toLowerCase();
      const codeHash = hashOpaqueToken(parsed.data.resetCode.trim().toUpperCase());

      await mutateAuthUsers((users) => {
        const idx = users.findIndex((u) => u.emailLower === emailLower);
        if (idx === -1) {
          const err = new Error('Invalid email or reset code.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        const target = users[idx];
        if (
          !target.resetCodeHash ||
          !target.resetCodeExpiresAt ||
          target.resetCodeExpiresAt < Date.now() ||
          target.resetCodeHash !== codeHash
        ) {
          const err = new Error('Reset code is invalid or expired.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }

        const next = [...users];
        next[idx] = {
          ...target,
          passwordHash: hashPassword(parsed.data.newPassword),
          resetCodeHash: undefined,
          resetCodeExpiresAt: undefined,
          updatedAt: new Date().toISOString(),
        };
        return { next, result: undefined };
      });

      res.json({ ok: true });
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  // =========================================================================
  // Workspace Bootstrap & Bulk Snapshot
  // =========================================================================

  router.post('/workspace/bootstrap', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const bodySchema = z.object({
        businessName: z.string().trim().max(140).optional(),
        ownerName: z.string().trim().max(120).optional(),
      });
      const parsed = bodySchema.safeParse(req.body || {});
      const defaults = parsed.success ? parsed.data : undefined;

      const ledger = await mutateTenantLedger(authed.uid, (cur) => {
        const { ledger: next } = ensureLedgerDefaults(cur, authed, defaults);
        return { next, result: next };
      });

      res.json({ workspace: ledger });
    } catch (err) {
      next(err);
    }
  });

  router.get('/workspace/all', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const cur = await readTenantLedger(authed.uid);
      const { ledger: ensured, changed } = ensureLedgerDefaults(cur, authed);
      let finalLedger = ensured;
      if (changed) {
        finalLedger = await mutateTenantLedger(authed.uid, (latest) => {
          const { ledger: updated } = ensureLedgerDefaults(latest, authed);
          return { next: updated, result: updated };
        });
      }
      res.json({ workspace: finalLedger });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Businesses
  // =========================================================================

  router.post('/businesses', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = z.object({ name: z.string().trim().min(1).max(140) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Business name is required.' });
        return;
      }

      const cleanName = parsed.data.name.trim().slice(0, 140);
      const nowIso = new Date().toISOString();

      const result = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = ledger.businesses.find(
          (b) => String(b.name || '').trim().toLowerCase() === cleanName.toLowerCase()
        );
        if (existing) {
          const err = new Error('A business with this name already exists.') as Error & {
            status?: number;
          };
          err.status = 409;
          throw err;
        }
        const created = {
          id: generateServerId('biz'),
          userId: authed.uid,
          name: cleanName,
          isDefault: ledger.businesses.length === 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const settings =
          ledger.businessesCleared && ledger.settings
            ? { ...ledger.settings, businessName: cleanName, updatedAt: nowIso }
            : ledger.settings;
        const nextBusinesses = [...ledger.businesses, created];
        return {
          next: {
            ...ledger,
            businesses: nextBusinesses,
            businessesCleared: false,
            settings,
          },
          result: { created, businesses: nextBusinesses, settings },
        };
      });

      res.status(201).json(result);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.put('/businesses/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const bizId = assertSafeId(req.params.id, 'business ID');
      const parsed = z.object({ name: z.string().trim().min(1).max(140) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Business name is required.' });
        return;
      }
      const cleanName = parsed.data.name.trim().slice(0, 140);
      const nowIso = new Date().toISOString();

      const result = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.businesses.find((b) => b.id === bizId);
        if (!target) {
          const err = new Error('Business not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        if (
          ledger.businesses.some(
            (b) => b.id !== bizId && String(b.name || '').trim().toLowerCase() === cleanName.toLowerCase()
          )
        ) {
          const err = new Error('A business with this name already exists.') as Error & {
            status?: number;
          };
          err.status = 409;
          throw err;
        }
        const nextBusinesses = ledger.businesses.map((b) =>
          b.id === bizId ? { ...b, name: cleanName, updatedAt: nowIso } : b
        );
        const settings =
          target.isDefault && ledger.settings
            ? { ...ledger.settings, businessName: cleanName, updatedAt: nowIso }
            : ledger.settings;
        return {
          next: { ...ledger, businesses: nextBusinesses, settings },
          result: { businesses: nextBusinesses, settings },
        };
      });

      res.json(result);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.delete('/businesses/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const bizId = assertSafeId(req.params.id, 'business ID');
      const nowIso = new Date().toISOString();

      const result = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.businesses.find((b) => b.id === bizId);
        if (!target) {
          return {
            next: ledger,
            result: { businesses: ledger.businesses, settings: ledger.settings },
          };
        }
        const remaining = ledger.businesses.filter((b) => b.id !== bizId);
        const nextName = String(remaining[0]?.name || 'EkTally').trim().slice(0, 140) || 'EkTally';
        const settings =
          ledger.settings &&
          (target.isDefault ||
            ledger.settings.businessName === target.name ||
            remaining.length === 0)
            ? { ...ledger.settings, businessName: nextName, updatedAt: nowIso }
            : ledger.settings;
        return {
          next: {
            ...ledger,
            businesses: remaining,
            businessesCleared: remaining.length === 0,
            settings,
          },
          result: { businesses: remaining, settings },
        };
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Expense Categories
  // =========================================================================

  router.post('/expense-categories', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        mode: z.enum(['business', 'personal']),
        label: z.string().trim().min(1).max(60),
        photoUrl: z.string().max(90000).optional().default(''),
        quantity: z.coerce.number().min(0).max(9999999).optional().default(0),
        unitPrice: z.coerce.number().min(0).max(999999999).optional().default(0),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category data.' });
        return;
      }

      const cleanLabel = parsed.data.label.trim().slice(0, 60);
      const slug = cleanLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32);
      const key = `cat_${slug || 'item'}_${crypto.randomBytes(2).toString('hex')}`;
      const nowIso = new Date().toISOString();

      const item = {
        id: generateServerId('cat'),
        userId: authed.uid,
        mode: parsed.data.mode,
        key,
        label: cleanLabel,
        photoUrl: (parsed.data.photoUrl || '').slice(0, 80000),
        quantity: Math.max(0, Math.min(9999999, Math.round(parsed.data.quantity * 100) / 100)),
        unitPrice: clampMoney(parsed.data.unitPrice),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const expenseCategories = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextList = [...ledger.expenseCategories, item];
        return {
          next: { ...ledger, expenseCategories: nextList, categoriesSeeded: true },
          result: nextList,
        };
      });

      res.status(201).json({ category: item, expenseCategories });
    } catch (err) {
      next(err);
    }
  });

  router.put('/expense-categories/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const catId = assertSafeId(req.params.id, 'category ID');
      const schema = z.object({
        label: z.string().trim().min(1).max(60).optional(),
        photoUrl: z.string().max(90000).optional(),
        quantity: z.coerce.number().min(0).max(9999999).optional(),
        unitPrice: z.coerce.number().min(0).max(999999999).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category update.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const expenseCategories = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextList = ledger.expenseCategories.map((c) => {
          if (c.id !== catId) return c;
          return {
            ...c,
            ...(parsed.data.label !== undefined ? { label: parsed.data.label.trim().slice(0, 60) } : {}),
            ...(parsed.data.photoUrl !== undefined ? { photoUrl: parsed.data.photoUrl.slice(0, 80000) } : {}),
            ...(parsed.data.quantity !== undefined
              ? { quantity: Math.max(0, Math.min(9999999, Math.round(parsed.data.quantity * 100) / 100)) }
              : {}),
            ...(parsed.data.unitPrice !== undefined ? { unitPrice: clampMoney(parsed.data.unitPrice) } : {}),
            updatedAt: nowIso,
          };
        });
        return { next: { ...ledger, expenseCategories: nextList }, result: nextList };
      });

      res.json({ expenseCategories });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/expense-categories/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const catId = assertSafeId(req.params.id, 'category ID');
      const expenseCategories = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextList = ledger.expenseCategories.filter((c) => c.id !== catId);
        return { next: { ...ledger, expenseCategories: nextList }, result: nextList };
      });
      res.json({ expenseCategories });
    } catch (err) {
      next(err);
    }
  });

  router.post('/expense-categories/restore-defaults', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = z.object({ mode: z.enum(['business', 'personal']) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid mode.' });
        return;
      }
      const defaults =
        parsed.data.mode === 'business' ? BUSINESS_EXPENSE_CATEGORIES : PERSONAL_EXPENSE_CATEGORIES;
      const nowIso = new Date().toISOString();

      const expenseCategories = await mutateTenantLedger(authed.uid, (ledger) => {
        const existingKeys = new Set(
          ledger.expenseCategories
            .filter((c) => c.mode === parsed.data.mode)
            .map((c) => String(c.key))
        );
        const additions: Array<Record<string, unknown>> = [];
        for (const [key, label] of Object.entries(defaults)) {
          if (existingKeys.has(key)) continue;
          additions.push({
            id: `${authed.uid}_${parsed.data.mode}_${key}`.slice(0, 128),
            userId: authed.uid,
            mode: parsed.data.mode,
            key,
            label,
            photoUrl: '',
            quantity: 0,
            unitPrice: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
        const nextList = [...ledger.expenseCategories, ...additions];
        return {
          next: { ...ledger, expenseCategories: nextList, categoriesSeeded: true },
          result: nextList,
        };
      });

      res.json({ expenseCategories });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Expenses & Receipt Blobs
  // =========================================================================

  router.get('/expenses/:id/receipts', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const expenseId = assertSafeId(req.params.id, 'expense ID');
      const receipts = await listTenantBlobs(authed.uid, 'receipts', expenseId);
      res.json({ receipts });
    } catch (err) {
      next(err);
    }
  });

  router.post('/expenses/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        existingId: z.string().max(128).optional(),
        businessId: z.string().max(128).optional(),
        values: z.object({
          mode: z.enum(['business', 'personal']),
          title: z.string().trim().min(1).max(200),
          description: z.string().trim().max(4000).default(''),
          category: z.string().trim().min(1).max(64),
          amount: z.coerce.number().min(0).max(999999999),
          paidAmount: z.coerce.number().min(0).max(999999999).optional(),
          dueAmount: z.coerce.number().min(0).max(999999999).optional(),
          paymentStatus: z.enum(['paid', 'partial', 'due']).optional(),
          quantity: z.coerce.number().min(0).max(9999999).default(0),
          unitPrice: z.coerce.number().min(0).max(999999999).default(0),
          currency: z.enum(['BDT', 'USD']),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          paymentMethod: z.enum(['bKash', 'Nagad', 'Rocket', 'Bank Transfer', 'Cash', 'Card']),
          adAccountId: z.string().trim().max(120).default(''),
          campaignName: z.string().trim().max(160).default(''),
          partnerOrAgency: z.string().trim().max(160).default(''),
          modelName: z.string().trim().max(120).default(''),
          photographerName: z.string().trim().max(120).default(''),
          studioName: z.string().trim().max(120).default(''),
          vendorOrCourier: z.string().trim().max(160).default(''),
        }),
        receipts: z.array(stagedAssetSchema).max(10).default([]),
        removedReceiptIds: z.array(z.string().max(128)).max(20).default([]),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense data.' });
        return;
      }

      const { existingId, businessId, values, receipts, removedReceiptIds } = parsed.data;
      const expenseId = existingId ? assertSafeId(existingId, 'expense ID') : generateServerId('exp');
      const nowIso = new Date().toISOString();

      for (const rid of removedReceiptIds) {
        await deleteTenantBlob(authed.uid, 'receipts', expenseId, assertSafeId(rid, 'receipt ID'));
      }

      for (const asset of receipts.slice(0, 10)) {
        if (asset.isExisting) continue;
        const receiptId = generateServerId('rcp');
        await saveTenantBlob(authed.uid, 'receipts', expenseId, receiptId, {
          id: receiptId,
          expenseId,
          userId: authed.uid,
          fileName: asset.fileName.slice(0, 200) || 'receipt.jpg',
          mimeType: asset.mimeType,
          width: Math.max(1, Math.min(8000, Math.round(asset.width))),
          height: Math.max(1, Math.min(8000, Math.round(asset.height))),
          sizeBytes: Math.max(1, Math.min(700000, asset.dataUrl.length)),
          dataUrl: asset.dataUrl.slice(0, 700000),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = existingId
          ? ledger.expenses.find((e) => e.id === expenseId)
          : undefined;
        const thumb =
          receipts[0]?.thumbDataUrl ||
          (receipts[0]?.isExisting ? String(existing?.receiptThumb || '') : '') ||
          receipts.find((r) => r.thumbDataUrl)?.thumbDataUrl ||
          '';
        const resolvedBusinessId =
          values.mode === 'business'
            ? (businessId !== undefined ? businessId : String(existing?.businessId || '')).slice(0, 128)
            : '';

        const amountRounded = clampMoney(values.amount);
        const payment = resolveExpensePaymentServer({
          amount: amountRounded,
          paidAmount: values.paidAmount,
          dueAmount: values.dueAmount,
          paymentStatus: values.paymentStatus,
        });

        const record = {
          id: expenseId,
          userId: authed.uid,
          userEmail: authed.email.slice(0, 254),
          businessId: resolvedBusinessId,
          mode: values.mode,
          title: values.title.trim().slice(0, 200),
          description: values.description.trim().slice(0, 4000),
          category: values.category,
          amount: amountRounded,
          paidAmount: payment.paidAmount,
          dueAmount: payment.dueAmount,
          paymentStatus: payment.paymentStatus,
          quantity: Math.max(0, Math.min(9999999, Math.round((values.quantity || 0) * 100) / 100)),
          unitPrice: clampMoney(values.unitPrice),
          currency: values.currency,
          date: values.date,
          paymentMethod: values.paymentMethod,
          adAccountId: values.adAccountId.trim().slice(0, 120),
          campaignName: values.campaignName.trim().slice(0, 160),
          partnerOrAgency: values.partnerOrAgency.trim().slice(0, 160),
          modelName: values.modelName.trim().slice(0, 120),
          photographerName: values.photographerName.trim().slice(0, 120),
          studioName: values.studioName.trim().slice(0, 120),
          vendorOrCourier: values.vendorOrCourier.trim().slice(0, 160),
          receiptThumb: thumb.slice(0, 80000),
          receiptCount: Math.min(10, receipts.length),
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        const nextExpenses = existing
          ? ledger.expenses.map((e) => (e.id === expenseId ? record : e))
          : [record, ...ledger.expenses];

        const nextWithLog = appendActivityLog(
          { ...ledger, expenses: nextExpenses },
          authed.uid,
          authed.email,
          {
            mode: values.mode,
            businessId: resolvedBusinessId,
            action: existing ? 'expense_updated' : 'expense_created',
            summary: `${existing ? 'Updated' : 'Logged'} ${values.mode} expense: ${record.title}`,
            entityType: 'expense',
            entityId: expenseId,
            amount: record.amount,
            currency: record.currency,
          }
        );

        return {
          next: nextWithLog,
          result: { expenseId, expenses: nextWithLog.expenses, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/expenses/:id/payment', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const expenseId = assertSafeId(req.params.id, 'expense ID');
      const parsed = z.object({ nextPaidAmount: z.coerce.number().min(0).max(999999999) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment amount.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.expenses.find((e) => e.id === expenseId);
        if (!target) {
          const err = new Error('Expense not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const payment = resolveExpensePaymentServer({
          amount: Number(target.amount) || 0,
          paidAmount: parsed.data.nextPaidAmount,
        });
        const nextExpenses = ledger.expenses.map((e) =>
          e.id === expenseId
            ? {
                ...e,
                paidAmount: payment.paidAmount,
                dueAmount: payment.dueAmount,
                paymentStatus: payment.paymentStatus,
                updatedAt: nowIso,
              }
            : e
        );
        const statusNote =
          payment.paymentStatus === 'paid'
            ? 'marked fully paid'
            : payment.paymentStatus === 'partial'
            ? `partial paid (${payment.paidAmount} paid, ${payment.dueAmount} due)`
            : `marked due (${payment.dueAmount} due)`;

        const nextWithLog = appendActivityLog(
          { ...ledger, expenses: nextExpenses },
          authed.uid,
          authed.email,
          {
            mode: (target.mode as 'business' | 'personal') || 'business',
            businessId: String(target.businessId || ''),
            action: 'expense_updated',
            summary: `Expense "${String(target.title || '')}" ${statusNote}`,
            entityType: 'expense',
            entityId: expenseId,
            amount: payment.paidAmount,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          }
        );
        return {
          next: nextWithLog,
          result: { expenses: nextWithLog.expenses, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.delete('/expenses/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const expenseId = assertSafeId(req.params.id, 'expense ID');
      await deleteAllTenantBlobs(authed.uid, 'receipts', expenseId);

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.expenses.find((e) => e.id === expenseId);
        const nextExpenses = ledger.expenses.filter((e) => e.id !== expenseId);
        let nextLedger = { ...ledger, expenses: nextExpenses };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: (target.mode as 'business' | 'personal') || 'business',
            businessId: String(target.businessId || ''),
            action: 'expense_deleted',
            summary: `Deleted expense: ${String(target.title || '')}`,
            entityType: 'expense',
            entityId: expenseId,
            amount: Number(target.amount) || 0,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: { expenses: nextLedger.expenses, activityLogs: nextLedger.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Products & Photos
  // =========================================================================

  router.get('/products/:id/photos', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const productId = assertSafeId(req.params.id, 'product ID');
      const photos = await listTenantBlobs(authed.uid, 'photos', productId);
      res.json({ photos });
    } catch (err) {
      next(err);
    }
  });

  router.post('/products/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        existingId: z.string().max(128).optional(),
        businessId: z.string().max(128).optional(),
        values: z.object({
          name: z.string().trim().min(1).max(200),
          sku: z.string().trim().min(1).max(60),
          category: z.string().trim().min(1).max(80),
          purchaseCost: z.coerce.number().min(0).max(999999999),
          sellingPrice: z.coerce.number().min(0).max(999999999),
          currency: z.enum(['BDT', 'USD']),
          stockQty: z.coerce.number().int().min(0).max(9999999),
          lowStockThreshold: z.coerce.number().int().min(0).max(99999),
          notes: z.string().trim().max(4000).default(''),
        }),
        photos: z.array(stagedAssetSchema).max(20).default([]),
        removedPhotoIds: z.array(z.string().max(128)).max(30).default([]),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid product data.' });
        return;
      }

      const { existingId, businessId, values, photos, removedPhotoIds } = parsed.data;
      const productId = existingId ? assertSafeId(existingId, 'product ID') : generateServerId('prd');
      const nowIso = new Date().toISOString();

      for (const pid of removedPhotoIds) {
        await deleteTenantBlob(authed.uid, 'photos', productId, assertSafeId(pid, 'photo ID'));
      }

      const existingBlobs = existingId ? await listTenantBlobs(authed.uid, 'photos', productId) : [];
      const blobMap = new Map(existingBlobs.map((b) => [String(b.id), b]));

      for (const photo of photos.slice(0, 20)) {
        if (photo.isExisting && photo.id) {
          const safePhotoId = assertSafeId(photo.id, 'photo ID');
          const oldBlob = blobMap.get(safePhotoId);
          if (oldBlob) {
            await saveTenantBlob(authed.uid, 'photos', productId, safePhotoId, {
              ...oldBlob,
              caption: (photo.caption || '').trim().slice(0, 300),
              updatedAt: nowIso,
            });
          }
        } else {
          const photoId = generateServerId('pph');
          await saveTenantBlob(authed.uid, 'photos', productId, photoId, {
            id: photoId,
            productId,
            userId: authed.uid,
            fileName: photo.fileName.slice(0, 200) || 'product.jpg',
            mimeType: photo.mimeType,
            caption: (photo.caption || '').trim().slice(0, 300),
            width: Math.max(1, Math.min(8000, Math.round(photo.width))),
            height: Math.max(1, Math.min(8000, Math.round(photo.height))),
            sizeBytes: Math.max(1, Math.min(700000, photo.dataUrl.length)),
            dataUrl: photo.dataUrl.slice(0, 700000),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = existingId
          ? ledger.products.find((p) => p.id === productId)
          : undefined;
        const thumb =
          photos[0]?.thumbDataUrl ||
          (photos[0]?.isExisting ? String(existing?.thumbnailUrl || '') : '') ||
          photos.find((p) => p.thumbDataUrl)?.thumbDataUrl ||
          '';
        const resolvedBusinessId = (
          businessId !== undefined ? businessId : String(existing?.businessId || '')
        ).slice(0, 128);

        const record = {
          id: productId,
          userId: authed.uid,
          userEmail: authed.email.slice(0, 254),
          businessId: resolvedBusinessId,
          name: values.name.trim().slice(0, 200),
          sku: values.sku.trim().slice(0, 60),
          category: values.category.trim().slice(0, 80),
          purchaseCost: clampMoney(values.purchaseCost),
          sellingPrice: clampMoney(values.sellingPrice),
          currency: values.currency,
          stockQty: Math.max(0, Math.round(values.stockQty)),
          lowStockThreshold: Math.max(0, Math.round(values.lowStockThreshold)),
          notes: values.notes.trim().slice(0, 4000),
          thumbnailUrl: thumb.slice(0, 80000),
          photoCount: Math.min(20, photos.length),
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        const nextProducts = existing
          ? ledger.products.map((p) => (p.id === productId ? record : p))
          : [record, ...ledger.products];

        const nextWithLog = appendActivityLog(
          { ...ledger, products: nextProducts },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: resolvedBusinessId,
            action: existing ? 'product_updated' : 'product_created',
            summary: `${existing ? 'Updated' : 'Added'} product ${record.sku}: ${record.name} (${record.stockQty} units)`,
            entityType: 'product',
            entityId: productId,
            amount: record.purchaseCost * record.stockQty,
            currency: record.currency,
          }
        );

        return {
          next: nextWithLog,
          result: { productId, products: nextWithLog.products, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/products/:id/stock', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const productId = assertSafeId(req.params.id, 'product ID');
      const parsed = z.object({ newStockQty: z.coerce.number().min(0).max(9999999) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid stock quantity.' });
        return;
      }

      const cleanQty = Math.max(0, Math.min(9999999, Math.round(parsed.data.newStockQty)));
      const nowIso = new Date().toISOString();

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.products.find((p) => p.id === productId);
        if (!target) {
          const err = new Error('Product not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const nextProducts = ledger.products.map((p) =>
          p.id === productId ? { ...p, stockQty: cleanQty, updatedAt: nowIso } : p
        );
        const nextWithLog = appendActivityLog(
          { ...ledger, products: nextProducts },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'product_updated',
            summary: `Adjusted stock for ${String(target.sku || '')} (${String(target.name || '')}) to ${cleanQty} units`,
            entityType: 'product',
            entityId: productId,
            amount: (Number(target.purchaseCost) || 0) * cleanQty,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          }
        );
        return {
          next: nextWithLog,
          result: { products: nextWithLog.products, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.delete('/products/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const productId = assertSafeId(req.params.id, 'product ID');
      await deleteAllTenantBlobs(authed.uid, 'photos', productId);

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.products.find((p) => p.id === productId);
        const nextProducts = ledger.products.filter((p) => p.id !== productId);
        let nextLedger = { ...ledger, products: nextProducts };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'product_deleted',
            summary: `Removed product ${String(target.sku || '')}: ${String(target.name || '')}`,
            entityType: 'product',
            entityId: productId,
            amount: (Number(target.purchaseCost) || 0) * (Number(target.stockQty) || 0),
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: { products: nextLedger.products, activityLogs: nextLedger.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Customers & Orders
  // =========================================================================

  router.post('/customers/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        existingId: z.string().max(128).optional(),
        businessId: z.string().max(128).optional(),
        recordOrder: z.boolean().optional(),
        values: z.object({
          serialNumber: z.coerce.number().int().min(1).max(9999999).default(1),
          orderDate: z.string().max(20).default(''),
          bookedDate: z.string().max(20).default(''),
          name: z.string().trim().min(1).max(140),
          phone: z.string().trim().min(5).max(30),
          numberOption: z
            .enum(['Call / Phone', 'WhatsApp', 'bKash', 'Nagad', 'Rocket', 'Alternate'])
            .default('Call / Phone'),
          email: z.string().trim().max(140).default(''),
          address: z.string().trim().max(240).default(''),
          district: z.string().trim().max(80).default('Dhaka'),
          zone: z.string().trim().max(80).default(''),
          area: z.string().trim().max(80).default(''),
          itemType: z.enum(['parcel', 'document']).default('parcel'),
          storeName: z.string().trim().max(120).default(''),
          merchantOrderId: z.string().trim().max(64).default(''),
          itemWeight: z.coerce.number().min(0.1).max(500).default(0.5),
          items: z
            .array(
              z.object({
                id: z.string().trim().max(64).optional(),
                productId: z.string().trim().max(128).optional(),
                sku: z.string().trim().max(60).default(''),
                productName: z.string().trim().max(160).default(''),
                productSize: z.string().trim().max(40).default(''),
                quantity: z.coerce.number().min(0).max(99999).default(1),
                unitPrice: z.coerce.number().min(0).max(999999999).default(0),
              })
            )
            .max(30)
            .default([]),
          productName: z.string().trim().max(160).default(''),
          productSize: z.string().trim().max(40).default(''),
          quantity: z.coerce.number().min(0).max(99999).default(1),
          unitPrice: z.coerce.number().min(0).max(999999999).default(0),
          deliveryCharge: z.coerce.number().min(0).max(999999999).default(0),
          paidAmount: z.coerce.number().min(0).max(999999999).default(0),
          dueAmount: z.coerce.number().min(0).max(999999999).default(0),
          orderDetails: z.string().trim().max(500).default(''),
          orderStatus: z
            .enum(['pending', 'booked', 'received', 'due', 'rejected', 'no_call'])
            .default('pending'),
          notes: z.string().trim().max(1000).default(''),
        }),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer data.' });
        return;
      }

      const { existingId, businessId, recordOrder, values } = parsed.data;
      const customerId = existingId
        ? assertSafeId(existingId, 'customer ID')
        : generateServerId('cst');
      const nowIso = new Date().toISOString();

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = existingId
          ? ledger.customers.find((c) => c.id === customerId)
          : undefined;
        const resolvedBusinessId = (
          businessId !== undefined ? businessId : String(existing?.businessId || '')
        ).slice(0, 128);

        const normalizedItems = normalizeCustomerItemsServer({
          items: values.items,
          productName: values.productName,
          productSize: values.productSize,
          quantity: values.quantity,
          unitPrice: values.unitPrice,
        });
        const totalItemQty = normalizedItems.reduce((sum, it) => sum + it.quantity, 0);
        const productSubtotal =
          Math.round(
            normalizedItems.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0) * 100
          ) / 100;

        const summaryNameList: string[] = [];
        const seenSummaryNames = new Set<string>();
        const summarySizeList: string[] = [];
        const seenSummarySizes = new Set<string>();
        for (const it of normalizedItems) {
          if (it.productName && !seenSummaryNames.has(it.productName.toLowerCase())) {
            seenSummaryNames.add(it.productName.toLowerCase());
            summaryNameList.push(it.productName);
          }
          if (it.productSize && !seenSummarySizes.has(it.productSize.toLowerCase())) {
            seenSummarySizes.add(it.productSize.toLowerCase());
            summarySizeList.push(it.productSize);
          }
        }

        const summaryProductName = (summaryNameList.join(', ') || values.productName.trim()).slice(0, 160);
        const summaryProductSize = (summarySizeList.join(', ') || values.productSize.trim()).slice(0, 40);
        const quantity =
          normalizedItems.length > 0
            ? Math.max(0, Math.min(99999, totalItemQty))
            : Math.max(0, Math.min(99999, Number(values.quantity) || 0));
        const unitPrice =
          normalizedItems.length === 1
            ? normalizedItems[0].unitPrice
            : normalizedItems.length > 1 && totalItemQty > 0
            ? clampMoney(productSubtotal / totalItemQty)
            : clampMoney(values.unitPrice);

        const deliveryCharge = clampMoney(values.deliveryCharge);
        const orderAmount = Math.round((productSubtotal + deliveryCharge) * 100) / 100;
        const hasOrderInfo = Boolean(
          normalizedItems.length > 0 || summaryProductName || productSubtotal > 0 || deliveryCharge > 0
        );
        const shouldIncrementOrder = existing ? Boolean(recordOrder && hasOrderInfo) : hasOrderInfo;

        const serialNumber = Math.max(
          1,
          Math.min(
            9999999,
            Math.round(Number(values.serialNumber) || Number(existing?.serialNumber) || 1)
          )
        );
        const resolvedOrderDate =
          (values.orderDate || '').trim().slice(0, 10) ||
          String(existing?.orderDate || '') ||
          String(existing?.lastOrderDate || '') ||
          getTodayDhakaDate();

        const baseOrders = existing ? Number(existing.totalOrders) || 0 : 0;
        const baseSpent = existing ? Number(existing.totalSpent) || 0 : 0;
        let nextOrders = shouldIncrementOrder ? Math.min(999999, baseOrders + 1) : baseOrders;
        let nextSpent = shouldIncrementOrder
          ? Math.min(999999999, Math.round((baseSpent + orderAmount) * 100) / 100)
          : baseSpent;
        if (existing && !shouldIncrementOrder && hasOrderInfo && baseOrders <= 1) {
          nextOrders = 1;
          nextSpent = Math.min(999999999, orderAmount);
        }
        const nextLastOrderDate = shouldIncrementOrder
          ? resolvedOrderDate
          : existing
          ? String(existing.lastOrderDate || resolvedOrderDate)
          : resolvedOrderDate;

        const itemWeight = Math.max(
          0.1,
          Math.min(500, Math.round((Number(values.itemWeight) || 0.5) * 100) / 100)
        );

        let paidAmount = clampMoney(values.paidAmount);
        let dueAmount = clampMoney(values.dueAmount);
        const referenceTotal = orderAmount > 0 ? orderAmount : nextSpent;

        if (values.orderStatus === 'received' && paidAmount === 0 && dueAmount === 0 && referenceTotal > 0) {
          paidAmount = referenceTotal;
          dueAmount = 0;
        } else if (values.orderStatus === 'due' && paidAmount === 0 && dueAmount === 0 && referenceTotal > 0) {
          paidAmount = 0;
          dueAmount = referenceTotal;
        }

        const resolvedBookedDate =
          values.orderStatus === 'booked'
            ? (values.bookedDate || '').trim().slice(0, 10) ||
              String(existing?.bookedDate || '') ||
              getTodayDhakaDate()
            : (values.bookedDate || '').trim().slice(0, 10);

        const record = {
          id: customerId,
          userId: authed.uid,
          businessId: resolvedBusinessId,
          serialNumber,
          orderDate: resolvedOrderDate,
          bookedDate: resolvedBookedDate,
          name: values.name.trim().slice(0, 140),
          phone: values.phone.trim().slice(0, 20),
          numberOption: values.numberOption,
          email: values.email.trim().slice(0, 140),
          address: values.address.trim().slice(0, 240),
          district: values.district.trim().slice(0, 80) || 'Dhaka',
          zone: (values.zone || '').trim().slice(0, 80),
          area: (values.area || '').trim().slice(0, 80),
          itemType: values.itemType === 'document' ? 'document' : 'parcel',
          storeName: (values.storeName || '').trim().slice(0, 120),
          merchantOrderId: (values.merchantOrderId || '').trim().slice(0, 64),
          itemWeight,
          items: normalizedItems,
          productName: summaryProductName,
          productSize: summaryProductSize,
          quantity,
          unitPrice,
          deliveryCharge,
          paidAmount,
          dueAmount,
          orderDetails: values.orderDetails.trim().slice(0, 500),
          orderStatus: values.orderStatus || 'pending',
          notes: values.notes.trim().slice(0, 1000),
          totalOrders: nextOrders,
          totalSpent: nextSpent,
          lastOrderDate: nextLastOrderDate,
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        const nextCustomers = existing
          ? ledger.customers.map((c) => (c.id === customerId ? record : c))
          : [...ledger.customers, record];

        const nextWithLog = appendActivityLog(
          { ...ledger, customers: nextCustomers },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: resolvedBusinessId,
            action: existing ? 'customer_updated' : 'customer_created',
            summary: `${existing ? 'Updated' : 'Added'} customer: ${record.name} (${record.phone})${
              record.productName ? ` · ${record.productName}` : ''
            }`,
            entityType: 'customer',
            entityId: customerId,
            amount: shouldIncrementOrder ? orderAmount : 0,
            currency: 'BDT',
          }
        );

        return {
          next: nextWithLog,
          result: { customerId, customers: nextWithLog.customers, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.post('/customers/:id/increment-metrics', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const customerId = assertSafeId(req.params.id, 'customer ID');
      const parsed = z
        .object({
          orderAmount: z.coerce.number().min(0).max(999999999),
          orderDate: z.string().trim().min(4).max(20),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order metrics.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const customers = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextCustomers = ledger.customers.map((c) =>
          c.id === customerId
            ? {
                ...c,
                totalOrders: Math.min(999999, (Number(c.totalOrders) || 0) + 1),
                totalSpent: Math.min(
                  999999999,
                  Math.round(
                    ((Number(c.totalSpent) || 0) + Math.max(0, parsed.data.orderAmount)) * 100
                  ) / 100
                ),
                lastOrderDate: parsed.data.orderDate.slice(0, 10),
                updatedAt: nowIso,
              }
            : c
        );
        return { next: { ...ledger, customers: nextCustomers }, result: nextCustomers };
      });

      res.json({ customers });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/customers/:id/status', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const customerId = assertSafeId(req.params.id, 'customer ID');
      const parsed = z
        .object({
          orderStatus: z.enum(['pending', 'booked', 'received', 'due', 'rejected', 'no_call']),
          bookedDate: z.string().max(20).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order status.' });
        return;
      }

      const { orderStatus, bookedDate } = parsed.data;
      const nowIso = new Date().toISOString();

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.customers.find((c) => c.id === customerId);
        if (!target) {
          const err = new Error('Customer not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const currentPayment = resolveCustomerPaymentServer(target);
        let nextPaid = currentPayment.paidAmount;
        let nextDue = currentPayment.dueAmount;

        if (orderStatus === 'received') {
          if (currentPayment.billTotal > 0) {
            nextPaid = currentPayment.billTotal;
            nextDue = 0;
          }
        } else if (orderStatus === 'due') {
          if (currentPayment.billTotal > 0) {
            if (target.orderStatus === 'received' || nextDue <= 0.001) {
              nextPaid =
                nextPaid > 0 && nextPaid < currentPayment.billTotal ? nextPaid : 0;
              nextDue = Math.max(0, Math.round((currentPayment.billTotal - nextPaid) * 100) / 100);
            }
          }
        } else if (orderStatus === 'rejected' || orderStatus === 'no_call') {
          nextDue = 0;
        }

        const resolvedBookedDate =
          orderStatus === 'booked'
            ? (bookedDate || String(target.bookedDate || '') || getTodayDhakaDate())
                .trim()
                .slice(0, 10)
            : String(target.bookedDate || '');

        const nextCustomers = ledger.customers.map((c) =>
          c.id === customerId
            ? {
                ...c,
                orderStatus,
                paidAmount: clampMoney(nextPaid),
                dueAmount: clampMoney(nextDue),
                bookedDate: resolvedBookedDate,
                updatedAt: nowIso,
              }
            : c
        );

        const statusLabel =
          orderStatus === 'booked'
            ? `Booked (${resolvedBookedDate})`
            : orderStatus === 'received'
            ? 'Paid'
            : orderStatus === 'due'
            ? 'Due'
            : orderStatus === 'rejected'
            ? 'Rejected / Not Received'
            : orderStatus === 'no_call'
            ? 'Not Received Call'
            : 'Pending';

        const nextWithLog = appendActivityLog(
          { ...ledger, customers: nextCustomers },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'customer_updated',
            summary: `Order status (${statusLabel}): ${String(target.name || '')} (${String(target.phone || '')})`,
            entityType: 'customer',
            entityId: customerId,
            amount: 0,
            currency: 'BDT',
          }
        );

        return {
          next: nextWithLog,
          result: { customers: nextWithLog.customers, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.patch('/customers/:id/booked-date', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const customerId = assertSafeId(req.params.id, 'customer ID');
      const parsed = z.object({ bookedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Use YYYY-MM-DD booked date format.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.customers.find((c) => c.id === customerId);
        if (!target) {
          const err = new Error('Customer not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const nextCustomers = ledger.customers.map((c) =>
          c.id === customerId
            ? { ...c, bookedDate: parsed.data.bookedDate, updatedAt: nowIso }
            : c
        );
        const nextWithLog = appendActivityLog(
          { ...ledger, customers: nextCustomers },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'customer_updated',
            summary: `Booked date (${parsed.data.bookedDate}): ${String(target.name || '')} (${String(target.phone || '')})`,
            entityType: 'customer',
            entityId: customerId,
            amount: 0,
            currency: 'BDT',
          }
        );
        return {
          next: nextWithLog,
          result: { customers: nextWithLog.customers, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.patch('/customers/:id/payment', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const customerId = assertSafeId(req.params.id, 'customer ID');
      const parsed = z
        .object({
          nextPaidAmount: z.coerce.number().min(0).max(999999999),
          nextDueAmount: z.coerce.number().min(0).max(999999999).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment values.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.customers.find((c) => c.id === customerId);
        if (!target) {
          const err = new Error('Customer not found.') as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        const currentPayment = resolveCustomerPaymentServer(target);
        const clampedPaid = clampMoney(parsed.data.nextPaidAmount);
        const billTotal = Math.max(currentPayment.billTotal, clampedPaid);
        const resolvedDue =
          parsed.data.nextDueAmount !== undefined
            ? clampMoney(parsed.data.nextDueAmount)
            : Math.max(0, Math.round((billTotal - clampedPaid) * 100) / 100);
        const nextStatus = resolvedDue <= 0.001 ? 'received' : 'due';

        const nextCustomers = ledger.customers.map((c) =>
          c.id === customerId
            ? {
                ...c,
                paidAmount: clampedPaid,
                dueAmount: resolvedDue,
                orderStatus: nextStatus,
                updatedAt: nowIso,
              }
            : c
        );

        const addedPaid = Math.max(
          0,
          Math.round((clampedPaid - currentPayment.paidAmount) * 100) / 100
        );
        const nextWithLog = appendActivityLog(
          { ...ledger, customers: nextCustomers },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'customer_updated',
            summary:
              resolvedDue <= 0.001
                ? `Customer paid full Tk: ${String(target.name || '')} (Paid ৳${clampedPaid})`
                : `Updated customer payment: ${String(target.name || '')} (Paid ৳${clampedPaid}, Due ৳${resolvedDue})`,
            entityType: 'customer',
            entityId: customerId,
            amount: addedPaid,
            currency: 'BDT',
          }
        );

        return {
          next: nextWithLog,
          result: { customers: nextWithLog.customers, activityLogs: nextWithLog.activityLogs },
        };
      });

      res.json(outcome);
    } catch (err) {
      const custom = err as Error & { status?: number };
      if (custom.status) {
        res.status(custom.status).json({ error: custom.message });
        return;
      }
      next(err);
    }
  });

  router.delete('/customers/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const customerId = assertSafeId(req.params.id, 'customer ID');
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.customers.find((c) => c.id === customerId);
        const nextCustomers = ledger.customers.filter((c) => c.id !== customerId);
        let nextLedger = { ...ledger, customers: nextCustomers };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'customer_deleted',
            summary: `Removed customer: ${String(target.name || '')} (${String(target.phone || '')})`,
            entityType: 'customer',
            entityId: customerId,
            amount: 0,
            currency: 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: { customers: nextLedger.customers, activityLogs: nextLedger.activityLogs },
        };
      });
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Business Partners
  // =========================================================================

  const partnerEntrySchema = z.object({
    name: z.string().trim().min(1).max(140),
    phone: z.string().trim().max(40).default(''),
    sharePercent: z.coerce.number().min(0).max(100).default(0),
    investedAmount: z.coerce.number().min(0).max(999999999).default(0),
    dueAmount: z.coerce.number().min(0).max(999999999).default(0),
    currency: z.enum(['BDT', 'USD']).default('BDT'),
    notes: z.string().trim().max(1000).default(''),
  });

  router.post('/partners/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = z
        .object({
          existingId: z.string().max(128).optional(),
          businessId: z.string().max(128).optional(),
          entries: z.array(partnerEntrySchema).min(1).max(50),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid partner data.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { existingId, businessId, entries } = parsed.data;

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        let nextLedger = { ...ledger };
        const savedIds: string[] = [];

        for (const values of entries) {
          const partnerId =
            existingId && entries.length === 1
              ? assertSafeId(existingId, 'partner ID')
              : generateServerId('prt');
          savedIds.push(partnerId);
          const existing = existingId
            ? nextLedger.businessPartners.find((p) => p.id === partnerId)
            : undefined;
          const resolvedBusinessId = (
            businessId !== undefined ? businessId : String(existing?.businessId || '')
          ).slice(0, 128);

          const record = {
            id: partnerId,
            userId: authed.uid,
            businessId: resolvedBusinessId,
            name: values.name.trim().slice(0, 140),
            phone: values.phone.trim().slice(0, 40),
            sharePercent: Math.max(
              0,
              Math.min(100, Math.round((Number(values.sharePercent) || 0) * 100) / 100)
            ),
            investedAmount: clampMoney(values.investedAmount),
            dueAmount: clampMoney(values.dueAmount),
            currency: values.currency,
            notes: values.notes.trim().slice(0, 1000),
            createdAt: existing?.createdAt || nowIso,
            updatedAt: nowIso,
          };

          nextLedger.businessPartners = existing
            ? nextLedger.businessPartners.map((p) => (p.id === partnerId ? record : p))
            : [record, ...nextLedger.businessPartners];

          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'business',
            businessId: resolvedBusinessId,
            action: existing ? 'partner_updated' : 'partner_created',
            summary: `${existing ? 'Updated' : 'Added'} partner ${record.name} (Invest: ${record.investedAmount}, Due: ${record.dueAmount})`,
            entityType: 'partner',
            entityId: partnerId,
            amount: record.investedAmount,
            currency: record.currency,
          });
        }

        return {
          next: nextLedger,
          result: {
            partnerIds: savedIds,
            businessPartners: nextLedger.businessPartners,
            activityLogs: nextLedger.activityLogs,
          },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/partners/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const partnerId = assertSafeId(req.params.id, 'partner ID');
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.businessPartners.find((p) => p.id === partnerId);
        let nextLedger = {
          ...ledger,
          businessPartners: ledger.businessPartners.filter((p) => p.id !== partnerId),
        };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'partner_deleted',
            summary: `Removed partner: ${String(target.name || '')}`,
            entityType: 'partner',
            entityId: partnerId,
            amount: Number(target.investedAmount) || 0,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: {
            businessPartners: nextLedger.businessPartners,
            activityLogs: nextLedger.activityLogs,
          },
        };
      });
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Personal Loans
  // =========================================================================

  const loanEntrySchema = z.object({
    direction: z.enum(['given', 'taken']),
    personName: z.string().trim().min(1).max(140),
    phone: z.string().trim().max(40).default(''),
    amount: z.coerce.number().min(0.01).max(999999999),
    paidAmount: z.coerce.number().min(0).max(999999999).default(0),
    currency: z.enum(['BDT', 'USD']).default('BDT'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z.string().trim().max(20).default(''),
    notes: z.string().trim().max(1000).default(''),
  });

  router.post('/loans/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = z
        .object({
          existingId: z.string().max(128).optional(),
          entries: z.array(loanEntrySchema).min(1).max(50),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid loan data.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { existingId, entries } = parsed.data;

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        let nextLedger = { ...ledger };
        const loanIds: string[] = [];

        for (const values of entries) {
          const loanId =
            existingId && entries.length === 1
              ? assertSafeId(existingId, 'loan ID')
              : generateServerId('lon');
          loanIds.push(loanId);
          const existing = existingId
            ? nextLedger.personalLoans.find((l) => l.id === loanId)
            : undefined;
          const amount = clampMoney(values.amount);
          const paidAmount = Math.min(amount, clampMoney(values.paidAmount));
          const personName = values.personName.trim().slice(0, 140) || 'Unnamed Person';

          const record = {
            id: loanId,
            userId: authed.uid,
            direction: values.direction,
            personName,
            phone: values.phone.trim().slice(0, 40),
            amount,
            paidAmount,
            currency: values.currency,
            date: values.date,
            dueDate: values.dueDate.trim().slice(0, 10),
            notes: values.notes.trim().slice(0, 1000),
            createdAt: existing?.createdAt || nowIso,
            updatedAt: nowIso,
          };

          nextLedger.personalLoans = existing
            ? nextLedger.personalLoans.map((l) => (l.id === loanId ? record : l))
            : [record, ...nextLedger.personalLoans];

          const directionLabel = values.direction === 'given' ? 'Lent to' : 'Borrowed from';
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'personal',
            businessId: '',
            action: existing ? 'loan_updated' : 'loan_created',
            summary: `${existing ? 'Updated' : directionLabel} ${personName} (${amount} ${record.currency})`,
            entityType: 'loan',
            entityId: loanId,
            amount,
            currency: record.currency,
          });
        }

        return {
          next: nextLedger,
          result: {
            loanIds,
            personalLoans: nextLedger.personalLoans,
            activityLogs: nextLedger.activityLogs,
          },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/loans/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const loanId = assertSafeId(req.params.id, 'loan ID');
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.personalLoans.find((l) => l.id === loanId);
        let nextLedger = {
          ...ledger,
          personalLoans: ledger.personalLoans.filter((l) => l.id !== loanId),
        };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'personal',
            businessId: '',
            action: 'loan_deleted',
            summary: `Deleted personal loan (${target.direction === 'given' ? 'Lent to' : 'Borrowed from'} ${String(target.personName || '')})`,
            entityType: 'loan',
            entityId: loanId,
            amount: Number(target.amount) || 0,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: { personalLoans: nextLedger.personalLoans, activityLogs: nextLedger.activityLogs },
        };
      });
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Pathao Parcels Persistence
  // =========================================================================

  router.post('/pathao-parcels/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        existingId: z.string().max(128).optional(),
        businessId: z.string().max(128).optional(),
        parcel: z.object({
          customerId: z.string().max(128).default(''),
          merchantOrderId: z.string().max(64).default(''),
          consignmentId: z.string().max(80).default(''),
          storeId: z.coerce.number().int().min(0).default(0),
          storeName: z.string().max(120).default(''),
          recipientName: z.string().trim().min(1).max(140),
          recipientPhone: z.string().trim().max(25),
          recipientAddress: z.string().trim().max(300),
          recipientDistrict: z.string().trim().max(80).default('Dhaka'),
          deliveryType: z.union([z.literal(48), z.literal(12)]).default(48),
          itemType: z.union([z.literal(2), z.literal(1)]).default(2),
          itemQuantity: z.coerce.number().int().min(1).max(99999).default(1),
          itemWeight: z.coerce.number().min(0.1).max(500).default(0.5),
          amountToCollect: z.coerce.number().min(0).max(999999999).default(0),
          deliveryFee: z.coerce.number().min(0).max(999999).default(0),
          itemDescription: z.string().max(300).default(''),
          specialInstruction: z.string().max(300).default(''),
          orderStatus: z.string().max(80).default('Queued (Draft)'),
          dispatchMode: z.enum(['api', 'queued']).default('queued'),
        }),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid parcel data.' });
        return;
      }

      const { existingId, businessId, parcel } = parsed.data;
      const parcelId = existingId ? assertSafeId(existingId, 'parcel ID') : generateServerId('pth');
      const nowIso = new Date().toISOString();

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = existingId
          ? ledger.pathaoParcels.find((p) => p.id === parcelId)
          : undefined;
        const resolvedBusinessId = (
          businessId !== undefined ? businessId : String(existing?.businessId || '')
        ).slice(0, 128);

        const record = {
          id: parcelId,
          userId: authed.uid,
          businessId: resolvedBusinessId,
          ...parcel,
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        const nextParcels = existing
          ? ledger.pathaoParcels.map((p) => (p.id === parcelId ? record : p))
          : [record, ...ledger.pathaoParcels];

        const nextWithLog = appendActivityLog(
          { ...ledger, pathaoParcels: nextParcels },
          authed.uid,
          authed.email,
          {
            mode: 'business',
            businessId: resolvedBusinessId,
            action: existing ? 'pathao_updated' : 'pathao_created',
            summary:
              parcel.dispatchMode === 'api'
                ? `Dispatched Pathao parcel for ${parcel.recipientName} (${parcel.consignmentId || parcel.merchantOrderId})`
                : `${existing ? 'Updated' : 'Queued'} Pathao draft for ${parcel.recipientName} (${parcel.merchantOrderId})`,
            entityType: 'pathao',
            entityId: parcelId,
            amount: parcel.amountToCollect,
            currency: 'BDT',
          }
        );

        return {
          next: nextWithLog,
          result: {
            parcelId,
            pathaoParcels: nextWithLog.pathaoParcels,
            activityLogs: nextWithLog.activityLogs,
          },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/pathao-parcels/:id/status', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parcelId = assertSafeId(req.params.id, 'parcel ID');
      const parsed = z.object({ orderStatus: z.string().trim().min(1).max(80) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const pathaoParcels = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextParcels = ledger.pathaoParcels.map((p) =>
          p.id === parcelId
            ? { ...p, orderStatus: parsed.data.orderStatus, updatedAt: nowIso }
            : p
        );
        return { next: { ...ledger, pathaoParcels: nextParcels }, result: nextParcels };
      });
      res.json({ pathaoParcels });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/pathao-parcels/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parcelId = assertSafeId(req.params.id, 'parcel ID');
      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.pathaoParcels.find((p) => p.id === parcelId);
        let nextLedger = {
          ...ledger,
          pathaoParcels: ledger.pathaoParcels.filter((p) => p.id !== parcelId),
        };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: 'business',
            businessId: String(target.businessId || ''),
            action: 'pathao_deleted',
            summary: `Removed Pathao parcel for ${String(target.recipientName || '')} (${String(
              target.consignmentId || target.merchantOrderId || ''
            )})`,
            entityType: 'pathao',
            entityId: parcelId,
            amount: Number(target.amountToCollect) || 0,
            currency: 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: { pathaoParcels: nextLedger.pathaoParcels, activityLogs: nextLedger.activityLogs },
        };
      });
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Settings, Receipt Templates & Customer Receipts
  // =========================================================================

  router.put('/settings', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = z
        .object({
          businessName: z.string().trim().min(1).max(140),
          ownerName: z.string().trim().min(1).max(120),
          currencyCode: z.enum(['BDT', 'USD']),
          lowStockThreshold: z.coerce.number().int().min(0).max(10000),
          usdToBdtRate: z.coerce.number().min(1).max(10000),
          personalMonthlyBudget: z.coerce.number().min(0).max(999999999),
          address: z.string().trim().max(240).default(''),
          phone: z.string().trim().max(40).default(''),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const v = parsed.data;
      const settings = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextSettings = {
          id: authed.uid,
          userId: authed.uid,
          businessName: v.businessName.trim().slice(0, 140),
          ownerName: v.ownerName.trim().slice(0, 120),
          currencyCode: v.currencyCode,
          currencySymbol: v.currencyCode === 'BDT' ? '৳' : '$',
          lowStockThreshold: Math.max(0, Math.round(v.lowStockThreshold)),
          usdToBdtRate: Math.max(1, Math.round(v.usdToBdtRate * 100) / 100),
          personalMonthlyBudget: clampMoney(v.personalMonthlyBudget),
          address: v.address.trim().slice(0, 240),
          phone: v.phone.trim().slice(0, 40),
          createdAt: (ledger.settings?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        };
        return { next: { ...ledger, settings: nextSettings }, result: nextSettings };
      });

      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  const templateSchema = z.object({
    businessName: z.string().trim().min(1).max(140),
    businessTagline: z.string().trim().max(160).default(''),
    businessPhone: z.string().trim().max(40).default(''),
    businessAddress: z.string().trim().max(240).default(''),
    memoTitle: z.string().trim().min(1).max(60),
    logoType: z.enum(['monogram', 'uploaded', 'minimal_text']),
    logoText: z.string().trim().max(8).default('BD'),
    logoDataUrl: z.string().max(90000).default(''),
    logoSize: z.enum(['sm', 'md', 'lg']),
    logoPosition: z.enum(['left', 'center']),
    textStyle: z.enum(['modern_sans', 'classic_serif', 'mono_thermal']),
    fontSizeScale: z.enum(['sm', 'md', 'lg']),
    accentColor: z.string().max(16),
    headerBgColor: z.string().max(16),
    paperStyle: z.enum(['a4_clean', 'pos_thermal', 'dark_luxury']),
    footerNote: z.string().trim().max(400).default(''),
  });

  router.put('/receipt-template', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const parsed = templateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template data.' });
        return;
      }

      const v = parsed.data;
      const hexOr = (val: string, fallback: string) =>
        /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;
      const nowIso = new Date().toISOString();

      const receiptTemplate = await mutateTenantLedger(authed.uid, (ledger) => {
        const nextTemplate = {
          id: authed.uid,
          userId: authed.uid,
          businessName: v.businessName.trim().slice(0, 140) || 'My BD Business',
          businessTagline: v.businessTagline.trim().slice(0, 160),
          businessPhone: v.businessPhone.trim().slice(0, 40),
          businessAddress: v.businessAddress.trim().slice(0, 240),
          memoTitle: v.memoTitle.trim().slice(0, 60) || 'Invoice',
          logoType: v.logoType,
          logoText: (v.logoText || 'BD').trim().slice(0, 8),
          logoDataUrl: (v.logoDataUrl || '').slice(0, 80000),
          logoSize: v.logoSize,
          logoPosition: v.logoPosition,
          textStyle: v.textStyle,
          fontSizeScale: v.fontSizeScale,
          accentColor: hexOr(v.accentColor, '#16a34a'),
          headerBgColor: hexOr(v.headerBgColor, '#ffffff'),
          paperStyle: v.paperStyle,
          footerNote: v.footerNote.trim().slice(0, 400),
          createdAt: (ledger.receiptTemplate?.createdAt as string) || nowIso,
          updatedAt: nowIso,
        };
        return {
          next: { ...ledger, receiptTemplate: nextTemplate },
          result: nextTemplate,
        };
      });

      res.json({ receiptTemplate });
    } catch (err) {
      next(err);
    }
  });

  router.post('/receipts/save', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const schema = z.object({
        existingId: z.string().max(128).optional(),
        activeMode: z.enum(['business', 'personal']).default('business'),
        businessId: z.string().max(128).optional(),
        values: templateSchema.extend({
          receiptNumber: z.string().trim().min(1).max(50),
          issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          issueTime: z.string().trim().max(30).default(''),
          status: z.enum(['paid', 'partial', 'cod', 'unpaid']),
          paymentMethod: z.enum([
            'Cash on Delivery',
            'bKash',
            'Nagad',
            'Rocket',
            'Bank Transfer',
            'Cash',
            'Card',
          ]),
          customerName: z.string().trim().min(1).max(140),
          customerPhone: z.string().trim().max(40).default(''),
          customerEmail: z.string().trim().max(140).default(''),
          customerAddress: z.string().trim().max(240).default(''),
          customerDistrict: z.string().trim().max(80).default('Dhaka'),
          deliveryZone: z.enum(['inside_dhaka', 'outside_dhaka', 'pickup']),
          courierName: z.string().trim().max(80).default(''),
          items: z
            .array(
              z.object({
                name: z.string().trim().min(1).max(160),
                sku: z.string().trim().max(60).default(''),
                qty: z.coerce.number().min(1).max(99999),
                unitPrice: z.coerce.number().min(0).max(999999999),
                total: z.coerce.number().min(0).max(999999999),
              })
            )
            .min(1)
            .max(30),
          currency: z.enum(['BDT', 'USD']),
          subtotal: z.coerce.number().min(0).max(999999999),
          deliveryCharge: z.coerce.number().min(0).max(999999999),
          discountAmount: z.coerce.number().min(0).max(999999999),
          vatPercent: z.coerce.number().min(0).max(100),
          vatAmount: z.coerce.number().min(0).max(999999999),
          grandTotal: z.coerce.number().min(0).max(999999999),
          paidAmount: z.coerce.number().min(0).max(999999999),
          dueAmount: z.coerce.number().min(0).max(999999999),
        }),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid receipt data.' });
        return;
      }

      const { existingId, activeMode, businessId, values } = parsed.data;
      const receiptId = existingId
        ? assertSafeId(existingId, 'receipt ID')
        : generateServerId('rcp');
      const nowIso = new Date().toISOString();
      const hexOr = (val: string, fallback: string) =>
        /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const existing = existingId
          ? ledger.customerReceipts.find((r) => r.id === receiptId)
          : undefined;
        const resolvedBusinessId = (
          activeMode === 'business'
            ? businessId !== undefined && businessId !== 'personal_mode'
              ? businessId
              : existing?.businessId && existing.businessId !== 'personal_mode'
              ? String(existing.businessId)
              : ''
            : 'personal_mode'
        ).slice(0, 128);

        const sanitizedItems = values.items.slice(0, 30).map((item) => {
          const qty = Math.max(1, Math.min(99999, Number(item.qty) || 1));
          const unitPrice = clampMoney(item.unitPrice);
          const total = clampMoney(qty * unitPrice);
          return {
            name: item.name.trim().slice(0, 160) || 'Item',
            sku: (item.sku || '').trim().slice(0, 60),
            qty,
            unitPrice,
            total,
          };
        });

        const cleanNumber =
          values.receiptNumber
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '-')
            .slice(0, 50) || `INV-${Date.now()}`;

        const record = {
          id: receiptId,
          userId: authed.uid,
          userEmail: authed.email.slice(0, 254),
          businessId: resolvedBusinessId,
          receiptNumber: cleanNumber,
          issueDate: values.issueDate,
          issueTime: (values.issueTime || '').trim().slice(0, 30),
          memoTitle: values.memoTitle.trim().slice(0, 60) || 'Invoice',
          status: values.status,
          paymentMethod: values.paymentMethod,
          businessName: values.businessName.trim().slice(0, 140) || 'My BD Business',
          businessTagline: values.businessTagline.trim().slice(0, 160),
          businessPhone: values.businessPhone.trim().slice(0, 40),
          businessAddress: values.businessAddress.trim().slice(0, 240),
          logoType: values.logoType,
          logoText: (values.logoText || 'BD').trim().slice(0, 8),
          logoDataUrl: (values.logoDataUrl || '').slice(0, 80000),
          logoSize: values.logoSize,
          logoPosition: values.logoPosition,
          textStyle: values.textStyle,
          fontSizeScale: values.fontSizeScale,
          accentColor: hexOr(values.accentColor, '#16a34a'),
          headerBgColor: hexOr(values.headerBgColor, '#ffffff'),
          paperStyle: values.paperStyle,
          customerName: values.customerName.trim().slice(0, 140),
          customerPhone: values.customerPhone.trim().slice(0, 40),
          customerEmail: values.customerEmail.trim().slice(0, 140),
          customerAddress: values.customerAddress.trim().slice(0, 240),
          customerDistrict: values.customerDistrict.trim().slice(0, 80) || 'Dhaka',
          deliveryZone: values.deliveryZone,
          courierName: values.courierName.trim().slice(0, 80),
          items: sanitizedItems,
          currency: values.currency,
          subtotal: clampMoney(values.subtotal),
          deliveryCharge: clampMoney(values.deliveryCharge),
          discountAmount: clampMoney(values.discountAmount),
          vatPercent: Math.max(0, Math.min(100, Number(values.vatPercent) || 0)),
          vatAmount: clampMoney(values.vatAmount),
          grandTotal: clampMoney(values.grandTotal),
          paidAmount: clampMoney(values.paidAmount),
          dueAmount: clampMoney(values.dueAmount),
          footerNote: values.footerNote.trim().slice(0, 400),
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        const nextReceipts = existing
          ? ledger.customerReceipts.map((r) => (r.id === receiptId ? record : r))
          : [record, ...ledger.customerReceipts];

        let nextLedger: TenantLedgerData = { ...ledger, customerReceipts: nextReceipts };
        if (!existing) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: activeMode,
            businessId: resolvedBusinessId,
            action: 'receipt_created',
            summary: `Generated ${record.memoTitle} ${record.receiptNumber} for ${record.customerName}`,
            entityType: 'receipt',
            entityId: receiptId,
            amount: record.grandTotal,
            currency: record.currency,
          });
        }

        return {
          next: nextLedger,
          result: {
            receiptId,
            customerReceipts: nextLedger.customerReceipts,
            activityLogs: nextLedger.activityLogs,
          },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/receipts/:id', requireAuth, async (req, res, next) => {
    try {
      const authed = (req as AuthedRequest).authUser!;
      const receiptId = assertSafeId(req.params.id, 'receipt ID');
      const activeMode = req.query.mode === 'personal' ? 'personal' : 'business';

      const outcome = await mutateTenantLedger(authed.uid, (ledger) => {
        const target = ledger.customerReceipts.find((r) => r.id === receiptId);
        let nextLedger = {
          ...ledger,
          customerReceipts: ledger.customerReceipts.filter((r) => r.id !== receiptId),
        };
        if (target) {
          nextLedger = appendActivityLog(nextLedger, authed.uid, authed.email, {
            mode: activeMode,
            businessId: String(target.businessId || ''),
            action: 'receipt_deleted',
            summary: `Deleted receipt ${String(target.receiptNumber || '')} (${String(
              target.customerName || ''
            )})`,
            entityType: 'receipt',
            entityId: receiptId,
            amount: Number(target.grandTotal) || 0,
            currency: (target.currency as 'BDT' | 'USD') || 'BDT',
          });
        }
        return {
          next: nextLedger,
          result: {
            customerReceipts: nextLedger.customerReceipts,
            activityLogs: nextLedger.activityLogs,
          },
        };
      });

      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // Admin Portal
  // =========================================================================

  router.get('/admin/overview', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      const [directory, users, tenantLedgers] = await Promise.all([
        readDirectoryEntries(),
        readAuthUsers(),
        listAllTenantLedgers(),
      ]);

      const settingsList: Array<Record<string, unknown>> = [];
      const businessesList: Array<Record<string, unknown>> = [];
      const directoryMap = new Map(directory.map((d) => [d.userId, d]));

      for (const u of users) {
        if (!directoryMap.has(u.uid)) {
          directoryMap.set(u.uid, {
            id: u.uid,
            userId: u.uid,
            email: u.email,
            displayName: u.displayName,
            businessName: 'EkTally',
            loginCount: 0,
            firstLoginAt: u.createdAt,
            lastLoginAt: '',
            createdAt: u.createdAt,
            updatedAt: u.updatedAt,
          });
        }
      }

      for (const { ledger } of tenantLedgers) {
        if (ledger.settings) settingsList.push(ledger.settings);
        if (ledger.businesses.length > 0) businessesList.push(...ledger.businesses);
      }

      res.json({
        directory: Array.from(directoryMap.values()),
        settings: settingsList,
        businesses: businessesList,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/admin/users/:uid/reset-code',
    requireAuth,
    requireAdmin,
    async (req, res, next) => {
      try {
        const targetUid = assertSafeId(req.params.uid, 'user ID');
        const plainCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        const codeHash = hashOpaqueToken(plainCode);
        const expiresAt = Date.now() + 15 * 60 * 1000;

        await mutateAuthUsers((users) => {
          const idx = users.findIndex((u) => u.uid === targetUid);
          if (idx === -1) {
            const err = new Error('User account not found.') as Error & { status?: number };
            err.status = 404;
            throw err;
          }
          const next = [...users];
          next[idx] = {
            ...users[idx],
            resetCodeHash: codeHash,
            resetCodeExpiresAt: expiresAt,
            updatedAt: new Date().toISOString(),
          };
          return { next, result: undefined };
        });

        res.json({
          resetCode: plainCode,
          expiresInMinutes: 15,
        });
      } catch (err) {
        const custom = err as Error & { status?: number };
        if (custom.status) {
          res.status(custom.status).json({ error: custom.message });
          return;
        }
        next(err);
      }
    }
  );

  // Sync admin status on email changes if needed
  router.get('/auth/is-admin', requireAuth, (req, res) => {
    const authed = (req as AuthedRequest).authUser!;
    res.json({ isAdmin: Boolean(authed.isAdmin || isAdminEmail(authed.email)) });
  });

  return router;
}
