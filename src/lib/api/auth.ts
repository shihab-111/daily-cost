import { AppUser } from '../../types';
import { apiFetch, setInMemorySessionToken } from './client';

export interface AuthSessionResponse {
  user: AppUser | null;
  isAdmin: boolean;
  token?: string;
}

type AuthListener = (session: { user: AppUser | null; isAdmin: boolean }) => void;

const authListeners = new Set<AuthListener>();
let currentSession: { user: AppUser | null; isAdmin: boolean } = {
  user: null,
  isAdmin: false,
};

export function getCurrentAuthUser(): AppUser | null {
  return currentSession.user;
}

export function getCurrentIsAdmin(): boolean {
  return currentSession.isAdmin;
}

export function emitAuthSession(next: { user: AppUser | null; isAdmin: boolean }): void {
  currentSession = next;
  for (const listener of authListeners) {
    listener(next);
  }
}

export function subscribeAuthSession(listener: AuthListener): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export async function restoreAuthSession(): Promise<{ user: AppUser | null; isAdmin: boolean }> {
  const res = await apiFetch<AuthSessionResponse>('/api/auth/me', { method: 'GET' });
  const next = {
    user: res.user || null,
    isAdmin: Boolean(res.isAdmin),
  };
  emitAuthSession(next);
  return next;
}

export async function signInWithUserEmail(
  email: string,
  password: string,
  rememberMe: boolean
): Promise<{ user: AppUser; isAdmin: boolean }> {
  const res = await apiFetch<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim(),
      password,
      rememberMe,
    }),
  });
  if (!res.user) {
    throw new Error('Sign in did not return a user session.');
  }
  if (res.token) {
    setInMemorySessionToken(res.token);
  }
  const next = {
    user: res.user,
    isAdmin: Boolean(res.isAdmin),
  };
  emitAuthSession(next);
  return next;
}

export async function registerWithUserEmail(
  email: string,
  password: string,
  displayName: string,
  businessName: string
): Promise<{ user: AppUser; isAdmin: boolean }> {
  const res = await apiFetch<AuthSessionResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim(),
      password,
      displayName: displayName.trim(),
      businessName: businessName.trim() || 'EkTally',
    }),
  });
  if (!res.user) {
    throw new Error('Registration did not return a user session.');
  }
  if (res.token) {
    setInMemorySessionToken(res.token);
  }
  const next = {
    user: res.user,
    isAdmin: Boolean(res.isAdmin),
  };
  emitAuthSession(next);
  return next;
}

export async function changeUserPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  await apiFetch<{ ok: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function resetUserPasswordWithCode(
  email: string,
  resetCode: string,
  newPassword: string
): Promise<void> {
  await apiFetch<{ ok: boolean }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim(),
      resetCode: resetCode.trim(),
      newPassword,
    }),
  });
}

export async function signOutUser(): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setInMemorySessionToken(null);
    emitAuthSession({ user: null, isAdmin: false });
  }
}
