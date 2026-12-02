import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __ektallyDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

let sharedPrompt: BeforeInstallPromptEvent | null =
  typeof window !== 'undefined' ? window.__ektallyDeferredPrompt ?? null : null;
let sharedInstalled =
  typeof window !== 'undefined'
    ? window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    : false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

function ensureListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  if (window.__ektallyDeferredPrompt && !sharedPrompt) {
    sharedPrompt = window.__ektallyDeferredPrompt;
  }

  const standaloneQuery = window.matchMedia('(display-mode: standalone)');
  const syncStandalone = () => {
    const standalone =
      standaloneQuery.matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) {
      sharedInstalled = true;
      sharedPrompt = null;
      window.__ektallyDeferredPrompt = null;
      notifySubscribers();
    }
  };
  syncStandalone();
  standaloneQuery.addEventListener?.('change', syncStandalone);

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedPrompt = e as BeforeInstallPromptEvent;
    window.__ektallyDeferredPrompt = sharedPrompt;
    notifySubscribers();
  });

  window.addEventListener('ektally:pwa-prompt-ready', () => {
    if (window.__ektallyDeferredPrompt) {
      sharedPrompt = window.__ektallyDeferredPrompt;
      notifySubscribers();
    }
  });

  window.addEventListener('appinstalled', () => {
    sharedInstalled = true;
    sharedPrompt = null;
    window.__ektallyDeferredPrompt = null;
    notifySubscribers();
  });

  window.addEventListener('ektally:pwa-installed', () => {
    sharedInstalled = true;
    sharedPrompt = null;
    window.__ektallyDeferredPrompt = null;
    notifySubscribers();
  });
}

if (typeof window !== 'undefined') {
  ensureListeners();
}

export function usePWAInstall() {
  const [, setTick] = useState(0);

  useEffect(() => {
    ensureListeners();
    const onChange = () => setTick((n) => n + 1);
    subscribers.add(onChange);
    return () => {
      subscribers.delete(onChange);
    };
  }, []);

  const userAgent =
    typeof window !== 'undefined' ? window.navigator.userAgent.toLowerCase() : '';
  const isIOS = /iphone|ipad|ipod/.test(userAgent);
  const isAndroid = /android/.test(userAgent);
  const isInIframe =
    typeof window !== 'undefined'
      ? (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })()
      : false;
  const isInAppBrowser = /fban|fbav|instagram|line\/|wv\)|micromessenger|messenger/.test(
    userAgent
  );

  const install = async () => {
    const activePrompt = sharedPrompt || window.__ektallyDeferredPrompt || null;
    if (!activePrompt) return false;
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      sharedPrompt = null;
      window.__ektallyDeferredPrompt = null;
      if (outcome === 'accepted') {
        sharedInstalled = true;
      }
      notifySubscribers();
      return outcome === 'accepted';
    } catch {
      sharedPrompt = null;
      window.__ektallyDeferredPrompt = null;
      notifySubscribers();
      return false;
    }
  };

  return {
    isInstallable: Boolean(sharedPrompt || (typeof window !== 'undefined' && window.__ektallyDeferredPrompt)),
    isInstalled: sharedInstalled,
    isIOS,
    isAndroid,
    isInIframe,
    isInAppBrowser,
    install,
  };
}
