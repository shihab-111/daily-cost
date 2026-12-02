import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { translateValidationMessage } from '../lib/i18n';
import { EKTALLY_LOGO_LIGHT_URL, EKTALLY_LOGO_URL } from '../lib/utils';
import {
  loginSchema,
  registerSchema,
  resetPasswordWithCodeSchema,
} from '../lib/validators/schemas';
import { Button } from '../components/ui';
import { LanguageToggle } from '../components/ui/LanguageToggle';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { PWAInstallButton } from '../components/ui/PWAControls';
import { BotanicalBackdropCanvas } from '../components/auth/BotanicalBackdropCanvas';

interface LoginPageProps {
  initialMode?: 'login' | 'register';
}

export const LoginPage: React.FC<LoginPageProps> = ({ initialMode = 'login' }) => {
  const {
    user,
    authLoading,
    verifyingTenant,
    isAuthorized,
    authError,
    loginWithEmail,
    registerWithEmail,
    resetPasswordWithCode,
    logout,
    clearError,
  } = useAuth();
  const { language, t } = useLanguage();
  const { theme, isDark } = useTheme();

  const [mode, setMode] = useState<'login' | 'register' | 'reset'>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mobileAuthOpen, setMobileAuthOpen] = useState(initialMode === 'register');

  const isLockedAuthPanel =
    verifyingTenant || Boolean(user && !isAuthorized && Boolean(authError));
  const showMobilePanel = mobileAuthOpen || isLockedAuthPanel;

  useEffect(() => {
    setMode(initialMode);
    if (initialMode === 'register') {
      setMobileAuthOpen(true);
    }
  }, [initialMode]);

  useEffect(() => {
    if (!showMobilePanel) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showMobilePanel]);

  useEffect(() => {
    if (!mobileAuthOpen || isLockedAuthPanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileAuthOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileAuthOpen, isLockedAuthPanel]);

  if (user && isAuthorized) {
    return <Navigate to="/" replace />;
  }

  const switchAuthTab = (next: 'login' | 'register' | 'reset') => {
    setMode(next);
    setFormError(null);
    setResetNotice(null);
    clearError();
  };

  const handleOpenResetMode = () => {
    setFormError(null);
    setResetNotice(null);
    clearError();
    setPassword('');
    setConfirmPassword('');
    setResetCode('');
    setMode('reset');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setResetNotice(null);

    if (mode === 'login') {
      const parsed = loginSchema.safeParse({ email, password, rememberMe });
      if (!parsed.success) {
        setFormError(
          translateValidationMessage(
            parsed.error.issues[0]?.message,
            language,
            t.authErrors.invalidCredential
          )
        );
        return;
      }
      setSubmitting(true);
      try {
        await loginWithEmail(parsed.data.email, parsed.data.password, parsed.data.rememberMe);
      } catch {
        // authError handled by context
      } finally {
        setSubmitting(false);
      }
    } else if (mode === 'register') {
      const parsed = registerSchema.safeParse({
        displayName,
        businessName,
        email,
        password,
        confirmPassword,
      });
      if (!parsed.success) {
        setFormError(
          translateValidationMessage(
            parsed.error.issues[0]?.message,
            language,
            t.authErrors.registerFailed
          )
        );
        return;
      }
      setSubmitting(true);
      try {
        await registerWithEmail(
          parsed.data.email,
          parsed.data.password,
          parsed.data.displayName,
          parsed.data.businessName
        );
      } catch {
        // authError handled by context
      } finally {
        setSubmitting(false);
      }
    } else {
      const parsed = resetPasswordWithCodeSchema.safeParse({
        email,
        resetCode,
        newPassword: password,
        confirmPassword,
      });
      if (!parsed.success) {
        setFormError(
          translateValidationMessage(
            parsed.error.issues[0]?.message,
            language,
            t.authErrors.invalidCredential
          )
        );
        return;
      }
      setSubmitting(true);
      try {
        await resetPasswordWithCode(
          parsed.data.email,
          parsed.data.resetCode,
          parsed.data.newPassword
        );
        setPassword('');
        setConfirmPassword('');
        setResetCode('');
        setMode('login');
        setResetNotice(t.login.resetSuccessNotice);
      } catch (err) {
        setFormError(
          err instanceof Error && err.message ? err.message : t.authErrors.invalidCredential
        );
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleOpenMobileAuth = () => {
    setFormError(null);
    clearError();
    setMobileAuthOpen(true);
  };

  return (
    <div className="relative min-h-[max(100vh,100dvh)] w-full overflow-x-hidden bg-slate-50 dark:bg-[#050507] text-zinc-900 dark:text-zinc-100 flex flex-col justify-between lg:grid lg:grid-cols-2 lg:grid-rows-[1fr_auto]">
      {/* Full-Screen Modern Emerald & Botanical Animated Backdrop (Mobile & PC) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -inset-2 lg:absolute lg:inset-0 bg-gradient-to-br from-emerald-50/90 via-white to-slate-100 dark:from-[#050507] dark:via-[#07150d] dark:to-[#050507] overflow-hidden"
      >
        <div className="absolute -top-32 -left-24 w-[420px] h-[420px] rounded-full bg-emerald-400/20 dark:bg-[#4ade80]/15 blur-[110px]" />
        <div className="absolute -bottom-36 -right-20 w-[460px] h-[460px] rounded-full bg-emerald-500/15 dark:bg-[#22c55e]/15 blur-[120px]" />
        <div className="absolute inset-0 opacity-45 dark:opacity-60 [background-image:linear-gradient(to_right,rgba(16,185,129,0.08)_1px,transparent_1px),linear-gradient(to_bottom,rgba(16,185,129,0.08)_1px,transparent_1px)] dark:[background-image:linear-gradient(to_right,rgba(74,222,128,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(74,222,128,0.06)_1px,transparent_1px)] [background-size:48px_48px] [mask-image:radial-gradient(ellipse_at_center,black_35%,transparent_80%)]" />
        <BotanicalBackdropCanvas theme={theme} />
      </div>

      {/* 1. Brand Mark & Hero Statement (Mobile: Top-aligned compact hero | Desktop: Left Top/Center) */}
      <div className="relative z-10 lg:col-start-1 lg:row-start-1 flex-1 flex flex-col justify-start lg:justify-between px-3.5 pt-4 pb-2 sm:p-10 sm:pt-8 sm:pb-6 lg:p-14 lg:pb-8">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2">
          <img
            src={isDark ? EKTALLY_LOGO_URL : EKTALLY_LOGO_LIGHT_URL}
            alt="EkTally"
            referrerPolicy="no-referrer"
            className="h-[22px] sm:h-9 w-auto object-contain shrink-0"
          />
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <ThemeToggle variant="icon" />
            <LanguageToggle compactMobile />
            <button
              type="button"
              onClick={handleOpenMobileAuth}
              className="lg:hidden inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg bg-[#22c55e] text-zinc-950 hover:bg-[#4ade80] active:scale-[0.97] transition-all duration-200 shadow-[0_0_20px_-4px_rgba(34,197,94,0.4)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{language === 'bn' ? 'লগ ইন' : 'Log In'}</span>
            </button>
          </div>
        </div>

        <div className="mt-14 sm:mt-24 lg:my-auto lg:py-8 max-w-xl">
          <p className="hidden lg:block text-xs font-mono text-emerald-700 dark:text-[#4ade80] mb-2 tracking-wide">
            {t.login.kicker}
          </p>
          <p className="lg:hidden text-[11px] sm:text-xs font-mono text-emerald-700 dark:text-[#4ade80] mb-2.5 tracking-wide">
            {language === 'bn'
              ? 'ব্যবসা ও ব্যক্তিগত হিসাবের দ্বৈত প্ল্যাটফর্ম'
              : 'Dual-Mode Business & Personal Ledger'}
          </p>
          <h1 className="text-[30px] sm:text-4xl font-semibold text-zinc-900 dark:text-white tracking-tight leading-[1.13] text-balance mb-3">
            {t.login.headlinePrefix}{' '}
            <span className="text-emerald-600 dark:text-[#4ade80]">{t.login.headlineHighlight}</span>{' '}
            {t.login.headlineSuffix}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300/90 lg:dark:text-zinc-400 leading-relaxed max-w-md">
            {t.login.subtitle}
          </p>
        </div>
      </div>

      {/* 2. Tenant Auth Panel (Mobile: Animated Overlay Modal | Desktop: Right Column) */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget && !isLockedAuthPanel) {
            setMobileAuthOpen(false);
          }
        }}
        className={`max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:p-4 max-lg:overflow-y-auto max-lg:overflow-x-hidden max-lg:flex max-lg:items-center max-lg:justify-center max-lg:transition-[opacity,visibility,backdrop-filter,background-color] max-lg:duration-300 max-lg:ease-[cubic-bezier(0.22,1,0.36,1)] ${
          showMobilePanel
            ? 'max-lg:bg-zinc-950/50 dark:max-lg:bg-[#030604]/75 max-lg:backdrop-blur-md max-lg:opacity-100 max-lg:visible max-lg:pointer-events-auto'
            : 'max-lg:bg-zinc-950/0 dark:max-lg:bg-[#030604]/0 max-lg:backdrop-blur-none max-lg:opacity-0 max-lg:invisible max-lg:pointer-events-none'
        } lg:relative lg:z-10 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:flex lg:items-center lg:justify-center lg:p-16 lg:overflow-hidden`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[480px] h-[480px] rounded-full bg-emerald-400/15 dark:bg-[#22c55e]/[0.08] blur-[120px]"
        />
        <div
          className={`relative z-10 w-full max-w-md bg-white/95 dark:bg-[#0e1012]/95 backdrop-blur-md border border-emerald-200/80 dark:border-[#4ade80]/20 rounded-2xl sm:rounded-xl p-5 sm:p-8 shadow-2xl shadow-emerald-950/10 dark:shadow-[0_24px_80px_-16px_rgba(34,197,94,0.22)] max-lg:my-auto max-lg:transition-[transform,opacity,filter] max-lg:duration-[350ms] max-lg:ease-[cubic-bezier(0.22,1,0.36,1)] ${
            showMobilePanel
              ? 'max-lg:translate-y-0 max-lg:scale-100 max-lg:opacity-100 max-lg:blur-0'
              : 'max-lg:translate-y-8 max-lg:scale-[0.92] max-lg:opacity-0 max-lg:blur-[2px]'
          }`}
        >
          {!isLockedAuthPanel && (
            <button
              type="button"
              onClick={() => setMobileAuthOpen(false)}
              aria-label={t.common.close}
              className="lg:hidden absolute top-3 right-3 min-w-[40px] min-h-[40px] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#14171a] text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-emerald-400 dark:hover:border-[#4ade80]/30 active:scale-95 inline-flex items-center justify-center transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <div className="mb-3 sm:mb-5 pr-9 lg:pr-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-emerald-700 dark:text-[#4ade80] mb-1 sm:mb-2">
              {mode === 'login' ? (
                <Lock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              ) : mode === 'register' ? (
                <UserPlus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              ) : (
                <KeyRound className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              )}
              <span>{t.login.workspaceTag}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-semibold text-zinc-900 dark:text-zinc-100 tracking-tight">
              {mode === 'login'
                ? t.login.signInTitle
                : mode === 'register'
                ? t.login.registerTitle
                : t.login.resetTitle}
            </h2>
            <p className="hidden sm:block text-xs text-zinc-600 dark:text-zinc-400 mt-1 leading-relaxed">
              {mode === 'reset' ? t.login.resetSubtitle : t.login.authSubtitle}
            </p>
          </div>

          {authLoading || verifyingTenant ? (
            <div className="border border-zinc-200 dark:border-[#27272a] bg-zinc-50 dark:bg-[#121214] rounded-lg p-5 flex items-center gap-3">
              <div className="w-4 h-4 border-2 border-zinc-300 dark:border-zinc-700 border-t-[#22c55e] rounded-full animate-spin shrink-0" />
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {verifyingTenant ? t.login.preparingWorkspace : t.login.checkingSession}
                </p>
                <p className="text-xs text-zinc-500">{t.login.connectingDb}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-3 sm:space-y-5">
              {/* Sign In / Create Account Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-[#27272a] rounded-lg">
                <button
                  type="button"
                  onClick={() => switchAuthTab('login')}
                  className={`min-h-[36px] sm:min-h-0 py-1 sm:py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#22c55e] text-zinc-950 font-semibold shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {t.login.signInTab}
                </button>
                <button
                  type="button"
                  onClick={() => switchAuthTab('register')}
                  className={`min-h-[36px] sm:min-h-0 py-1 sm:py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[#22c55e] text-zinc-950 font-semibold shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {t.login.createAccountTab}
                </button>
              </div>

              {(formError || authError) && (
                <div className="border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 rounded-lg p-2.5 sm:p-3 text-xs text-red-700 dark:text-red-300 leading-relaxed space-y-2">
                  <p>{formError || authError}</p>
                  {user && !isAuthorized && authError && (
                    <button
                      type="button"
                      onClick={logout}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-red-800 dark:text-red-200 underline hover:text-red-950 dark:hover:text-white cursor-pointer"
                    >
                      <LogOut className="w-3 h-3" />
                      <span>{t.login.signOutSwitch}</span>
                    </button>
                  )}
                </div>
              )}

              {resetNotice && (
                <div
                  role="status"
                  className="border border-emerald-200 dark:border-[#22c55e]/30 bg-emerald-50 dark:bg-[#22c55e]/10 rounded-lg p-2.5 sm:p-3 text-xs text-emerald-800 dark:text-[#86efac] leading-relaxed"
                >
                  {resetNotice}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-2.5 sm:space-y-3.5">
                {mode === 'register' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                    <div>
                      <label htmlFor="reg-name" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1 sm:mb-1.5">
                        {t.login.yourName}
                      </label>
                      <input
                        id="reg-name"
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={t.login.namePlaceholder}
                        className="w-full px-3 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-biz" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1 sm:mb-1.5">
                        {t.login.businessName}
                      </label>
                      <input
                        id="reg-biz"
                        type="text"
                        required
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder={t.login.businessPlaceholder}
                        className="w-full px-3 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1 sm:mb-1.5">
                    {t.login.emailAddress}
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.login.emailPlaceholder}
                    className="w-full px-3 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1 sm:mb-1.5">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      {mode === 'reset' ? t.login.newPasswordLabel : t.login.password}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={handleOpenResetMode}
                        disabled={submitting}
                        className="text-[11px] font-medium text-emerald-700 dark:text-[#4ade80] hover:text-emerald-800 dark:hover:text-[#86efac] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {t.login.forgotPassword}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        mode === 'login'
                          ? t.login.passwordPlaceholderLogin
                          : t.login.passwordPlaceholderRegister
                      }
                      className="w-full pl-3 pr-11 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? t.login.hidePassword : t.login.showPassword}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {mode === 'reset' && (
                  <div className="space-y-2.5 sm:space-y-3">
                    <div>
                      <label htmlFor="reset-code" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1 sm:mb-1.5">
                        {t.login.resetCodeLabel}
                      </label>
                      <input
                        id="reset-code"
                        type="text"
                        required
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                        placeholder={t.login.resetCodePlaceholder}
                        className="w-full px-3 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm font-mono tracking-wider bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {t.login.resetAdminHint}
                    </p>
                  </div>
                )}

                {(mode === 'register' || mode === 'reset') && (
                  <div>
                    <label htmlFor="reg-confirm" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1 sm:mb-1.5">
                      {t.login.confirmPassword}
                    </label>
                    <input
                      id="reg-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t.login.reenterPassword}
                      className="w-full px-3 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 text-base sm:text-sm bg-zinc-50 dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-[#27272a] rounded-lg placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-[#22c55e]"
                    />
                  </div>
                )}

                {mode === 'login' && (
                  <label className="flex items-center gap-2.5 min-h-[30px] sm:min-h-[36px] text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-4 h-4 rounded border-zinc-300 dark:border-[#27272a] bg-zinc-50 dark:bg-[#09090b] accent-[#22c55e]"
                    />
                    <span>{t.login.rememberSession}</span>
                  </label>
                )}

                <Button type="submit" disabled={submitting} className="w-full min-h-[40px] sm:min-h-[44px] py-2 sm:py-2.5">
                  {submitting
                    ? mode === 'login'
                      ? t.login.signingIn
                      : mode === 'register'
                      ? t.login.creatingWorkspace
                      : t.login.resettingPassword
                    : mode === 'login'
                    ? t.login.signInWithEmail
                    : mode === 'register'
                    ? t.login.createPrivateAccount
                    : t.login.resetSubmit}
                </Button>

                {mode === 'reset' && (
                  <button
                    type="button"
                    onClick={() => switchAuthTab('login')}
                    className="w-full text-center text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 py-1 cursor-pointer"
                  >
                    {t.login.backToSignIn}
                  </button>
                )}
              </form>
            </div>
          )}
        </div>
      </div>

      {/* 3. Architectural Highlights & Footer (Mobile: Compact bottom | Desktop: Left Bottom) */}
      <div className="relative z-10 lg:col-start-1 lg:row-start-2 px-4 pt-2 pb-4 sm:px-10 sm:pb-8 lg:px-14 lg:pt-0 lg:pb-10">
        <div className="lg:border-t lg:border-emerald-200/80 dark:lg:border-[#22c55e]/15 pt-2 lg:pt-5 grid grid-cols-2 gap-3 sm:gap-5 max-w-xl">
          <div>
            <p className="text-xs font-medium text-emerald-700 dark:text-[#86efac]">{t.login.highlight1Title}</p>
            <p className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 sm:mt-1 leading-snug sm:leading-relaxed">
              {t.login.highlight1Desc}
            </p>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-[#86efac]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80] shrink-0" />
              <span>{t.login.highlight3Title}</span>
            </div>
            <p className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 sm:mt-1 leading-snug sm:leading-relaxed">
              {t.login.highlight3Desc}
            </p>
          </div>
        </div>
        <div className="mt-3 sm:mt-4 w-full max-w-[280px]">
          <PWAInstallButton />
        </div>
        <footer className="mt-3 sm:mt-5 max-w-xl">
          <p className="text-[10px] font-mono text-zinc-500 tracking-wide">
            Developed by Shihab
          </p>
        </footer>
      </div>
    </div>
  );
};
