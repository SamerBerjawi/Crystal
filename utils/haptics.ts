export type HapticImpact = 'light' | 'medium' | 'heavy';
export type HapticNotification = 'success' | 'warning' | 'error';

interface CapacitorHapticsPlugin {
  impact?: (opts: { style: string }) => void | Promise<void>;
  selectionChanged?: () => void | Promise<void>;
  notification?: (opts: { type: string }) => void | Promise<void>;
}

interface CapacitorWindow {
  Capacitor?: {
    Plugins?: {
      Haptics?: CapacitorHapticsPlugin;
    };
  };
}

function getCapacitorHaptics(): CapacitorHapticsPlugin | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as CapacitorWindow).Capacitor?.Plugins?.Haptics ?? null;
}

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function vibrate(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (!isCoarsePointer()) return;
  navigator.vibrate(pattern);
}

/**
 * Capacitor-ready haptics adapter.
 * Bridges to `@capacitor/haptics` when wrapped natively; falls back to
 * `navigator.vibrate` on coarse-pointer browsers and no-ops safely elsewhere.
 */
export const haptics = {
  impact(style: HapticImpact = 'light'): void {
    try {
      const cap = getCapacitorHaptics();
      if (cap?.impact) {
        void cap.impact({ style: style.toUpperCase() });
        return;
      }
      vibrate(style === 'heavy' ? 18 : style === 'medium' ? 12 : 6);
    } catch {
      // Ignore unsupported environments
    }
  },

  selection(): void {
    try {
      const cap = getCapacitorHaptics();
      if (cap?.selectionChanged) {
        void cap.selectionChanged();
        return;
      }
      vibrate(4);
    } catch {
      // Ignore unsupported environments
    }
  },

  notification(type: HapticNotification): void {
    try {
      const cap = getCapacitorHaptics();
      if (cap?.notification) {
        void cap.notification({ type: type.toUpperCase() });
        return;
      }
      vibrate(type === 'error' ? [12, 40, 12] : type === 'warning' ? [10, 30, 10] : 10);
    } catch {
      // Ignore unsupported environments
    }
  },
};
