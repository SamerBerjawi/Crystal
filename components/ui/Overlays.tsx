import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button as AriaButton,
  Dialog as AriaDialog,
  DialogTrigger,
  Heading,
  Modal,
  ModalOverlay,
  Popover as AriaPopover,
  Pressable,
} from 'react-aria-components';

type PopoverPlacement = React.ComponentProps<typeof AriaPopover>['placement'];
import { motion, useDragControls, useReducedMotion, type PanInfo } from 'motion/react';
import Icon from './Icon';
import { Button, IconButton } from './Actions';
import { TextInput } from './Fields';
import { useIsMobile } from '../../hooks/useIsMobile';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';

export type SheetHeight = 'content' | 'half' | 'full';

let openFullSheetCount = 0;

export interface SheetPushEntry {
  title: string;
  content: React.ReactNode;
  footer?: React.ReactNode;
  onPop?: () => void;
}

export interface SheetNavApi {
  isInsideSheet: true;
  push: (entry: SheetPushEntry) => void;
  update: (entry: SheetPushEntry) => void;
  pop: () => void;
}

export const SheetNavContext = createContext<SheetNavApi | null>(null);
export const useSheetNav = () => useContext(SheetNavContext);

/** Portal host mounted inside BottomSheet's ModalOverlay so floating mobile toolbars stay above the sheet and inside modal focus/ARIA containment. */
export const SheetOverlayPortalContext = createContext<HTMLElement | null>(null);
export const useSheetOverlayPortal = () => useContext(SheetOverlayPortalContext);

const SHEET_HEIGHTS: Record<SheetHeight, string> = {
  content: 'max-h-[92dvh]',
  half: 'h-[56dvh] max-h-[92dvh]',
  full: 'h-[calc(100dvh-env(safe-area-inset-top,0px)-16px)]',
};

const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 500;
const GROW_DISTANCE = 72;

export interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: React.ReactNode;
  height?: SheetHeight;
  footer?: React.ReactNode;
  leadingAction?: React.ReactNode;
  trailingAction?: React.ReactNode;
  hideHeader?: boolean;
  contentPadding?: boolean;
  children: React.ReactNode;
  className?: string;
}

/** Peek, half or full height. Drag to resize or close, or use Close, or tap the scrim. Supports in-sheet push navigation so pickers never nest sheets. */
export const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  description,
  height = 'content',
  footer,
  leadingAction,
  trailingAction,
  hideHeader,
  contentPadding,
  children,
  className,
}) => {
  const prefersReduced = useReducedMotion();
  const [current, setCurrent] = useState(height);
  const [pushed, setPushed] = useState<SheetPushEntry | null>(null);
  const [bodyDragY, setBodyDragY] = useState(0);
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);
  const onPopRef = useRef<(() => void) | undefined>(undefined);
  const pushedBackBtnRef = useRef<HTMLButtonElement>(null);
  const pushedReturnFocusRef = useRef<HTMLElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const bodyPullRef = useRef<{ y: number; x: number; t: number; canPull: boolean; pulling: boolean } | null>(null);
  const controls = useDragControls();

  const isFullSheet = isOpen && (current === 'full' || Boolean(pushed));

  useEffect(() => {
    if (!isFullSheet || typeof document === 'undefined') return;
    openFullSheetCount += 1;
    document.documentElement.setAttribute('data-sheet-open', 'true');
    return () => {
      openFullSheetCount = Math.max(0, openFullSheetCount - 1);
      if (openFullSheetCount === 0) {
        document.documentElement.removeAttribute('data-sheet-open');
      }
    };
  }, [isFullSheet]);

  useEffect(() => {
    if (isOpen) {
      setCurrent(height);
    } else {
      setPushed(null);
      setBodyDragY(0);
      bodyPullRef.current = null;
      onPopRef.current = undefined;
      pushedReturnFocusRef.current = null;
    }
  }, [isOpen, height]);

  useEffect(() => {
    if (!pushed) return;
    const rafId = requestAnimationFrame(() => {
      pushedBackBtnRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(rafId);
  }, [pushed]);

  const pop = useCallback(() => {
    const callback = onPopRef.current;
    onPopRef.current = undefined;
    setPushed(null);
    callback?.();
    requestAnimationFrame(() => {
      const el = pushedReturnFocusRef.current;
      pushedReturnFocusRef.current = null;
      if (el && el.isConnected) el.focus({ preventScroll: true });
    });
  }, []);

  const push = useCallback((entry: SheetPushEntry) => {
    pushedReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onPopRef.current = entry.onPop;
    setPushed(entry);
  }, []);

  const update = useCallback((entry: SheetPushEntry) => {
    onPopRef.current = entry.onPop;
    setPushed(entry);
  }, []);

  const sheetNav = useMemo<SheetNavApi>(() => ({
    isInsideSheet: true,
    push,
    update,
    pop,
  }), [push, update, pop]);

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > CLOSE_DISTANCE || info.velocity.y > CLOSE_VELOCITY) {
      haptics.impact('light');
      if (pushed) pop();
      else onClose();
    } else if (info.offset.y < -GROW_DISTANCE) {
      haptics.impact('light');
      setCurrent('full');
    }
  };

  const handleBodyTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('input, textarea, select, [role="slider"], [contenteditable="true"]')) return;
    if ((bodyScrollRef.current?.scrollTop ?? 0) > 0) return;
    bodyPullRef.current = {
      y: e.touches[0].clientY,
      x: e.touches[0].clientX,
      t: performance.now(),
      canPull: true,
      pulling: false,
    };
  };

  const handleBodyTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const s = bodyPullRef.current;
    if (!s || !s.canPull) return;
    if (e.touches.length !== 1 || (bodyScrollRef.current?.scrollTop ?? 0) > 0) {
      s.canPull = false;
      setBodyDragY(0);
      return;
    }
    const dy = e.touches[0].clientY - s.y;
    const dx = e.touches[0].clientX - s.x;
    if (dy <= 0 || (!s.pulling && Math.abs(dx) > dy)) {
      s.canPull = false;
      setBodyDragY(0);
      return;
    }
    if (dy > 8) {
      s.pulling = true;
      setBodyDragY(Math.min(dy * 0.72, 260));
    }
  };

  const handleBodyTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const s = bodyPullRef.current;
    bodyPullRef.current = null;
    if (!s || !s.pulling) {
      setBodyDragY(0);
      return;
    }
    const endY = e.changedTouches[0]?.clientY ?? s.y;
    const dy = endY - s.y;
    const dt = Math.max(1, performance.now() - s.t);
    const velocity = dy / dt;
    setBodyDragY(0);
    if (dy * 0.72 >= CLOSE_DISTANCE || (dy > 48 && velocity > 0.55)) {
      haptics.impact('light');
      if (pushed) pop();
      else onClose();
    }
  };

  const canToggleDetent = height === 'half';
  const toggleDetent = () => {
    haptics.impact('light');
    setCurrent(prev => (prev === 'full' ? 'half' : 'full'));
  };

  const activeFooter = pushed ? pushed.footer : footer;

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={open => { if (!open) onClose(); }}
      isDismissable
      className="crystal-scrim fixed inset-0 z-[var(--z-overlay)] flex items-end overflow-hidden"
    >
      <SheetOverlayPortalContext.Provider value={portalHost}>
      <Modal className="crystal-sheet w-full outline-none">
        <motion.div
          data-no-swipe="true"
          drag="y"
          dragListener={false}
          dragControls={controls}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.08, bottom: 0.7 }}
          dragSnapToOrigin
          dragTransition={{ bounceStiffness: 480, bounceDamping: 38 }}
          onDragEnd={handleDragEnd}
          className={cn(
            'flex flex-col rounded-t-[var(--radius-2xl)] bg-solid shadow-lg transition-[height] duration-[var(--duration-base)] ease-[var(--ease-standard)] motion-reduce:transition-none',
            SHEET_HEIGHTS[pushed ? 'full' : current],
            className
          )}
        >
          <AriaDialog
            aria-label={hideHeader ? title : undefined}
            render={domProps => <section {...domProps} aria-modal="true" />}
            className={cn(
              'flex min-h-0 flex-1 flex-col outline-none',
              bodyDragY === 0 && 'transition-transform duration-200 ease-[var(--ease-standard)] motion-reduce:transition-none'
            )}
            style={bodyDragY > 0 ? { transform: `translate3d(0, ${bodyDragY}px, 0)` } : undefined}
          >
            <div
              onPointerDown={e => controls.start(e)}
              className="flex shrink-0 touch-none cursor-grab justify-center pb-1 pt-2.5"
            >
              {canToggleDetent ? (
                <button
                  type="button"
                  onClick={toggleDetent}
                  aria-label={current === 'full' ? 'Shrink sheet' : 'Expand sheet'}
                  className="flex h-4 w-14 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <span className="h-[5px] w-9 rounded-full bg-line-strong" />
                </button>
              ) : (
                <span aria-hidden="true" className="h-[5px] w-9 rounded-full bg-line-strong" />
              )}
            </div>
            {pushed ? (
              <header
                onPointerDown={e => controls.start(e)}
                className="relative flex min-h-11 shrink-0 touch-none items-center justify-between gap-2 px-4 pb-2"
              >
                <button
                  ref={pushedBackBtnRef}
                  type="button"
                  onClick={pop}
                  onPointerDown={e => e.stopPropagation()}
                  className="touch-feedback -ml-1.5 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-0.5 rounded-full px-2 text-[0.9375rem] font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <Icon name="chevron_left" size={20} className="shrink-0" />
                  <span>Back</span>
                </button>
                <Heading slot="title" className="pointer-events-none absolute inset-x-0 truncate px-[88px] text-center text-[1.0625rem] font-bold tracking-[-0.015em] text-ink">
                  {pushed.title}
                </Heading>
                <IconButton icon="cancel-01" label="Close" className="max-md:size-11" onPress={onClose} onPointerDown={e => e.stopPropagation()} />
              </header>
            ) : !hideHeader && (
              <header
                onPointerDown={e => controls.start(e)}
                className={cn(
                  'relative flex shrink-0 touch-none items-center justify-between gap-3 px-5 pb-2',
                  (leadingAction || trailingAction) && 'min-h-11 px-4'
                )}
              >
                {leadingAction ? (
                  <div className="relative z-10 flex shrink-0 items-center" onPointerDown={e => e.stopPropagation()}>
                    {leadingAction}
                  </div>
                ) : null}
                <div className={cn('min-w-0', (leadingAction || trailingAction) ? 'pointer-events-none absolute inset-x-0 px-[88px] text-center' : 'flex-1')}>
                  {title && (
                    <Heading
                      slot="title"
                      className={cn(
                        'truncate text-ink',
                        (leadingAction || trailingAction) ? 'text-[1.0625rem] font-bold tracking-[-0.015em]' : 'type-section-title'
                      )}
                    >
                      {title}
                    </Heading>
                  )}
                  {description && !leadingAction && !trailingAction && <p className="type-caption text-muted">{description}</p>}
                </div>
                {trailingAction ? (
                  <div className="relative z-10 flex shrink-0 items-center" onPointerDown={e => e.stopPropagation()}>
                    {trailingAction}
                  </div>
                ) : (
                  <IconButton icon="cancel-01" label="Close" className="max-md:size-11" onPress={onClose} onPointerDown={e => e.stopPropagation()} />
                )}
              </header>
            )}
            <SheetNavContext.Provider value={sheetNav}>
              <div
                ref={bodyScrollRef}
                onTouchStart={handleBodyTouchStart}
                onTouchMove={handleBodyTouchMove}
                onTouchEnd={handleBodyTouchEnd}
                onTouchCancel={() => { bodyPullRef.current = null; setBodyDragY(0); }}
                className={cn('scroll-touch min-h-0 flex-1 overflow-y-auto overflow-x-hidden', contentPadding !== false && 'px-5 pb-[calc(20px+env(safe-area-inset-bottom,0px))]')}
              >
                <div className={cn(pushed && 'hidden')}>{children}</div>
                {pushed && (
                  <motion.div
                    key={pushed.title}
                    initial={prefersReduced ? false : { x: 24, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    transition={{ duration: prefersReduced ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {pushed.content}
                  </motion.div>
                )}
              </div>
            </SheetNavContext.Provider>
            {activeFooter && (
              <footer className="shrink-0 border-t border-line px-5 pb-[calc(12px+env(safe-area-inset-bottom,0px))] pt-3">{activeFooter}</footer>
            )}
          </AriaDialog>
        </motion.div>
        <div
          ref={setPortalHost}
          className="pointer-events-none fixed inset-0 z-[calc(var(--z-popover)+10)]"
        />
      </Modal>
      </SheetOverlayPortalContext.Provider>
    </ModalOverlay>
  );
};

export interface ActionSheetAction {
  id: string;
  label: string;
  isDestructive?: boolean;
  isDisabled?: boolean;
  onPress: () => void;
}

/** Native iOS-style bottom grouped Action Sheet with a detached Cancel pill. */
export const ActionSheet: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message?: React.ReactNode;
  actions: ActionSheetAction[];
  cancelLabel?: string;
}> = ({ isOpen, onClose, title, message, actions, cancelLabel = 'Cancel' }) => (
  <ModalOverlay
    isOpen={isOpen}
    onOpenChange={open => { if (!open) onClose(); }}
    isDismissable
    className="crystal-scrim fixed inset-0 z-[calc(var(--z-overlay)+10)] flex items-end"
  >
    <Modal className="crystal-sheet w-full px-3 pb-[calc(10px+env(safe-area-inset-bottom,0px))] outline-none">
      <AriaDialog
        aria-label={title || 'Actions'}
        render={domProps => <section {...domProps} aria-modal="true" />}
        className="mx-auto flex w-full max-w-[440px] flex-col gap-2 outline-none"
        data-no-swipe="true"
      >
        <div className="overflow-hidden rounded-[20px] bg-solid shadow-lg">
          {(title || message) && (
            <div className="border-b border-line px-4 py-3.5 text-center">
              {title && <Heading slot="title" className="text-[0.875rem] font-bold text-ink">{title}</Heading>}
              {message && <div className="type-caption mt-1 text-muted">{message}</div>}
            </div>
          )}
          <div className="divide-y divide-line">
            {actions.map(action => (
              <button
                key={action.id}
                type="button"
                disabled={action.isDisabled}
                onClick={() => {
                  if (action.isDestructive) haptics.notification('warning');
                  else haptics.selection();
                  onClose();
                  action.onPress();
                }}
                className={cn(
                  'touch-feedback flex min-h-[54px] w-full cursor-pointer items-center justify-center px-4 text-[1.0625rem] transition-colors active:bg-inset disabled:cursor-not-allowed disabled:opacity-45',
                  action.isDestructive ? 'font-bold text-money-out' : 'font-semibold text-primary'
                )}
              >
                {action.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="touch-feedback flex min-h-[54px] w-full cursor-pointer items-center justify-center rounded-[20px] bg-solid text-[1.0625rem] font-bold text-ink shadow-lg transition-colors active:bg-inset"
        >
          {cancelLabel}
        </button>
      </AriaDialog>
    </Modal>
  </ModalOverlay>
);

export type OverlayKind = 'dialog' | 'side' | 'full';

export interface ResponsiveOverlayProps {
  /** D-024: a short task is a dialog, a record is a side panel, long or multi-step work is a full panel. */
  kind: OverlayKind;
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  /** Pass a function to get a close that asks first when there are unsaved changes. */
  footer?: React.ReactNode | ((close: () => void) => React.ReactNode);
  /** Panel or dialog width (e.g. 480, 640, 720). */
  width?: number;
  /** With unsaved changes, closing asks first (D-068). */
  isDirty?: boolean;
  /** Override mobile BottomSheet height (defaults to 'content' for dialog, 'full' for side/full). */
  mobileHeight?: SheetHeight;
  leadingAction?: React.ReactNode | ((close: () => void) => React.ReactNode);
  trailingAction?: React.ReactNode | ((close: () => void) => React.ReactNode);
  hideHeader?: boolean;
  contentPadding?: boolean;
  children: React.ReactNode;
}

const OVERLAY_SHAPE: Record<OverlayKind, string> = {
  dialog: 'crystal-dialog m-4 max-h-[calc(100dvh-32px)] w-full max-w-[480px] rounded-[var(--radius-xl)]',
  side: 'crystal-side ml-auto h-dvh w-full rounded-l-[var(--radius-xl)]',
  full: 'crystal-dialog h-dvh w-full',
};

/** Writes each form once: a dialog or panel on larger screens, a bottom sheet on phones. */
export const ResponsiveOverlay: React.FC<ResponsiveOverlayProps> = ({ kind, isOpen, onClose, title, description, footer, width = 480, isDirty, mobileHeight, leadingAction, trailingAction, hideHeader, contentPadding, children }) => {
  const isPhone = useIsMobile();
  const [isAsking, setAsking] = useState(false);

  const requestClose = useCallback(() => {
    if (isDirty) setAsking(true);
    else onClose();
  }, [isDirty, onClose]);
  const footerContent = typeof footer === 'function' ? footer(requestClose) : footer;
  const leadingContent = typeof leadingAction === 'function' ? leadingAction(requestClose) : leadingAction;
  const trailingContent = typeof trailingAction === 'function' ? trailingAction(requestClose) : trailingAction;

  const guard = (
    <ConfirmDialog
      isOpen={isAsking}
      onClose={() => setAsking(false)}
      onConfirm={onClose}
      title="Discard your changes?"
      message="You haven't saved them."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      isDestructive
    />
  );

  if (isPhone) {
    return (
      <>
        <BottomSheet
          isOpen={isOpen}
          onClose={requestClose}
          title={title}
          description={description}
          footer={footerContent}
          leadingAction={leadingContent}
          trailingAction={trailingContent}
          hideHeader={hideHeader}
          contentPadding={contentPadding}
          height={mobileHeight ?? (kind === 'dialog' ? 'content' : 'full')}
        >
          {children}
        </BottomSheet>
        {isDirty && guard}
      </>
    );
  }

  return (
    <>
      <ModalOverlay
        isOpen={isOpen}
        onOpenChange={open => { if (!open) requestClose(); }}
        isDismissable
        className={cn('crystal-scrim fixed inset-0 z-[var(--z-overlay)] flex outline-none', kind === 'dialog' && 'items-center justify-center')}
      >
        <Modal
          className={cn('flex flex-col bg-solid shadow-lg outline-none', OVERLAY_SHAPE[kind])}
          style={kind === 'side' || kind === 'dialog' ? { maxWidth: width } : undefined}
        >
          <AriaDialog
            aria-label={hideHeader ? title : undefined}
            render={domProps => <section {...domProps} aria-modal="true" />}
            className="flex min-h-0 flex-1 flex-col outline-none"
          >
            {!hideHeader && (
              <header
                className={cn(
                  'flex shrink-0 items-start justify-between gap-4 px-6 pb-3 pt-5',
                  (kind === 'side' || kind === 'full') && 'pt-[max(1.25rem,env(safe-area-inset-top,0px))]',
                  kind === 'side' && 'pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                  kind === 'full' && 'pl-[max(1.5rem,env(safe-area-inset-left,0px))] pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                )}
              >
                <div className={cn('min-w-0', kind === 'full' && 'mx-auto w-full max-w-[960px]')}>
                  {title && <Heading slot="title" className="type-section-title text-ink">{title}</Heading>}
                  {description && <div className="type-body mt-1 text-muted">{description}</div>}
                </div>
                <IconButton icon="cancel-01" label="Close" onPress={requestClose} />
              </header>
            )}
            <div
              className={cn(
                'min-h-0 flex-1 overflow-y-auto overflow-x-hidden scroll-touch',
                contentPadding !== false && 'px-6 pb-6',
                contentPadding !== false && kind === 'side' && 'pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                contentPadding !== false && kind === 'full' && 'pl-[max(1.5rem,env(safe-area-inset-left,0px))] pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                contentPadding !== false && !footerContent && (kind === 'side' || kind === 'full') && 'pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]',
              )}
            >
              <div className={cn(kind === 'full' && 'mx-auto max-w-[960px]')}>{children}</div>
            </div>
            {footerContent && (
              <footer
                className={cn(
                  'shrink-0 border-t border-line px-6 py-4',
                  (kind === 'side' || kind === 'full') && 'pb-[max(1rem,env(safe-area-inset-bottom,0px))]',
                  kind === 'side' && 'pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                  kind === 'full' && 'pl-[max(1.5rem,env(safe-area-inset-left,0px))] pr-[max(1.5rem,env(safe-area-inset-right,0px))]',
                )}
              >
                <div className={cn(kind === 'full' && 'mx-auto max-w-[960px]')}>{footerContent}</div>
              </footer>
            )}
          </AriaDialog>
        </Modal>
      </ModalOverlay>
      {isDirty && guard}
    </>
  );
};

export type OverlayProps = Omit<ResponsiveOverlayProps, 'kind'>;
export const Dialog: React.FC<OverlayProps> = props => <ResponsiveOverlay kind="dialog" {...props} />;
export const SidePanel: React.FC<OverlayProps> = props => <ResponsiveOverlay kind="side" {...props} />;
export const FullPanel: React.FC<Omit<OverlayProps, 'width'>> = props => <ResponsiveOverlay kind="full" {...props} />;

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  /** Type-to-confirm: the button stays off until this exact text is typed. */
  requireText?: string;
}

/** A plain confirmation, and type-to-confirm for accounts. On phones, simple confirmations use an iOS Action Sheet. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ isOpen, onClose, onConfirm, title, message, confirmLabel, cancelLabel = 'Cancel', isDestructive, requireText }) => {
  const isPhone = useIsMobile();
  const [typed, setTyped] = useState('');
  useEffect(() => { if (!isOpen) setTyped(''); }, [isOpen]);

  if (isPhone && !requireText) {
    return (
      <ActionSheet
        isOpen={isOpen}
        onClose={onClose}
        title={title}
        message={message}
        cancelLabel={cancelLabel}
        actions={[{ id: 'confirm', label: confirmLabel, isDestructive, onPress: onConfirm }]}
      />
    );
  }

  return (
    <ResponsiveOverlay
      kind="dialog"
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="ghost" onPress={onClose} block={false}>{cancelLabel}</Button>
          <Button
            variant={isDestructive ? 'destructive' : 'primary'}
            isDisabled={!!requireText && typed !== requireText && typed !== 'DELETE'}
            onPress={() => { onClose(); onConfirm(); }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {message && (typeof message === 'string' ? <p className="type-body text-muted">{message}</p> : message)}
      {requireText && (
        <TextInput
          id="confirm-input"
          className="mt-4"
          label={<>Type <strong className="font-bold">{requireText}</strong> to confirm</>}
          value={typed}
          onChange={setTyped}
        />
      )}
    </ResponsiveOverlay>
  );
};

export const popoverStyles =
  'crystal-pop z-[var(--z-popover)] rounded-[var(--radius-lg)] border border-line bg-solid shadow-sm outline-none';

/** A small anchored picker or filter. A bottom sheet on phones. */
export const Popover: React.FC<{
  trigger: React.ReactElement;
  title: string;
  placement?: string;
  /** A function receives `close`, for an action inside that should dismiss the popover. */
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  className?: string;
}> = ({ trigger, title, placement = 'bottom start', children, className }) => {
  const isPhone = useIsMobile();
  const [isOpen, setOpen] = useState(false);
  const content = typeof children === 'function' ? children(() => setOpen(false)) : children;

  if (isPhone) {
    const isDomElement = typeof trigger.type === 'string';
    const handleTrigger = (e: React.MouseEvent) => {
      (trigger.props as { onClick?: (e: React.MouseEvent) => void })?.onClick?.(e);
      (trigger.props as { onPress?: () => void })?.onPress?.();
      setOpen(true);
    };

    return (
      <>
        {React.cloneElement(
          trigger,
          (isDomElement
            ? { onClick: handleTrigger }
            : { onClick: handleTrigger, onPress: handleTrigger }) as React.HTMLAttributes<HTMLElement> & { onPress?: () => void }
        )}
        <BottomSheet isOpen={isOpen} onClose={() => setOpen(false)} title={title}>
          {content}
        </BottomSheet>
      </>
    );
  }

  const anchored = typeof trigger.type === 'string' ? <Pressable>{trigger as React.ReactElement<React.DOMAttributes<HTMLElement>, string>}</Pressable> : trigger;

  return (
    <DialogTrigger isOpen={isOpen} onOpenChange={setOpen}>
      {anchored}
      <AriaPopover placement={placement as PopoverPlacement} offset={8} className={cn(popoverStyles, 'max-h-[min(28rem,75vh)] overflow-y-auto p-3', className)}>
        <AriaDialog aria-label={title} className="outline-none">{content}</AriaDialog>
      </AriaPopover>
    </DialogTrigger>
  );
};

/** Small icon + title + value row used inside sheets and panels. */
export const SheetRow: React.FC<{
  icon: string;
  label: string;
  value?: React.ReactNode;
  onPress: () => void;
  isCurrent?: boolean;
  tone?: 'default' | 'danger';
}> = ({ icon, label, value, onPress, isCurrent, tone = 'default' }) => (
  <button
    type="button"
    onClick={onPress}
    aria-current={isCurrent ? 'page' : undefined}
    className={cn(
      'flex min-h-12 w-full items-center gap-3 rounded-[var(--radius-md)] px-3 text-left type-body-strong active:bg-inset',
      tone === 'danger' ? 'text-money-out' : 'text-ink',
      isCurrent && 'bg-primary-soft'
    )}
  >
    <Icon name={icon} size={20} weight={isCurrent ? 'bold' : 'regular'} />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {value && <span className="type-body shrink-0 text-muted">{value}</span>}
  </button>
);
