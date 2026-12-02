import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { AppUser, UserProfileData } from '../types';
import {
  changeUserPassword,
  emitAuthSession,
  getCurrentAuthUser,
  registerWithUserEmail,
  resetUserPasswordWithCode,
  restoreAuthSession,
  signInWithUserEmail,
  signOutUser,
  subscribeAuthSession,
} from '../lib/api/auth';
import { ApiError } from '../lib/api/client';
import { dbService } from '../lib/api/db';
import { processAvatarImage } from '../lib/api/storage';

interface AuthContextValue {
  user: AppUser | null;
  userProfile: UserProfileData | null;
  profileDisplayName: string;
  profilePhotoUrl: string;
  canChangePassword: boolean;
  authLoading: boolean;
  verifyingTenant: boolean;
  isAuthorized: boolean;
  isAdmin: boolean;
  authError: string | null;
  loginWithEmail: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    displayName: string,
    businessName: string
  ) => Promise<void>;
  updateMyProfile: (input: {
    displayName: string;
    photoFile?: File | null;
    photoUrl?: string;
  }) => Promise<void>;
  changeMyPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  resetPasswordWithCode: (email: string, resetCode: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language, t } = useLanguage();
  const [user, setUser] = useState<AppUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileData | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [verifyingTenant, setVerifyingTenant] = useState(false);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const hydrateWorkspace = useCallback(
    async (
      nextUser: AppUser,
      adminStatus: boolean,
      defaults?: { businessName?: string; ownerName?: string }
    ) => {
      setVerifyingTenant(true);
      try {
        await dbService.bootstrapWorkspace(nextUser, defaults);
        setUser(nextUser);
        setIsAuthorized(true);
        setIsAdmin(adminStatus);
        setAuthError(null);
      } catch (err) {
        setIsAuthorized(false);
        setIsAdmin(false);
        setAuthError(
          err instanceof Error && err.message ? err.message : t.authErrors.initFailed
        );
      } finally {
        setVerifyingTenant(false);
        setAuthLoading(false);
      }
    },
    [t.authErrors.initFailed]
  );

  useEffect(() => {
    let active = true;

    const unsub = subscribeAuthSession((session) => {
      if (!active) return;
      if (!session.user) {
        setUser(null);
        setUserProfile(null);
        setIsAuthorized(false);
        setIsAdmin(false);
        setVerifyingTenant(false);
        setAuthLoading(false);
      } else {
        setUser(session.user);
        setIsAdmin(session.isAdmin);
      }
    });

    restoreAuthSession()
      .then(async (session) => {
        if (!active) return;
        if (!session.user) {
          setUser(null);
          setIsAuthorized(false);
          setIsAdmin(false);
          setAuthLoading(false);
          return;
        }
        await hydrateWorkspace(session.user, session.isAdmin);
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setIsAuthorized(false);
        setIsAdmin(false);
        setAuthLoading(false);
      });

    return () => {
      active = false;
      unsub();
    };
  }, [hydrateWorkspace]);

  useEffect(() => {
    if (!user || !isAuthorized) {
      setUserProfile(null);
      return;
    }
    const unsub = dbService.subscribeUserProfile(
      user,
      (profile) => setUserProfile(profile),
      () => undefined
    );
    return () => unsub();
  }, [user, isAuthorized]);

  const mapAuthError = useCallback(
    (err: unknown, fallback: string): string => {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        return t.authErrors.emailInUse;
      }
      if (code === 'auth/invalid-email') {
        return t.authErrors.invalidEmail;
      }
      if (code === 'auth/weak-password') {
        return t.authErrors.weakPassword;
      }
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        return t.authErrors.invalidCredential;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return language === 'bn'
          ? 'সার্ভারের সাথে সংযোগ করতে ইন্টারনেট সংযোগ প্রয়োজন।'
          : 'An internet connection is required to connect to your server.';
      }
      if (err instanceof ApiError && err.message) {
        return err.message;
      }
      return err instanceof Error && err.message ? err.message : fallback;
    },
    [language, t.authErrors]
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string, rememberMe: boolean) => {
      setAuthError(null);
      try {
        const session = await signInWithUserEmail(email, password, rememberMe);
        await hydrateWorkspace(session.user, session.isAdmin);
      } catch (err) {
        dbService.clearSessionLoginMarker();
        setAuthError(mapAuthError(err, t.authErrors.signInFailed));
        throw err;
      }
    },
    [hydrateWorkspace, mapAuthError, t.authErrors.signInFailed]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName: string, businessName: string) => {
      setAuthError(null);
      try {
        const session = await registerWithUserEmail(email, password, displayName, businessName);
        await hydrateWorkspace(session.user, session.isAdmin, {
          businessName,
          ownerName: displayName,
        });
      } catch (err) {
        dbService.clearSessionLoginMarker();
        setAuthError(mapAuthError(err, t.authErrors.registerFailed));
        throw err;
      }
    },
    [hydrateWorkspace, mapAuthError, t.authErrors.registerFailed]
  );

  const updateMyProfile = useCallback(
    async (input: { displayName: string; photoFile?: File | null; photoUrl?: string }) => {
      const currentUser = getCurrentAuthUser() || user;
      if (!currentUser) {
        throw new Error('You must be signed in to update your profile.');
      }
      const cleanName = input.displayName.trim().slice(0, 120);
      if (!cleanName) {
        throw new Error('Your name is required.');
      }

      let resolvedPhotoUrl =
        input.photoUrl !== undefined
          ? input.photoUrl
          : userProfile?.photoUrl ?? currentUser.photoURL ?? '';

      if (input.photoFile) {
        resolvedPhotoUrl = await processAvatarImage(input.photoFile);
      }

      resolvedPhotoUrl = (resolvedPhotoUrl || '').slice(0, 80000);

      await dbService.saveUserProfile(
        currentUser,
        { displayName: cleanName, photoUrl: resolvedPhotoUrl },
        Boolean(userProfile)
      );

      const updatedUser: AppUser = {
        ...currentUser,
        displayName: cleanName,
        photoURL: resolvedPhotoUrl,
      };
      setUser(updatedUser);
      emitAuthSession({ user: updatedUser, isAdmin });
      setUserProfile((prev) => ({
        id: currentUser.uid,
        userId: currentUser.uid,
        displayName: cleanName,
        photoUrl: resolvedPhotoUrl,
        createdAt: prev?.createdAt,
        updatedAt: prev?.updatedAt,
      }));
    },
    [isAdmin, user, userProfile]
  );

  const changeMyPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!user) {
        throw new Error('You must be signed in to change your password.');
      }
      try {
        await changeUserPassword(currentPassword, newPassword);
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
          throw new Error(
            language === 'bn' ? 'বর্তমান পাসওয়ার্ড সঠিক নয়।' : 'Current password is incorrect.'
          );
        }
        if (code === 'auth/weak-password') {
          throw new Error(t.authErrors.weakPassword);
        }
        throw new Error(mapAuthError(err, 'Unable to update password.'));
      }
    },
    [language, mapAuthError, t.authErrors.weakPassword, user]
  );

  const resetPasswordWithCode = useCallback(
    async (email: string, resetCode: string, newPassword: string) => {
      await resetUserPasswordWithCode(email, resetCode, newPassword);
    },
    []
  );

  const logout = useCallback(async () => {
    const currentUid = user?.uid;
    setAuthError(null);
    setIsAdmin(false);
    setIsAuthorized(false);
    setUserProfile(null);
    dbService.clearSessionLoginMarker(currentUid);
    await signOutUser();
    setUser(null);
  }, [user?.uid]);

  const clearError = useCallback(() => setAuthError(null), []);

  const profileDisplayName =
    userProfile?.displayName?.trim() ||
    user?.displayName?.trim() ||
    user?.email?.split('@')[0]?.trim() ||
    t.nav.workspaceOwner;

  const profilePhotoUrl = userProfile?.photoUrl ?? user?.photoURL ?? '';

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        profileDisplayName,
        profilePhotoUrl,
        canChangePassword: Boolean(user),
        authLoading,
        verifyingTenant,
        isAuthorized,
        isAdmin,
        authError,
        loginWithEmail,
        registerWithEmail,
        updateMyProfile,
        changeMyPassword,
        resetPasswordWithCode,
        logout,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
