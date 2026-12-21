import { toast } from 'sonner';
import { registerSW } from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

let swRegistration: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let lastCheckAt = 0;

const isPreviewIframe = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

const clearLegacyServiceWorkers = () => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistrations().then(registrations => {
    for (const registration of registrations) {
      registration.unregister().catch(error => console.warn('Could not unregister a service worker:', error));
    }
  }).catch(error => console.warn('Could not list service workers:', error));
  if ('caches' in window) {
    caches.keys().then(names => {
      for (const name of names) {
        caches.delete(name).catch(error => console.warn('Could not delete cache', name, error));
      }
    }).catch(error => console.warn('Could not list caches:', error));
  }
};

const showUpdateToast = () => {
  toast('A new version of Crystal is ready', {
    id: 'pwa-update',
    duration: Infinity,
    action: {
      label: 'Reload',
      onClick: () => {
        void updateSWFn?.(true);
      },
    },
  });
};

/** Checks the server for a newer Service Worker and returns whether a waiting update was found. */
export const checkForAppUpdate = async (): Promise<'updated' | 'current' | 'unavailable'> => {
  if (!swRegistration) return 'unavailable';
  try {
    lastCheckAt = Date.now();
    await swRegistration.update();
    if (swRegistration.waiting) {
      showUpdateToast();
      return 'updated';
    }
    return 'current';
  } catch {
    return 'unavailable';
  }
};

/**
 * Registers the privacy-safe app-shell Service Worker in production top-level windows.
 * Keeps dev servers and embedded cloud previews clean by unregistering any stale worker.
 */
export const initPwaServiceWorker = (): void => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  if (import.meta.env.DEV || isPreviewIframe()) {
    clearLegacyServiceWorkers();
    return;
  }

  updateSWFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      showUpdateToast();
    },
    onRegisteredSW(_swUrl, registration) {
      swRegistration = registration ?? null;
      lastCheckAt = Date.now();
      if (!registration) return;

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - lastCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
        lastCheckAt = Date.now();
        void registration.update().catch(() => {});
      });
    },
    onRegisterError(error) {
      console.warn('Service worker registration failed:', error);
    },
  });
};
