import { AppTimestamp } from '../../types';

let inMemoryBearerToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemoryBearerToken = token || null;
}

export function getInMemorySessionToken(): string | null {
  return inMemoryBearerToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryBearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed (HTTP ${res.status})`;
    const code = typeof payload.code === 'string' ? payload.code : undefined;
    throw new ApiError(msg, res.status, code);
  }

  return payload as T;
}

export function toAppTimestamp(value: unknown): AppTimestamp | undefined {
  if (!value) return undefined;
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AppTimestamp).toMillis === 'function'
  ) {
    return value as AppTimestamp;
  }
  let ms = 0;
  if (typeof value === 'number' && Number.isFinite(value)) {
    ms = value;
  } else if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) ms = parsed;
  }
  if (!ms) return undefined;
  return {
    toDate: () => new Date(ms),
    toMillis: () => ms,
  };
}

const TIMESTAMP_KEYS = new Set(['createdAt', 'updatedAt', 'firstLoginAt', 'lastLoginAt']);

export function hydrateTimestamps<T>(input: T): T {
  if (!input || typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map((item) => hydrateTimestamps(item)) as unknown as T;
  }
  const obj = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (TIMESTAMP_KEYS.has(k)) {
      out[k] = toAppTimestamp(v);
    } else if (v && typeof v === 'object') {
      out[k] = hydrateTimestamps(v);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}
