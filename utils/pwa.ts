export type PwaPlatform = 'ios' | 'ipados' | 'macos-safari' | 'other';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

/** True when Crystal is running as an installed Home Screen or macOS Dock web app. */
export const isStandalonePwa = (): boolean => {
  if (typeof window === 'undefined') return false;
  const displayStandalone =
    typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  const navigatorStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayStandalone || navigatorStandalone;
};

/** Identifies Apple platforms so install instructions match Safari’s actual UI. */
export const detectPwaPlatform = (
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
): PwaPlatform => {
  const ua = userAgent || '';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return 'ipados';
  if (/iPhone|iPod/i.test(ua)) return 'ios';
  const isMac = /Macintosh/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
  if (isMac && isSafari) return 'macos-safari';
  return 'other';
};

type BadgeNavigator = {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/** Mirrors the unread/action count onto the iOS/iPadOS Home Screen or macOS Dock icon when supported. */
export const updateAppBadge = (
  count: number,
  nav: BadgeNavigator | undefined = typeof navigator !== 'undefined' ? (navigator as BadgeNavigator) : undefined,
): void => {
  if (!nav) return;
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  try {
    if (safeCount > 0 && typeof nav.setAppBadge === 'function') {
      void Promise.resolve(nav.setAppBadge(safeCount)).catch(() => {});
    } else if (safeCount === 0 && typeof nav.clearAppBadge === 'function') {
      void Promise.resolve(nav.clearAppBadge()).catch(() => {});
    }
  } catch {
    // Unsupported or permission denied; fail silently.
  }
};

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
let installCaptureInitialized = false;

const notifyInstallListeners = () => {
  installListeners.forEach(listener => listener());
};

/** Captures Chromium's `beforeinstallprompt` so Preferences can offer an Install button. */
export const initInstallPromptCapture = (): void => {
  if (installCaptureInitialized || typeof window === 'undefined') return;
  installCaptureInitialized = true;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyInstallListeners();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyInstallListeners();
  });
};

export const getInstallPrompt = (): BeforeInstallPromptEvent | null => deferredInstallPrompt;

export const subscribeInstallPrompt = (listener: () => void): (() => void) => {
  installListeners.add(listener);
  return () => { installListeners.delete(listener); };
};

export const triggerInstallPrompt = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
  if (!deferredInstallPrompt) return 'unavailable';
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  notifyInstallListeners();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
};
