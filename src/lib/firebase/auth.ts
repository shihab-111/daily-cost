import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  User,
  UserCredential,
} from 'firebase/auth';
import { auth } from './client';

export async function signInWithUserEmail(
  email: string,
  password: string,
  rememberMe: boolean
) {
  try {
    await setPersistence(
      auth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
  } catch {
    // Fallback to default persistence in storage-restricted contexts
  }
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function registerWithUserEmail(
  email: string,
  password: string,
  displayName: string,
  onCreated?: (uid: string) => void
): Promise<UserCredential> {
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch {
    // Fallback to default persistence
  }
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  onCreated?.(cred.user.uid);

  if (displayName.trim()) {
    try {
      await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
    } catch {
      // Non-fatal if profile display name update fails
    }
  }

  return cred;
}

function isContinueUriFallbackError(err: unknown): boolean {
  const code = ((err as { code?: string })?.code || '').toLowerCase();
  return (
    code === 'auth/unauthorized-continue-uri' ||
    code === 'auth/invalid-continue-uri' ||
    code === 'auth/missing-continue-uri' ||
    code === 'auth/argument-error'
  );
}

export async function updateUserAuthProfile(
  user: User,
  updates: { displayName?: string; photoURL?: string }
): Promise<void> {
  const payload: { displayName?: string; photoURL?: string | null } = {};
  if (typeof updates.displayName === 'string' && updates.displayName.trim()) {
    payload.displayName = updates.displayName.trim().slice(0, 120);
  }
  if (updates.photoURL !== undefined) {
    // Firebase Auth photoURL only supports short URLs (< ~2048 chars), not large data URLs.
    if (updates.photoURL === '') {
      payload.photoURL = '';
    } else if (
      updates.photoURL.startsWith('https://') &&
      updates.photoURL.length <= 1900
    ) {
      payload.photoURL = updates.photoURL;
    }
  }
  if (Object.keys(payload).length === 0) return;
  await updateProfile(user, payload as { displayName?: string | null; photoURL?: string | null });
}

export function hasPasswordProvider(user: User | null): boolean {
  if (!user) return false;
  return user.providerData.some((p) => p.providerId === 'password');
}

export async function changeUserPassword(
  user: User,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!user.email) {
    throw new Error('No email address is associated with this account.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export async function sendUserPasswordResetEmail(email: string): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    throw new Error('Please enter your email address.');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      await sendPasswordResetEmail(auth, cleanEmail, {
        url: `${window.location.origin}/login`,
      });
      return;
    } catch (err) {
      if (!isContinueUriFallbackError(err)) {
        throw err;
      }
    }
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

export async function signOutUser() {
  return signOut(auth);
}
