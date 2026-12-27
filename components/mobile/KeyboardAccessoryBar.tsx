import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useSheetOverlayPortal } from '../ui/Overlays';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';

/** Dismisses a numeric input without letting React Aria's FocusScope bounce focus back into it. */
export function dismissNumericInput(input: HTMLInputElement | null): void {
  if (!input) return;
  const dialog = input.closest<HTMLElement>('[role="dialog"]');
  if (dialog) {
    if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
    dialog.focus({ preventScroll: true });
    return;
  }
  input.blur();
}

export interface KeyboardAccessoryBarProps {
  isOpen: boolean;
  label?: string;
  canClear?: boolean;
  onClear?: () => void;
  onDone: () => void;
}

/**
 * Floating numeric keyboard accessory bar for phones (<768px).
 * Gives decimal inputs a clear thumb-reachable Clear + Done toolbar above the soft keypad.
 */
export const KeyboardAccessoryBar: React.FC<KeyboardAccessoryBarProps> = ({
  isOpen,
  label,
  canClear = false,
  onClear,
  onDone,
}) => {
  const isPhone = useIsMobile();
  const sheetPortalHost = useSheetOverlayPortal();
  const [bottomOffset, setBottomOffset] = useState(0);

  useEffect(() => {
    if (!isOpen || !isPhone || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      const offset = Math.max(0, Math.round(window.innerHeight - (vv.offsetTop + vv.height)));
      setBottomOffset(offset);
    };

    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [isOpen, isPhone]);

  if (!isOpen || !isPhone || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="toolbar"
      aria-label="Number keyboard actions"
      onMouseDown={e => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={e => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={e => e.stopPropagation()}
      style={{
        bottom: bottomOffset > 0 ? `${bottomOffset}px` : 'env(safe-area-inset-bottom, 0px)',
      }}
      className="mobile-nav-glass pointer-events-auto fixed left-0 right-0 z-[calc(var(--z-popover)+10)] flex items-center justify-between gap-3 border-t border-line px-4 py-1.5"
    >
      <button
        type="button"
        disabled={!canClear}
        onPointerDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={e => {
          e.stopPropagation();
          if (!canClear) return;
          haptics.selection();
          onClear?.();
        }}
        className={cn(
          'min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold transition-colors',
          canClear
            ? 'cursor-pointer text-ink active:bg-inset'
            : 'cursor-default text-muted/45'
        )}
      >
        Clear
      </button>

      {label ? (
        <span className="type-caption min-w-0 truncate text-muted">{label}</span>
      ) : (
        <span className="flex-1" />
      )}

      <button
        type="button"
        onPointerDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onMouseDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={e => {
          e.stopPropagation();
          haptics.selection();
          onDone();
        }}
        className="touch-feedback min-h-11 shrink-0 cursor-pointer rounded-full bg-pill px-5 text-sm font-semibold text-on-pill transition-transform active:scale-95"
      >
        Done
      </button>
    </div>,
    sheetPortalHost ?? document.body
  );
};

export default KeyboardAccessoryBar;
