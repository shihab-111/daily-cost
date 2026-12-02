import {
  ActivityLog,
  AppMode,
  AppUser,
  BusinessPartner,
  BusinessProfile,
  Customer,
  CustomerOrderStatus,
  CustomerReceipt,
  Expense,
  ExpenseCategoryItem,
  PathaoParcel,
  PersonalLoan,
  Product,
  ProductPhoto,
  ReceiptAsset,
  ReceiptTemplate,
  UserDirectoryEntry,
  UserProfileData,
  UserSettings,
} from '../../types';
import {
  BUSINESS_EXPENSE_CATEGORIES,
  generateSafeId,
  PERSONAL_EXPENSE_CATEGORIES,
} from '../utils';
import {
  BusinessPartnerFormValues,
  CustomerFormValues,
  CustomerReceiptFormValues,
  ExpenseFormValues,
  PathaoParcelFormValues,
  PersonalLoanFormValues,
  ProductFormValues,
  ReceiptTemplateFormValues,
  SettingsFormValues,
} from '../validators/schemas';
import { apiFetch, hydrateTimestamps } from './client';

export interface StagedAssetInput {
  id?: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  caption?: string;
  width: number;
  height: number;
  sizeBytes: number;
  dataUrl: string;
  thumbDataUrl?: string;
  isExisting?: boolean;
}

export interface ExpenseCategoryOptions {
  photoUrl?: string;
  quantity?: number;
  unitPrice?: number;
}

export interface PathaoMerchantContext {
  userId?: string;
  userEmail?: string | null;
  businessId?: string;
}

export interface PathaoServerStatus {
  configured: boolean;
  environment: 'production' | 'sandbox';
  defaultStoreId: number | null;
  merchantId?: string;
  merchantLabel?: string;
  accountScope?: 'user' | 'business' | 'default' | 'unconfigured';
}

export interface PathaoStoreOption {
  store_id: number;
  store_name: string;
  store_address?: string;
  is_default_store?: boolean;
  city_id?: number;
  zone_id?: number;
  hub_id?: number;
}

export interface DispatchPathaoOptions {
  businessId?: string;
  mode: 'api' | 'queued';
  existing?: PathaoParcel;
}

export function getDefaultBusinessId(uid: string): string {
  return `biz_default_${uid}`;
}

interface WorkspaceSnapshot {
  settings: UserSettings | null;
  profile: UserProfileData | null;
  receiptTemplate: ReceiptTemplate | null;
  businesses: BusinessProfile[];
  expenseCategories: ExpenseCategoryItem[];
  expenses: Expense[];
  products: Product[];
  customers: Customer[];
  businessPartners: BusinessPartner[];
  personalLoans: PersonalLoan[];
  pathaoParcels: PathaoParcel[];
  customerReceipts: CustomerReceipt[];
  activityLogs: ActivityLog[];
}

interface AdminSnapshot {
  directory: UserDirectoryEntry[];
  settings: UserSettings[];
  businesses: BusinessProfile[];
}

const DEFAULT_ORDER: Record<string, number> = {
  ...Object.fromEntries(
    Object.keys(BUSINESS_EXPENSE_CATEGORIES).map((k, idx) => [`business:${k}`, idx])
  ),
  ...Object.fromEntries(
    Object.keys(PERSONAL_EXPENSE_CATEGORIES).map((k, idx) => [`personal:${k}`, idx])
  ),
};

function sortBusinesses(items: BusinessProfile[]): BusinessProfile[] {
  return [...items].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    const at = a.createdAt?.toMillis?.() || 0;
    const bt = b.createdAt?.toMillis?.() || 0;
    if (at !== bt) return at - bt;
    return a.name.localeCompare(b.name);
  });
}

function sortCategories(items: ExpenseCategoryItem[]): ExpenseCategoryItem[] {
  return [...items].sort((a, b) => {
    const orderA = DEFAULT_ORDER[`${a.mode}:${a.key}`];
    const orderB = DEFAULT_ORDER[`${b.mode}:${b.key}`];
    if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
    if (orderA !== undefined) return -1;
    if (orderB !== undefined) return 1;
    const timeDiff = (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0);
    if (timeDiff !== 0) return timeDiff;
    return a.label.localeCompare(b.label);
  });
}

function sortExpenses(items: Expense[]): Expense[] {
  return [...items].sort((a, b) => {
    const cmp = b.date.localeCompare(a.date);
    if (cmp !== 0) return cmp;
    return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
  });
}

function sortProducts(items: Product[]): Product[] {
  return [...items].sort(
    (a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0)
  );
}

function sortCustomers(items: Customer[]): Customer[] {
  return [...items].sort((a, b) => {
    const sa = a.serialNumber && a.serialNumber > 0 ? a.serialNumber : Number.MAX_SAFE_INTEGER;
    const sb = b.serialNumber && b.serialNumber > 0 ? b.serialNumber : Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name);
  });
}

function sortPartners(items: BusinessPartner[]): BusinessPartner[] {
  return [...items].sort((a, b) => {
    const at = a.createdAt?.toMillis?.() || 0;
    const bt = b.createdAt?.toMillis?.() || 0;
    if (at !== bt) return bt - at;
    return a.name.localeCompare(b.name);
  });
}

function sortLoans(items: PersonalLoan[]): PersonalLoan[] {
  return [...items].sort((a, b) => {
    const cmp = b.date.localeCompare(a.date);
    if (cmp !== 0) return cmp;
    const at = a.createdAt?.toMillis?.() || 0;
    const bt = b.createdAt?.toMillis?.() || 0;
    if (at !== bt) return bt - at;
    return a.personName.localeCompare(b.personName);
  });
}

function sortParcels(items: PathaoParcel[]): PathaoParcel[] {
  return [...items].sort(
    (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
  );
}

function sortReceipts(items: CustomerReceipt[]): CustomerReceipt[] {
  return [...items].sort((a, b) => {
    const cmp = b.issueDate.localeCompare(a.issueDate);
    if (cmp !== 0) return cmp;
    return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
  });
}

function sortLogs(items: ActivityLog[]): ActivityLog[] {
  return [...items]
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
    .slice(0, 30);
}

type Subscriber<K extends keyof WorkspaceSnapshot> = {
  uid: string;
  key: K;
  onData: (data: WorkspaceSnapshot[K]) => void;
  onError: (err: Error) => void;
};

type AdminSubscriber<K extends keyof AdminSnapshot> = {
  key: K;
  onData: (data: AdminSnapshot[K]) => void;
  onError: (err: Error) => void;
};

export interface BusinessDataAdapter {
  bootstrapWorkspace(
    user: AppUser,
    defaults?: { businessName?: string; ownerName?: string }
  ): Promise<void>;
  subscribeBusinesses(
    user: AppUser,
    onData: (businesses: BusinessProfile[]) => void,
    onError: (err: Error) => void
  ): () => void;
  addBusiness(user: AppUser, name: string): Promise<BusinessProfile>;
  renameBusiness(user: AppUser, business: BusinessProfile, newName: string): Promise<void>;
  deleteBusiness(
    user: AppUser,
    business: BusinessProfile,
    remainingBusinesses?: BusinessProfile[]
  ): Promise<void>;
  subscribeExpenses(
    user: AppUser,
    onData: (items: Expense[]) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeExpenseCategories(
    user: AppUser,
    onData: (items: ExpenseCategoryItem[]) => void,
    onError: (err: Error) => void
  ): () => void;
  addExpenseCategory(
    user: AppUser,
    mode: AppMode,
    label: string,
    options?: ExpenseCategoryOptions
  ): Promise<ExpenseCategoryItem>;
  updateExpenseCategory(
    user: AppUser,
    categoryDocId: string,
    updates: {
      label?: string;
      photoUrl?: string;
      quantity?: number;
      unitPrice?: number;
    }
  ): Promise<void>;
  deleteExpenseCategory(user: AppUser, categoryDocId: string): Promise<void>;
  restoreDefaultExpenseCategories(
    user: AppUser,
    mode: AppMode,
    existingKeys: Set<string>
  ): Promise<void>;
  subscribeProducts(
    user: AppUser,
    onData: (items: Product[]) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeCustomers(
    user: AppUser,
    onData: (items: Customer[]) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeSettings(
    user: AppUser,
    onData: (settings: UserSettings | null) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeUserProfile(
    user: AppUser,
    onData: (profile: UserProfileData | null) => void,
    onError: (err: Error) => void
  ): () => void;
  saveUserProfile(
    user: AppUser,
    values: { displayName: string; photoUrl: string },
    hasExisting?: boolean
  ): Promise<void>;
  subscribeActivityLogs(
    user: AppUser,
    onData: (logs: ActivityLog[]) => void,
    onError: (err: Error) => void
  ): () => void;
  fetchExpenseReceipts(expenseId: string, user: AppUser): Promise<ReceiptAsset[]>;
  saveExpense(
    user: AppUser,
    values: ExpenseFormValues,
    receipts: StagedAssetInput[],
    removedReceiptIds: string[],
    existing?: Expense,
    businessId?: string
  ): Promise<string>;
  updateExpensePayment(user: AppUser, expense: Expense, nextPaidAmount: number): Promise<void>;
  deleteExpense(user: AppUser, expense: Expense): Promise<void>;
  fetchProductPhotos(productId: string, user: AppUser): Promise<ProductPhoto[]>;
  saveProduct(
    user: AppUser,
    values: ProductFormValues,
    photos: StagedAssetInput[],
    removedPhotoIds: string[],
    existing?: Product,
    businessId?: string
  ): Promise<string>;
  adjustProductStock(user: AppUser, product: Product, newStockQty: number): Promise<void>;
  deleteProduct(user: AppUser, product: Product): Promise<void>;
  saveCustomer(
    user: AppUser,
    values: CustomerFormValues,
    existing?: Customer,
    businessId?: string,
    recordOrder?: boolean
  ): Promise<string>;
  incrementCustomerOrderMetrics(
    customer: Customer,
    orderAmount: number,
    orderDate: string
  ): Promise<void>;
  updateCustomerOrderStatus(
    user: AppUser,
    customer: Customer,
    orderStatus: CustomerOrderStatus,
    bookedDate?: string
  ): Promise<void>;
  updateCustomerBookedDate(
    user: AppUser,
    customer: Customer,
    bookedDate: string
  ): Promise<void>;
  updateCustomerPayment(
    user: AppUser,
    customer: Customer,
    nextPaidAmount: number,
    nextDueAmount?: number
  ): Promise<void>;
  deleteCustomer(user: AppUser, customer: Customer): Promise<void>;
  subscribeBusinessPartners(
    user: AppUser,
    onData: (partners: BusinessPartner[]) => void,
    onError: (err: Error) => void
  ): () => void;
  saveBusinessPartner(
    user: AppUser,
    values: BusinessPartnerFormValues,
    existing?: BusinessPartner,
    businessId?: string
  ): Promise<string>;
  saveMultipleBusinessPartners(
    user: AppUser,
    entries: BusinessPartnerFormValues[],
    businessId?: string
  ): Promise<string[]>;
  deleteBusinessPartner(user: AppUser, partner: BusinessPartner): Promise<void>;
  subscribePersonalLoans(
    user: AppUser,
    onData: (loans: PersonalLoan[]) => void,
    onError: (err: Error) => void
  ): () => void;
  savePersonalLoan(
    user: AppUser,
    values: PersonalLoanFormValues,
    existing?: PersonalLoan
  ): Promise<string>;
  saveMultiplePersonalLoans(
    user: AppUser,
    entries: PersonalLoanFormValues[]
  ): Promise<string[]>;
  deletePersonalLoan(user: AppUser, loan: PersonalLoan): Promise<void>;
  subscribePathaoParcels(
    user: AppUser,
    onData: (parcels: PathaoParcel[]) => void,
    onError: (err: Error) => void
  ): () => void;
  fetchPathaoServerStatus(ctx?: PathaoMerchantContext): Promise<PathaoServerStatus>;
  fetchPathaoStores(ctx?: PathaoMerchantContext): Promise<PathaoStoreOption[]>;
  dispatchPathaoParcel(
    user: AppUser,
    values: PathaoParcelFormValues,
    options: DispatchPathaoOptions
  ): Promise<{ parcelId: string; consignmentId: string; orderStatus: string }>;
  refreshPathaoParcelStatus(
    parcel: PathaoParcel,
    ctx?: PathaoMerchantContext
  ): Promise<string>;
  deletePathaoParcel(user: AppUser, parcel: PathaoParcel): Promise<void>;
  saveSettings(user: AppUser, values: SettingsFormValues, hasExisting: boolean): Promise<void>;
  subscribeReceiptTemplate(
    user: AppUser,
    onData: (template: ReceiptTemplate | null) => void,
    onError: (err: Error) => void
  ): () => void;
  saveReceiptTemplate(
    user: AppUser,
    values: ReceiptTemplateFormValues,
    hasExisting: boolean
  ): Promise<void>;
  subscribeCustomerReceipts(
    user: AppUser,
    onData: (receipts: CustomerReceipt[]) => void,
    onError: (err: Error) => void
  ): () => void;
  saveCustomerReceipt(
    user: AppUser,
    values: CustomerReceiptFormValues,
    existing?: CustomerReceipt,
    activeMode?: AppMode,
    businessId?: string
  ): Promise<string>;
  deleteCustomerReceipt(
    user: AppUser,
    receipt: CustomerReceipt,
    activeMode?: AppMode
  ): Promise<void>;
  checkIsAdmin(user: AppUser): Promise<boolean>;
  recordUserLogin(
    user: AppUser,
    defaults?: { businessName?: string; ownerName?: string }
  ): Promise<void>;
  markFreshLoginAttempt(): void;
  clearSessionLoginMarker(uid?: string): void;
  subscribeAllUserDirectory(
    onData: (entries: UserDirectoryEntry[]) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeAllSettingsForAdmin(
    onData: (items: UserSettings[]) => void,
    onError: (err: Error) => void
  ): () => void;
  subscribeAllBusinessesForAdmin(
    onData: (items: BusinessProfile[]) => void,
    onError: (err: Error) => void
  ): () => void;
  issueAdminResetCode(targetUid: string): Promise<{ resetCode: string; expiresInMinutes: number }>;
}

function normalizeWorkspace(raw: Record<string, unknown>): WorkspaceSnapshot {
  const hydrated = hydrateTimestamps(raw) as Partial<WorkspaceSnapshot>;
  return {
    settings: hydrated.settings ?? null,
    profile: hydrated.profile ?? null,
    receiptTemplate: hydrated.receiptTemplate ?? null,
    businesses: sortBusinesses(Array.isArray(hydrated.businesses) ? hydrated.businesses : []),
    expenseCategories: sortCategories(
      Array.isArray(hydrated.expenseCategories) ? hydrated.expenseCategories : []
    ),
    expenses: sortExpenses(Array.isArray(hydrated.expenses) ? hydrated.expenses : []),
    products: sortProducts(Array.isArray(hydrated.products) ? hydrated.products : []),
    customers: sortCustomers(Array.isArray(hydrated.customers) ? hydrated.customers : []),
    businessPartners: sortPartners(
      Array.isArray(hydrated.businessPartners) ? hydrated.businessPartners : []
    ),
    personalLoans: sortLoans(Array.isArray(hydrated.personalLoans) ? hydrated.personalLoans : []),
    pathaoParcels: sortParcels(Array.isArray(hydrated.pathaoParcels) ? hydrated.pathaoParcels : []),
    customerReceipts: sortReceipts(
      Array.isArray(hydrated.customerReceipts) ? hydrated.customerReceipts : []
    ),
    activityLogs: sortLogs(Array.isArray(hydrated.activityLogs) ? hydrated.activityLogs : []),
  };
}

function buildMerchantHeaders(ctx?: PathaoMerchantContext): Record<string, string> {
  const headers: Record<string, string> = {};
  if (ctx?.businessId) headers['x-ektally-business-id'] = ctx.businessId;
  return headers;
}

class ApiBusinessAdapter implements BusinessDataAdapter {
  private cacheByUid = new Map<string, WorkspaceSnapshot>();
  private loadingByUid = new Map<string, Promise<WorkspaceSnapshot>>();
  private subscribers = new Set<Subscriber<keyof WorkspaceSnapshot>>();
  private pollTimer: number | null = null;

  private adminCache: AdminSnapshot | null = null;
  private adminLoading: Promise<AdminSnapshot> | null = null;
  private adminSubscribers = new Set<AdminSubscriber<keyof AdminSnapshot>>();

  private emitKey<K extends keyof WorkspaceSnapshot>(uid: string, key: K): void {
    const snap = this.cacheByUid.get(uid);
    if (!snap) return;
    for (const sub of this.subscribers) {
      if (sub.uid === uid && sub.key === key) {
        sub.onData(snap[key]);
      }
    }
  }

  private emitKeys(uid: string, keys: Array<keyof WorkspaceSnapshot>): void {
    for (const k of keys) {
      this.emitKey(uid, k);
    }
  }

  private patchWorkspace(uid: string, partial: Partial<WorkspaceSnapshot>): void {
    const current = this.cacheByUid.get(uid) || normalizeWorkspace({});
    const next: WorkspaceSnapshot = {
      ...current,
      ...(partial.settings !== undefined ? { settings: partial.settings } : {}),
      ...(partial.profile !== undefined ? { profile: partial.profile } : {}),
      ...(partial.receiptTemplate !== undefined
        ? { receiptTemplate: partial.receiptTemplate }
        : {}),
      ...(partial.businesses !== undefined
        ? { businesses: sortBusinesses(partial.businesses) }
        : {}),
      ...(partial.expenseCategories !== undefined
        ? { expenseCategories: sortCategories(partial.expenseCategories) }
        : {}),
      ...(partial.expenses !== undefined ? { expenses: sortExpenses(partial.expenses) } : {}),
      ...(partial.products !== undefined ? { products: sortProducts(partial.products) } : {}),
      ...(partial.customers !== undefined ? { customers: sortCustomers(partial.customers) } : {}),
      ...(partial.businessPartners !== undefined
        ? { businessPartners: sortPartners(partial.businessPartners) }
        : {}),
      ...(partial.personalLoans !== undefined
        ? { personalLoans: sortLoans(partial.personalLoans) }
        : {}),
      ...(partial.pathaoParcels !== undefined
        ? { pathaoParcels: sortParcels(partial.pathaoParcels) }
        : {}),
      ...(partial.customerReceipts !== undefined
        ? { customerReceipts: sortReceipts(partial.customerReceipts) }
        : {}),
      ...(partial.activityLogs !== undefined
        ? { activityLogs: sortLogs(partial.activityLogs) }
        : {}),
    };
    this.cacheByUid.set(uid, next);
    this.emitKeys(uid, Object.keys(partial) as Array<keyof WorkspaceSnapshot>);
  }

  private ensurePollingStarted(): void {
    if (typeof window === 'undefined' || this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const activeUids = new Set(Array.from(this.subscribers).map((s) => s.uid));
      for (const uid of activeUids) {
        void this.loadWorkspace(uid, true).catch(() => undefined);
      }
    }, 25000);
  }

  private maybeStopPolling(): void {
    if (this.subscribers.size === 0 && this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async loadWorkspace(uid: string, force = false): Promise<WorkspaceSnapshot> {
    if (!force) {
      const existing = this.cacheByUid.get(uid);
      if (existing) return existing;
    }
    const pending = this.loadingByUid.get(uid);
    if (pending) return pending;

    const task = (async () => {
      const res = await apiFetch<{ workspace: Record<string, unknown> }>('/api/workspace/all', {
        method: 'GET',
      });
      const snap = normalizeWorkspace(res.workspace || {});
      this.cacheByUid.set(uid, snap);
      this.emitKeys(uid, [
        'settings',
        'profile',
        'receiptTemplate',
        'businesses',
        'expenseCategories',
        'expenses',
        'products',
        'customers',
        'businessPartners',
        'personalLoans',
        'pathaoParcels',
        'customerReceipts',
        'activityLogs',
      ]);
      return snap;
    })().finally(() => {
      this.loadingByUid.delete(uid);
    });

    this.loadingByUid.set(uid, task);
    return task;
  }

  private subscribeSlice<K extends keyof WorkspaceSnapshot>(
    user: AppUser,
    key: K,
    onData: (data: WorkspaceSnapshot[K]) => void,
    onError: (err: Error) => void
  ): () => void {
    const sub: Subscriber<K> = { uid: user.uid, key, onData, onError };
    this.subscribers.add(sub as unknown as Subscriber<keyof WorkspaceSnapshot>);
    this.ensurePollingStarted();

    const cached = this.cacheByUid.get(user.uid);
    if (cached) {
      onData(cached[key]);
    } else {
      this.loadWorkspace(user.uid, false).catch((err) => {
        onError(err instanceof Error ? err : new Error(String(err)));
      });
    }

    return () => {
      this.subscribers.delete(sub as unknown as Subscriber<keyof WorkspaceSnapshot>);
      this.maybeStopPolling();
    };
  }

  async bootstrapWorkspace(
    user: AppUser,
    defaults?: { businessName?: string; ownerName?: string }
  ): Promise<void> {
    const res = await apiFetch<{ workspace: Record<string, unknown> }>('/api/workspace/bootstrap', {
      method: 'POST',
      body: JSON.stringify(defaults || {}),
    });
    const snap = normalizeWorkspace(res.workspace || {});
    this.cacheByUid.set(user.uid, snap);
    this.emitKeys(user.uid, [
      'settings',
      'profile',
      'receiptTemplate',
      'businesses',
      'expenseCategories',
      'expenses',
      'products',
      'customers',
      'businessPartners',
      'personalLoans',
      'pathaoParcels',
      'customerReceipts',
      'activityLogs',
    ]);
  }

  subscribeBusinesses = (
    user: AppUser,
    onData: (businesses: BusinessProfile[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'businesses', onData, onError);

  async addBusiness(user: AppUser, name: string): Promise<BusinessProfile> {
    const res = await apiFetch<{
      created: BusinessProfile;
      businesses: BusinessProfile[];
      settings?: UserSettings | null;
    }>('/api/businesses', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businesses: hydrated.businesses,
      ...(hydrated.settings !== undefined ? { settings: hydrated.settings } : {}),
    });
    return hydrated.created;
  }

  async renameBusiness(
    user: AppUser,
    business: BusinessProfile,
    newName: string
  ): Promise<void> {
    const res = await apiFetch<{
      businesses: BusinessProfile[];
      settings?: UserSettings | null;
    }>(`/api/businesses/${encodeURIComponent(business.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ name: newName }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businesses: hydrated.businesses,
      ...(hydrated.settings !== undefined ? { settings: hydrated.settings } : {}),
    });
  }

  async deleteBusiness(
    user: AppUser,
    business: BusinessProfile,
    _remainingBusinesses?: BusinessProfile[]
  ): Promise<void> {
    const res = await apiFetch<{
      businesses: BusinessProfile[];
      settings?: UserSettings | null;
    }>(`/api/businesses/${encodeURIComponent(business.id)}`, {
      method: 'DELETE',
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businesses: hydrated.businesses,
      ...(hydrated.settings !== undefined ? { settings: hydrated.settings } : {}),
    });
  }

  subscribeExpenses = (
    user: AppUser,
    onData: (items: Expense[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'expenses', onData, onError);

  subscribeExpenseCategories = (
    user: AppUser,
    onData: (items: ExpenseCategoryItem[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'expenseCategories', onData, onError);

  async addExpenseCategory(
    user: AppUser,
    mode: AppMode,
    label: string,
    options?: ExpenseCategoryOptions
  ): Promise<ExpenseCategoryItem> {
    const res = await apiFetch<{
      category: ExpenseCategoryItem;
      expenseCategories: ExpenseCategoryItem[];
    }>('/api/expense-categories', {
      method: 'POST',
      body: JSON.stringify({
        mode,
        label,
        photoUrl: options?.photoUrl || '',
        quantity: options?.quantity ?? 0,
        unitPrice: options?.unitPrice ?? 0,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { expenseCategories: hydrated.expenseCategories });
    return hydrated.category;
  }

  async updateExpenseCategory(
    user: AppUser,
    categoryDocId: string,
    updates: {
      label?: string;
      photoUrl?: string;
      quantity?: number;
      unitPrice?: number;
    }
  ): Promise<void> {
    const res = await apiFetch<{ expenseCategories: ExpenseCategoryItem[] }>(
      `/api/expense-categories/${encodeURIComponent(categoryDocId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(updates),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { expenseCategories: hydrated.expenseCategories });
  }

  async deleteExpenseCategory(user: AppUser, categoryDocId: string): Promise<void> {
    const res = await apiFetch<{ expenseCategories: ExpenseCategoryItem[] }>(
      `/api/expense-categories/${encodeURIComponent(categoryDocId)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { expenseCategories: hydrated.expenseCategories });
  }

  async restoreDefaultExpenseCategories(
    user: AppUser,
    mode: AppMode,
    _existingKeys: Set<string>
  ): Promise<void> {
    const res = await apiFetch<{ expenseCategories: ExpenseCategoryItem[] }>(
      '/api/expense-categories/restore-defaults',
      {
        method: 'POST',
        body: JSON.stringify({ mode }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { expenseCategories: hydrated.expenseCategories });
  }

  subscribeProducts = (
    user: AppUser,
    onData: (items: Product[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'products', onData, onError);

  subscribeCustomers = (
    user: AppUser,
    onData: (items: Customer[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'customers', onData, onError);

  subscribeSettings = (
    user: AppUser,
    onData: (settings: UserSettings | null) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'settings', onData, onError);

  subscribeUserProfile = (
    user: AppUser,
    onData: (profile: UserProfileData | null) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'profile', onData, onError);

  async saveUserProfile(
    user: AppUser,
    values: { displayName: string; photoUrl: string }
  ): Promise<void> {
    const res = await apiFetch<{ profile: UserProfileData }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(values),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { profile: hydrated.profile });
  }

  subscribeActivityLogs = (
    user: AppUser,
    onData: (logs: ActivityLog[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'activityLogs', onData, onError);

  async fetchExpenseReceipts(expenseId: string, _user: AppUser): Promise<ReceiptAsset[]> {
    const res = await apiFetch<{ receipts: ReceiptAsset[] }>(
      `/api/expenses/${encodeURIComponent(expenseId)}/receipts`,
      { method: 'GET' }
    );
    return hydrateTimestamps(res.receipts || []);
  }

  async saveExpense(
    user: AppUser,
    values: ExpenseFormValues,
    receipts: StagedAssetInput[],
    removedReceiptIds: string[],
    existing?: Expense,
    businessId?: string
  ): Promise<string> {
    const res = await apiFetch<{
      expenseId: string;
      expenses: Expense[];
      activityLogs: ActivityLog[];
    }>('/api/expenses/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        businessId,
        values,
        receipts,
        removedReceiptIds,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      expenses: hydrated.expenses,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.expenseId;
  }

  async updateExpensePayment(
    user: AppUser,
    expense: Expense,
    nextPaidAmount: number
  ): Promise<void> {
    const res = await apiFetch<{ expenses: Expense[]; activityLogs: ActivityLog[] }>(
      `/api/expenses/${encodeURIComponent(expense.id)}/payment`,
      {
        method: 'PATCH',
        body: JSON.stringify({ nextPaidAmount }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      expenses: hydrated.expenses,
      activityLogs: hydrated.activityLogs,
    });
  }

  async deleteExpense(user: AppUser, expense: Expense): Promise<void> {
    const res = await apiFetch<{ expenses: Expense[]; activityLogs: ActivityLog[] }>(
      `/api/expenses/${encodeURIComponent(expense.id)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      expenses: hydrated.expenses,
      activityLogs: hydrated.activityLogs,
    });
  }

  async fetchProductPhotos(productId: string, _user: AppUser): Promise<ProductPhoto[]> {
    const res = await apiFetch<{ photos: ProductPhoto[] }>(
      `/api/products/${encodeURIComponent(productId)}/photos`,
      { method: 'GET' }
    );
    return hydrateTimestamps(res.photos || []);
  }

  async saveProduct(
    user: AppUser,
    values: ProductFormValues,
    photos: StagedAssetInput[],
    removedPhotoIds: string[],
    existing?: Product,
    businessId?: string
  ): Promise<string> {
    const res = await apiFetch<{
      productId: string;
      products: Product[];
      activityLogs: ActivityLog[];
    }>('/api/products/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        businessId,
        values,
        photos,
        removedPhotoIds,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      products: hydrated.products,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.productId;
  }

  async adjustProductStock(
    user: AppUser,
    product: Product,
    newStockQty: number
  ): Promise<void> {
    const res = await apiFetch<{ products: Product[]; activityLogs: ActivityLog[] }>(
      `/api/products/${encodeURIComponent(product.id)}/stock`,
      {
        method: 'PATCH',
        body: JSON.stringify({ newStockQty }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      products: hydrated.products,
      activityLogs: hydrated.activityLogs,
    });
  }

  async deleteProduct(user: AppUser, product: Product): Promise<void> {
    const res = await apiFetch<{ products: Product[]; activityLogs: ActivityLog[] }>(
      `/api/products/${encodeURIComponent(product.id)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      products: hydrated.products,
      activityLogs: hydrated.activityLogs,
    });
  }

  async saveCustomer(
    user: AppUser,
    values: CustomerFormValues,
    existing?: Customer,
    businessId?: string,
    recordOrder?: boolean
  ): Promise<string> {
    const res = await apiFetch<{
      customerId: string;
      customers: Customer[];
      activityLogs: ActivityLog[];
    }>('/api/customers/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        businessId,
        recordOrder,
        values,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customers: hydrated.customers,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.customerId;
  }

  async incrementCustomerOrderMetrics(
    customer: Customer,
    orderAmount: number,
    orderDate: string
  ): Promise<void> {
    const res = await apiFetch<{ customers: Customer[] }>(
      `/api/customers/${encodeURIComponent(customer.id)}/increment-metrics`,
      {
        method: 'POST',
        body: JSON.stringify({ orderAmount, orderDate }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(customer.userId, { customers: hydrated.customers });
  }

  async updateCustomerOrderStatus(
    user: AppUser,
    customer: Customer,
    orderStatus: CustomerOrderStatus,
    bookedDate?: string
  ): Promise<void> {
    const res = await apiFetch<{ customers: Customer[]; activityLogs: ActivityLog[] }>(
      `/api/customers/${encodeURIComponent(customer.id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ orderStatus, bookedDate }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customers: hydrated.customers,
      activityLogs: hydrated.activityLogs,
    });
  }

  async updateCustomerBookedDate(
    user: AppUser,
    customer: Customer,
    bookedDate: string
  ): Promise<void> {
    const res = await apiFetch<{ customers: Customer[]; activityLogs: ActivityLog[] }>(
      `/api/customers/${encodeURIComponent(customer.id)}/booked-date`,
      {
        method: 'PATCH',
        body: JSON.stringify({ bookedDate }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customers: hydrated.customers,
      activityLogs: hydrated.activityLogs,
    });
  }

  async updateCustomerPayment(
    user: AppUser,
    customer: Customer,
    nextPaidAmount: number,
    nextDueAmount?: number
  ): Promise<void> {
    const res = await apiFetch<{ customers: Customer[]; activityLogs: ActivityLog[] }>(
      `/api/customers/${encodeURIComponent(customer.id)}/payment`,
      {
        method: 'PATCH',
        body: JSON.stringify({ nextPaidAmount, nextDueAmount }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customers: hydrated.customers,
      activityLogs: hydrated.activityLogs,
    });
  }

  async deleteCustomer(user: AppUser, customer: Customer): Promise<void> {
    const res = await apiFetch<{ customers: Customer[]; activityLogs: ActivityLog[] }>(
      `/api/customers/${encodeURIComponent(customer.id)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customers: hydrated.customers,
      activityLogs: hydrated.activityLogs,
    });
  }

  subscribeBusinessPartners = (
    user: AppUser,
    onData: (partners: BusinessPartner[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'businessPartners', onData, onError);

  async saveBusinessPartner(
    user: AppUser,
    values: BusinessPartnerFormValues,
    existing?: BusinessPartner,
    businessId?: string
  ): Promise<string> {
    const res = await apiFetch<{
      partnerIds: string[];
      businessPartners: BusinessPartner[];
      activityLogs: ActivityLog[];
    }>('/api/partners/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        businessId,
        entries: [values],
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businessPartners: hydrated.businessPartners,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.partnerIds[0] || '';
  }

  async saveMultipleBusinessPartners(
    user: AppUser,
    entries: BusinessPartnerFormValues[],
    businessId?: string
  ): Promise<string[]> {
    const res = await apiFetch<{
      partnerIds: string[];
      businessPartners: BusinessPartner[];
      activityLogs: ActivityLog[];
    }>('/api/partners/save', {
      method: 'POST',
      body: JSON.stringify({
        businessId,
        entries,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businessPartners: hydrated.businessPartners,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.partnerIds;
  }

  async deleteBusinessPartner(user: AppUser, partner: BusinessPartner): Promise<void> {
    const res = await apiFetch<{
      businessPartners: BusinessPartner[];
      activityLogs: ActivityLog[];
    }>(`/api/partners/${encodeURIComponent(partner.id)}`, { method: 'DELETE' });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      businessPartners: hydrated.businessPartners,
      activityLogs: hydrated.activityLogs,
    });
  }

  subscribePersonalLoans = (
    user: AppUser,
    onData: (loans: PersonalLoan[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'personalLoans', onData, onError);

  async savePersonalLoan(
    user: AppUser,
    values: PersonalLoanFormValues,
    existing?: PersonalLoan
  ): Promise<string> {
    const res = await apiFetch<{
      loanIds: string[];
      personalLoans: PersonalLoan[];
      activityLogs: ActivityLog[];
    }>('/api/loans/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        entries: [values],
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      personalLoans: hydrated.personalLoans,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.loanIds[0] || '';
  }

  async saveMultiplePersonalLoans(
    user: AppUser,
    entries: PersonalLoanFormValues[]
  ): Promise<string[]> {
    const res = await apiFetch<{
      loanIds: string[];
      personalLoans: PersonalLoan[];
      activityLogs: ActivityLog[];
    }>('/api/loans/save', {
      method: 'POST',
      body: JSON.stringify({ entries }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      personalLoans: hydrated.personalLoans,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.loanIds;
  }

  async deletePersonalLoan(user: AppUser, loan: PersonalLoan): Promise<void> {
    const res = await apiFetch<{ personalLoans: PersonalLoan[]; activityLogs: ActivityLog[] }>(
      `/api/loans/${encodeURIComponent(loan.id)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      personalLoans: hydrated.personalLoans,
      activityLogs: hydrated.activityLogs,
    });
  }

  subscribePathaoParcels = (
    user: AppUser,
    onData: (parcels: PathaoParcel[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'pathaoParcels', onData, onError);

  async fetchPathaoServerStatus(ctx?: PathaoMerchantContext): Promise<PathaoServerStatus> {
    return apiFetch<PathaoServerStatus>('/api/pathao/status', {
      method: 'GET',
      headers: buildMerchantHeaders(ctx),
    });
  }

  async fetchPathaoStores(ctx?: PathaoMerchantContext): Promise<PathaoStoreOption[]> {
    const data = await apiFetch<{ stores?: PathaoStoreOption[] }>('/api/pathao/stores', {
      method: 'GET',
      headers: buildMerchantHeaders(ctx),
    });
    return Array.isArray(data.stores) ? data.stores : [];
  }

  async dispatchPathaoParcel(
    user: AppUser,
    values: PathaoParcelFormValues,
    options: DispatchPathaoOptions
  ): Promise<{ parcelId: string; consignmentId: string; orderStatus: string }> {
    const { existing, mode } = options;
    const resolvedBusinessId = (
      options.businessId !== undefined ? options.businessId : existing?.businessId || ''
    ).slice(0, 128);
    const safeOrderId = (values.merchantOrderId || generateSafeId('ORD'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);

    let consignmentId = existing?.consignmentId || '';
    let orderStatus = existing?.orderStatus || 'Queued (Draft)';
    let deliveryFee = existing?.deliveryFee || 0;
    let dispatchMode: 'api' | 'queued' = mode;

    if (mode === 'api') {
      const data = await apiFetch<{
        consignment_id?: string;
        order_status?: string;
        delivery_fee?: number;
      }>('/api/pathao/orders', {
        method: 'POST',
        headers: buildMerchantHeaders({ businessId: resolvedBusinessId }),
        body: JSON.stringify({
          store_id: Math.max(0, Math.round(Number(values.storeId) || 0)),
          merchant_order_id: safeOrderId,
          recipient_name: values.recipientName.trim().slice(0, 140),
          recipient_phone: values.recipientPhone.trim().slice(0, 20),
          recipient_address: values.recipientAddress.trim().slice(0, 300),
          delivery_type: Number(values.deliveryType) === 12 ? 12 : 48,
          item_type: Number(values.itemType) === 1 ? 1 : 2,
          item_quantity: Math.max(1, Math.round(Number(values.itemQuantity) || 1)),
          item_weight: Math.max(
            0.1,
            Math.min(500, Math.round((Number(values.itemWeight) || 0.5) * 100) / 100)
          ),
          amount_to_collect: Math.max(0, Math.round(Number(values.amountToCollect) || 0)),
          item_description: (values.itemDescription || '').trim().slice(0, 300),
          special_instruction: (values.specialInstruction || '').trim().slice(0, 300),
        }),
      });
      consignmentId = String(data.consignment_id || '').slice(0, 80);
      orderStatus = String(data.order_status || 'Pending').slice(0, 80) || 'Pending';
      deliveryFee = Math.max(0, Number(data.delivery_fee || 0));
      dispatchMode = 'api';
    } else if (!existing || existing.dispatchMode === 'queued') {
      consignmentId = '';
      orderStatus = 'Queued (Draft)';
      deliveryFee = 0;
      dispatchMode = 'queued';
    }

    const res = await apiFetch<{
      parcelId: string;
      pathaoParcels: PathaoParcel[];
      activityLogs: ActivityLog[];
    }>('/api/pathao-parcels/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        businessId: resolvedBusinessId,
        parcel: {
          customerId: (values.customerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128),
          merchantOrderId: safeOrderId,
          consignmentId,
          storeId: Math.max(0, Math.round(Number(values.storeId) || 0)),
          storeName: (values.storeName || '').trim().slice(0, 120),
          recipientName: values.recipientName.trim().slice(0, 140),
          recipientPhone: values.recipientPhone.trim().slice(0, 20),
          recipientAddress: values.recipientAddress.trim().slice(0, 300),
          recipientDistrict: (values.recipientDistrict || 'Dhaka').trim().slice(0, 80),
          deliveryType: Number(values.deliveryType) === 12 ? 12 : 48,
          itemType: Number(values.itemType) === 1 ? 1 : 2,
          itemQuantity: Math.max(1, Math.round(Number(values.itemQuantity) || 1)),
          itemWeight: Math.max(
            0.1,
            Math.min(500, Math.round((Number(values.itemWeight) || 0.5) * 100) / 100)
          ),
          amountToCollect: Math.max(0, Math.round(Number(values.amountToCollect) || 0)),
          deliveryFee,
          itemDescription: (values.itemDescription || '').trim().slice(0, 300),
          specialInstruction: (values.specialInstruction || '').trim().slice(0, 300),
          orderStatus,
          dispatchMode,
        },
      }),
    });

    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      pathaoParcels: hydrated.pathaoParcels,
      activityLogs: hydrated.activityLogs,
    });

    return { parcelId: hydrated.parcelId, consignmentId, orderStatus };
  }

  async refreshPathaoParcelStatus(
    parcel: PathaoParcel,
    ctx?: PathaoMerchantContext
  ): Promise<string> {
    if (!parcel.consignmentId) {
      throw new Error('This parcel does not have a Pathao Consignment ID yet.');
    }
    const data = await apiFetch<{ order_status?: string }>(
      `/api/pathao/orders/${encodeURIComponent(parcel.consignmentId)}`,
      {
        method: 'GET',
        headers: buildMerchantHeaders({ businessId: ctx?.businessId ?? parcel.businessId }),
      }
    );
    const nextStatus = String(data.order_status || parcel.orderStatus || 'Pending')
      .trim()
      .slice(0, 80);

    const res = await apiFetch<{ pathaoParcels: PathaoParcel[] }>(
      `/api/pathao-parcels/${encodeURIComponent(parcel.id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ orderStatus: nextStatus }),
      }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(parcel.userId, { pathaoParcels: hydrated.pathaoParcels });
    return nextStatus;
  }

  async deletePathaoParcel(user: AppUser, parcel: PathaoParcel): Promise<void> {
    const res = await apiFetch<{ pathaoParcels: PathaoParcel[]; activityLogs: ActivityLog[] }>(
      `/api/pathao-parcels/${encodeURIComponent(parcel.id)}`,
      { method: 'DELETE' }
    );
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      pathaoParcels: hydrated.pathaoParcels,
      activityLogs: hydrated.activityLogs,
    });
  }

  async saveSettings(
    user: AppUser,
    values: SettingsFormValues,
    _hasExisting: boolean
  ): Promise<void> {
    const res = await apiFetch<{ settings: UserSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(values),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { settings: hydrated.settings });
  }

  subscribeReceiptTemplate = (
    user: AppUser,
    onData: (template: ReceiptTemplate | null) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'receiptTemplate', onData, onError);

  async saveReceiptTemplate(
    user: AppUser,
    values: ReceiptTemplateFormValues,
    _hasExisting: boolean
  ): Promise<void> {
    const res = await apiFetch<{ receiptTemplate: ReceiptTemplate }>('/api/receipt-template', {
      method: 'PUT',
      body: JSON.stringify(values),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, { receiptTemplate: hydrated.receiptTemplate });
  }

  subscribeCustomerReceipts = (
    user: AppUser,
    onData: (receipts: CustomerReceipt[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeSlice(user, 'customerReceipts', onData, onError);

  async saveCustomerReceipt(
    user: AppUser,
    values: CustomerReceiptFormValues,
    existing?: CustomerReceipt,
    activeMode: AppMode = 'business',
    businessId?: string
  ): Promise<string> {
    const res = await apiFetch<{
      receiptId: string;
      customerReceipts: CustomerReceipt[];
      activityLogs: ActivityLog[];
    }>('/api/receipts/save', {
      method: 'POST',
      body: JSON.stringify({
        existingId: existing?.id,
        activeMode,
        businessId,
        values,
      }),
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customerReceipts: hydrated.customerReceipts,
      activityLogs: hydrated.activityLogs,
    });
    return hydrated.receiptId;
  }

  async deleteCustomerReceipt(
    user: AppUser,
    receipt: CustomerReceipt,
    activeMode: AppMode = 'business'
  ): Promise<void> {
    const res = await apiFetch<{
      customerReceipts: CustomerReceipt[];
      activityLogs: ActivityLog[];
    }>(`/api/receipts/${encodeURIComponent(receipt.id)}?mode=${encodeURIComponent(activeMode)}`, {
      method: 'DELETE',
    });
    const hydrated = hydrateTimestamps(res);
    this.patchWorkspace(user.uid, {
      customerReceipts: hydrated.customerReceipts,
      activityLogs: hydrated.activityLogs,
    });
  }

  async checkIsAdmin(_user: AppUser): Promise<boolean> {
    try {
      const res = await apiFetch<{ isAdmin: boolean }>('/api/auth/is-admin', { method: 'GET' });
      return Boolean(res.isAdmin);
    } catch {
      return false;
    }
  }

  async recordUserLogin(
    _user: AppUser,
    _defaults?: { businessName?: string; ownerName?: string }
  ): Promise<void> {
    // Recorded server-side during /api/auth/login and /api/auth/register
  }

  markFreshLoginAttempt(): void {}

  clearSessionLoginMarker(uid?: string): void {
    if (uid) {
      this.cacheByUid.delete(uid);
      this.loadingByUid.delete(uid);
    } else {
      this.cacheByUid.clear();
      this.loadingByUid.clear();
    }
    this.adminCache = null;
    this.adminLoading = null;
  }

  private async loadAdminOverview(force = false): Promise<AdminSnapshot> {
    if (!force && this.adminCache) return this.adminCache;
    if (this.adminLoading) return this.adminLoading;

    this.adminLoading = (async () => {
      const raw = await apiFetch<AdminSnapshot>('/api/admin/overview', { method: 'GET' });
      const snap = hydrateTimestamps(raw);
      this.adminCache = snap;
      for (const sub of this.adminSubscribers) {
        sub.onData(snap[sub.key]);
      }
      return snap;
    })().finally(() => {
      this.adminLoading = null;
    });

    return this.adminLoading;
  }

  private subscribeAdminSlice<K extends keyof AdminSnapshot>(
    key: K,
    onData: (data: AdminSnapshot[K]) => void,
    onError: (err: Error) => void
  ): () => void {
    const sub: AdminSubscriber<K> = { key, onData, onError };
    this.adminSubscribers.add(sub as unknown as AdminSubscriber<keyof AdminSnapshot>);

    this.loadAdminOverview(true)
      .then((snap) => onData(snap[key]))
      .catch((err) => onError(err instanceof Error ? err : new Error(String(err))));

    return () => {
      this.adminSubscribers.delete(sub as unknown as AdminSubscriber<keyof AdminSnapshot>);
    };
  }

  subscribeAllUserDirectory = (
    onData: (entries: UserDirectoryEntry[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeAdminSlice('directory', onData, onError);

  subscribeAllSettingsForAdmin = (
    onData: (items: UserSettings[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeAdminSlice('settings', onData, onError);

  subscribeAllBusinessesForAdmin = (
    onData: (items: BusinessProfile[]) => void,
    onError: (err: Error) => void
  ) => this.subscribeAdminSlice('businesses', onData, onError);

  async issueAdminResetCode(
    targetUid: string
  ): Promise<{ resetCode: string; expiresInMinutes: number }> {
    return apiFetch<{ resetCode: string; expiresInMinutes: number }>(
      `/api/admin/users/${encodeURIComponent(targetUid)}/reset-code`,
      { method: 'POST' }
    );
  }
}

export const dbService: BusinessDataAdapter = new ApiBusinessAdapter();
