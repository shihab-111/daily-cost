import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Share, Smartphone, Wifi, WifiOff, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { language } = useLanguage();
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isInIframe,
    isInAppBrowser,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const label = language === 'bn' ? 'অফলাইন অ্যাপ ইনস্টল' : 'Install Offline App';
  const btnStyle =
    'w-full flex items-center justify-center gap-2 px-3 min-h-[40px] lg:min-h-0 py-2 text-xs font-semibold bg-emerald-50 dark:bg-[#22c55e]/15 text-emerald-700 dark:text-[#4ade80] hover:bg-emerald-100 dark:hover:bg-[#22c55e]/25 border border-emerald-200 dark:border-[#22c55e]/30 rounded-lg transition-colors cursor-pointer whitespace-nowrap';

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) {
        // Fallback guide only if browser dismissed or blocked native prompt
        return;
      }
      return;
    }
    setCopiedUrl(false);
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      setCopiedUrl(false);
    }
  };

  return (
    <>
      <button type="button" onClick={handleClick} className={`${btnStyle} ${className}`}>
        {isIOS && !isInstallable ? (
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Download className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/60 dark:bg-black/75 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="w-full max-w-sm bg-white dark:bg-[#121214] border border-zinc-200 dark:border-[#27272a] rounded-xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {isIOS
                    ? language === 'bn'
                      ? 'iPhone / iPad-এ ইনস্টল করুন'
                      : 'Install on iPhone / iPad'
                    : language === 'bn'
                    ? 'মোবাইল অ্যাপ ইনস্টল করুন'
                    : 'Install EkTally Mobile App'}
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                  {language === 'bn'
                    ? 'ইন্টারনেট ছাড়াও দ্রুত ব্যবহার করতে আপনার ফোনের হোম স্ক্রিনে যোগ করুন।'
                    : 'Add EkTally to your home screen for quick app-like & offline access.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(isInIframe || isInAppBrowser) && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                <p>
                  {language === 'bn'
                    ? 'আপনি ইন-অ্যাপ বা প্রিভিউ ব্রাউজারে আছেন। মোবাইল ব্রাউজার সরাসরি Chrome বা Safari ছাড়া অ্যাপ ইনস্টল করতে দেয় না।'
                    : 'You are viewing inside an embedded preview or in-app browser. Mobile browsers only allow installing apps when opened directly in Chrome (Android) or Safari (iPhone).'}
                </p>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white dark:bg-[#09090b] border border-amber-300 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 font-medium cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80]" />
                      <span>{language === 'bn' ? 'লিংক কপি হয়েছে' : 'App Link Copied'}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>
                        {language === 'bn' ? 'Chrome/Safari-তে খুলতে লিংক কপি করুন' : 'Copy Link for Chrome / Safari'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {isIOS ? (
              <ol className="text-xs text-zinc-700 dark:text-zinc-300 space-y-2 leading-relaxed">
                <li className="flex items-center gap-2">
                  <Share className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4ade80] shrink-0" />
                  <span>
                    {language === 'bn'
                      ? '১. Safari ব্রাউজারে খুলুন এবং নিচের Share আইকনে ট্যাপ করুন।'
                      : '1. Open in Safari and tap the Share icon in the toolbar.'}
                  </span>
                </li>
                <li>
                  {language === 'bn'
                    ? '২. নিচে স্ক্রল করে "Add to Home Screen" চাপুন।'
                    : '2. Scroll down and tap "Add to Home Screen".'}
                </li>
              </ol>
            ) : (
              <ol className="text-xs text-zinc-700 dark:text-zinc-300 space-y-2 leading-relaxed">
                <li>
                  {language === 'bn'
                    ? '১. সরাসরি Android Chrome বা Samsung Internet ব্রাউজারে আপনার সাইটটি (https://ektali.jayborbd.com) খুলুন।'
                    : '1. Open your HTTPS site directly in Android Chrome or Samsung Internet (not inside Messenger/WhatsApp/preview frame).'}
                </li>
                <li>
                  {language === 'bn'
                    ? '২. ব্রাউজারের উপরের মেনু (⋮) খুলে "Install app" বা "Add to Home screen" চাপুন।'
                    : '2. Open the browser menu (⋮) and tap "Install app" or "Add to Home screen".'}
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[40px] py-2 text-xs font-semibold bg-[#22c55e] text-zinc-950 rounded-lg hover:bg-emerald-500 dark:hover:bg-[#4ade80] transition-colors cursor-pointer"
            >
              {language === 'bn' ? 'বুঝেছি' : 'Got It'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const { language } = useLanguage();
  const isOnline = useOnlineStatus();
  const wasOfflineRef = useRef(false);
  const [justReconnected, setJustReconnected] = useState(false);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      setJustReconnected(false);
      return;
    }

    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setJustReconnected(true);
      const timer = window.setTimeout(() => setJustReconnected(false), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [isOnline]);

  if (isOnline && !justReconnected) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-4 left-4 right-4 sm:right-auto z-50 no-print flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-xs font-medium shadow-xl ${
        !isOnline
          ? 'bg-amber-50 dark:bg-[#18181b] border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300'
          : 'bg-emerald-50 dark:bg-[#18181b] border-emerald-300 dark:border-[#22c55e]/40 text-emerald-700 dark:text-[#4ade80]'
      }`}
    >
      {!isOnline ? (
        <>
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            {language === 'bn'
              ? 'অফলাইন মোড — ক্যাশ করা ডেটা চলছে, ইন্টারনেট ফিরলে অটো-সিঙ্ক হবে।'
              : 'Offline Mode — Using cached data; changes sync automatically when online.'}
          </span>
        </>
      ) : (
        <>
          <Wifi className="w-4 h-4 shrink-0" />
          <span>
            {language === 'bn'
              ? 'আবার অনলাইন — আপনার পরিবর্তন সিঙ্ক হচ্ছে।'
              : 'Back online — syncing pending changes.'}
          </span>
        </>
      )}
    </div>
  );
};
