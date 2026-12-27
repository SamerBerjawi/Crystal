import React, { useEffect, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { motion, useReducedMotion } from 'motion/react';
import { CrystalLogo } from '../../constants';
import { APP_VERSION } from '../../version';
import type { Page, Theme, User } from '../../types';
import { HUBS, MAIN_HUBS, PARENT_TAB_PAGE, PHONE_BAR_HUBS, SETTINGS_HUB, hubForPage, mobileTabsForHub } from '../../utils/navigation';
import { setUrlTab, useUrlTab } from '../../hooks/useUrlTab';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useIsDark } from '../../hooks/useIsDark';
import { useCanHover, usePointerCoarse } from '../../hooks/usePointerCoarse';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  SearchingIcon,
  AddInvoiceIcon,
  AiAutoRotateIcon,
  LogsIcon,
  ChartEvaluationIcon,
  ChartCandlestickIcon,
  Settings05Icon,
  Sun01Icon,
  Moon02Icon,
  EyeClosedIcon,
  EyeIcon,
} from '@hugeicons/core-free-icons';
import Icon from './Icon';
import { IconButton, Tooltip } from './Actions';
import { Spinner } from './States';
import { Dock, DockIcon, DockSeparator } from './dock';
import { SwitchButton } from './switch-button';
import { Menu } from './Menu';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';

const HIGHLIGHT = { type: 'spring', stiffness: 420, damping: 38 } as const;

export interface ShellProps {
  currentPage: Page;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  user: User;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isPrivacyMode: boolean;
  togglePrivacyMode: () => void;
  isSyncing: boolean;
  onSync: () => void;
  onSearch: () => void;
  onCreate: () => void;
  onOpenAssistant?: () => void;
  onLogout: () => void;
  /** Unset in demo mode, which has no server to hold a lock. */
  onLock?: () => void;
  notifications: React.ReactNode;
  syncStatus?: 'saved' | 'saving' | 'unsaved';
  /** Phone: true once main content has scrolled past the top title threshold. */
  isScrolled?: boolean;
  /** Phone: native navigation-bar back button for pushed detail views. */
  mobileBack?: { label: string; title: string; onBack: () => void } | null;
  /** Phone: whether the full-screen Browse tab is currently open. */
  isBrowseOpen?: boolean;
  /** Phone: open the full-screen Browse tab. */
  onOpenBrowse?: () => void;
  /** Phone: close the full-screen Browse tab. */
  onCloseBrowse?: () => void;
  /** Phone: whether the floating thumb-zone quick-add button should be visible. */
  showMobileFab?: boolean;
  /** Phone: compacts the floating quick-add button while scrolling down. */
  isFabCompact?: boolean;
  /** Phone: scrolls the active page back to top when re-tapping the active bottom tab. */
  onReselectActiveTab?: () => void;
  /** Phone: handles bottom-tab selection with per-tab route preservation and tap-active-to-pop-or-scroll-top. */
  onSelectMobileTab?: (hubId: string, rootPage: Page) => void;
}

/** Keyboard users jump past the navigation straight to the page. */
export const SkipLink: React.FC = () => (
  <a
    href="#main-content"
    onClick={e => { e.preventDefault(); document.getElementById('main-content')?.focus(); }}
    className="fixed left-4 top-2 z-[var(--z-toast)] -translate-y-20 rounded-full bg-pill px-4 py-2 text-sm font-bold text-on-pill focus:translate-y-0"
  >
    Skip to content
  </a>
);

const Avatar: React.FC<{ user: User; size?: number }> = ({ user, size = 36 }) => {
  const initials = `${user.firstName?.[0] ?? ''}${user.lastName?.[0] ?? ''}`.toUpperCase();
  return user.profilePictureUrl ? (
    <img src={user.profilePictureUrl} alt="" style={{ width: size, height: size }} className="rounded-full bg-inset object-cover" loading="lazy" decoding="async" />
  ) : (
    <span style={{ width: size, height: size }} className="type-caption flex items-center justify-center rounded-full bg-primary-soft text-ink">{initials}</span>
  );
};

/** Collapsible left sidebar with nested sub-page tree and collapsed hover flyout. */
export const Sidebar: React.FC<Pick<ShellProps, 'currentPage' | 'setCurrentPage'>> = ({ currentPage, setCurrentPage }) => {
  const [isCollapsed, setCollapsed] = useLocalStorage<boolean>('crystal-sidebar-collapsed', typeof window !== 'undefined' && window.innerWidth < 1024);
  const canHover = useCanHover();
  const activeHub = hubForPage(currentPage);
  const urlTab = useUrlTab();
  const [openHubIds, setOpenHubIds] = useState<Record<string, boolean>>(() => ({ [activeHub.id]: true }));
  const [hoveredHubId, setHoveredHubId] = useState<string | null>(null);
  const hoverTimeoutRef = useRef<number | null>(null);

  // Auto-collapse when resizing into a narrow tablet Split View / Stage Manager window.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 1023px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setCollapsed(true);
        setHoveredHubId(null);
      }
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [setCollapsed]);

  useEffect(() => {
    setOpenHubIds(prev => (prev[activeHub.id] ? prev : { ...prev, [activeHub.id]: true }));
  }, [activeHub.id]);

  useEffect(() => () => {
    if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current);
  }, []);

  const effectivePage: Page = PARENT_TAB_PAGE[currentPage] ?? currentPage;

  const isTabActive = (hub: (typeof HUBS)[number], tab: (typeof HUBS)[number]['tabs'][number]) => {
    if (hub.id !== activeHub.id) return false;
    const exactMatch = hub.tabs.some(t => t.page === effectivePage && (t.tab ?? null) === urlTab);
    return tab.page === effectivePage && (exactMatch ? (tab.tab ?? null) === urlTab : !tab.tab);
  };

  const handleHubPress = (hub: (typeof HUBS)[number]) => {
    const isCurrentHub = hub.id === activeHub.id;
    if (!isCollapsed && hub.tabs.length > 0) {
      if (isCurrentHub) {
        setOpenHubIds(prev => ({ ...prev, [hub.id]: !prev[hub.id] }));
        return;
      }
      setOpenHubIds(prev => ({ ...prev, [hub.id]: true }));
    }
    setCurrentPage(hub.home, null);
    setUrlTab(null);
  };

  const handleMouseEnterHub = (hubId: string) => {
    if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current);
    setHoveredHubId(hubId);
  };

  const handleMouseLeaveHub = () => {
    if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = window.setTimeout(() => setHoveredHubId(null), 120);
  };

  const renderSubmenuTree = (hub: (typeof HUBS)[number], onSelectDone?: () => void) => (
    <ul className="flex flex-col">
      {hub.tabs.map((tab, index) => {
        const isSubActive = isTabActive(hub, tab);
        const isLast = index === hub.tabs.length - 1;
        return (
          <li key={tab.label} className="relative pl-4 pt-1">
            {!isLast && (
              <span
                aria-hidden="true"
                className=" pointer-events-none absolute bottom-0 left-0 top-0 border-l-[1.5px] border-line-strong"
              />
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 h-[22px] w-3.5 rounded-bl-[10px] border-b-[1.5px] border-l-[1.5px] border-line-strong"
            />
            <button
              type="button"
              onClick={() => {
                setCurrentPage(tab.page, tab.tab ?? null);
                setUrlTab(tab.tab ?? null);
                onSelectDone?.();
              }}
              aria-current={isSubActive ? 'page' : undefined}
              className={cn(
                'relative flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[.8125rem] transition-colors duration-[var(--duration-fast)]',
                isSubActive
                  ? 'bg-inset font-bold text-ink'
                  : 'font-medium text-muted hover:bg-inset/60 hover:text-ink'
              )}
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                {tab.icon && <Icon name={tab.icon} size={15} className={cn('shrink-0', isSubActive ? 'text-ink' : 'text-muted')} />}
                <span className="truncate">{tab.label}</span>
              </span>
              {isSubActive && <Icon name="chevron_right" size={15} className="shrink-0 text-ink" />}
            </button>
          </li>
        );
      })}
    </ul>
  );

  const renderHubItem = (hub: (typeof HUBS)[number]) => {
            const isActive = hub.id === activeHub.id;
            const hasTabs = hub.tabs.length > 0;
            const isOpen = Boolean(openHubIds[hub.id]);
            const isHovered = hoveredHubId === hub.id;

            return (
              <li
                key={hub.id}
                className="relative"
                onMouseEnter={() => isCollapsed && canHover && handleMouseEnterHub(hub.id)}
                onMouseLeave={() => isCollapsed && canHover && handleMouseLeaveHub()}
                onFocus={() => isCollapsed && canHover && handleMouseEnterHub(hub.id)}
                onBlur={e => {
                  if (isCollapsed && canHover && !e.currentTarget.contains(e.relatedTarget as Node)) {
                    handleMouseLeaveHub();
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Escape' && isCollapsed && isHovered) {
                    e.stopPropagation();
                    setHoveredHubId(null);
                  }
                }}
              >
                <button
                  type="button"
                  onClick={() => handleHubPress(hub)}
                  aria-label={isCollapsed ? hub.label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  aria-expanded={hasTabs ? (isCollapsed ? isHovered : isOpen) : undefined}
                  aria-haspopup={isCollapsed && hasTabs ? 'menu' : undefined}
                  className={cn(
                    'relative flex h-11 cursor-pointer items-center rounded-xl text-sm transition-colors duration-[var(--duration-fast)]',
                    isCollapsed
                      ? 'mx-auto size-11 justify-center px-0'
                      : 'w-full justify-between px-3.5',
                    isActive || (isCollapsed && isHovered)
                      ? 'bg-inset font-bold text-ink'
                      : 'font-medium text-muted hover:bg-inset/60 hover:text-ink'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      name={hub.icon}
                      size={20}
                      weight={isActive ? 'bold' : 'regular'}
                      className={cn('shrink-0', isActive ? 'text-ink' : 'text-muted')}
                    />
                    {!isCollapsed && <span className="truncate">{hub.label}</span>}
                  </span>
                  {!isCollapsed && hasTabs && (
                    <Icon
                      name={isOpen ? 'chevron_up' : 'chevron_down'}
                      size={16}
                      className="shrink-0 text-muted"
                    />
                  )}
                </button>

                {/* Expanded mode: inline nested tree */}
                {!isCollapsed && hasTabs && isOpen && (
                  <div className="mb-1 ml-[22px] mt-0.5 pr-1">
                    {renderSubmenuTree(hub)}
                  </div>
                )}

                {/* Collapsed mode: floating label pill + submenu tree card on hover (hover-capable pointers only) */}
                {isCollapsed && canHover && isHovered && (
                  <div
                    role={hasTabs ? 'region' : 'tooltip'}
                    aria-label={hasTabs ? `${hub.label} submenu` : hub.label}
                    className="absolute left-full top-0 z-[var(--z-popover)] pl-3"
                    onMouseEnter={() => handleMouseEnterHub(hub.id)}
                    onMouseLeave={handleMouseLeaveHub}
                  >
                    <div className="flex flex-col items-start">
                      <div className="mt-1.5 inline-flex items-center rounded-xl bg-pill px-3.5 py-1.5 text-xs font-bold text-on-pill shadow-md whitespace-nowrap">
                        {hub.label}
                      </div>
                      {hasTabs && (
                        <div className="mt-2 min-w-[196px] rounded-2xl border border-line bg-solid p-3 shadow-lg">
                          <div className="ml-1.5">
                            {renderSubmenuTree(hub, () => setHoveredHubId(null))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
  };

  return (
    <aside
      aria-label="Sidebar"
      className={cn(
        'safe-top safe-left relative z-[var(--z-sticky)] flex h-dvh shrink-0 flex-col bg-black/[0.015] dark:bg-white/[0.02] transition-[width] duration-[var(--duration-base)] ease-[var(--ease-standard)]',
        isCollapsed ? 'w-[76px]' : 'w-[252px]'
      )}
    >
      {/* Subtle separator with faded edges */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-px"
        style={{
          background: 'linear-gradient(to bottom, transparent 0%, var(--line) 15%, var(--line) 85%, transparent 100%)',
        }}
      />

      {/* Floating collapse / expand button on the right border */}
      <button
        type="button"
        onClick={() => setCollapsed(prev => !prev)}
        aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="
          absolute -right-3.5 top-[22px] z-20 flex size-7 cursor-pointer items-center justify-center
          rounded-full border border-line bg-solid/90 backdrop-blur-md text-muted hover:text-ink shadow-xs
          transition-transform duration-[var(--duration-fast)] hover:scale-105 active:scale-95
          pointer-coarse:before:absolute pointer-coarse:before:-inset-2 pointer-coarse:before:content-['']
        "
      >
        <Icon name={isCollapsed ? 'chevron_right' : 'chevron_left'} size={15} />
      </button>

      {/* Top Logo */}
      <div className={cn('flex h-[72px] shrink-0 items-center', isCollapsed ? 'justify-center px-2' : 'px-5')}>
        <button
          type="button"
          onClick={() => {
            setCurrentPage('Dashboard', null);
            setUrlTab(null);
          }}
          aria-label="Crystal, go to Home"
          className={cn(
            'flex cursor-pointer items-center gap-3 rounded-2xl outline-none transition-opacity hover:opacity-85',
            isCollapsed && 'justify-center'
          )}
        >
          <CrystalLogo showText={false} />
          {!isCollapsed && <span className="type-card-title text-ink">Crystal</span>}
        </button>
      </div>

      {/* Main Navigation (6 hubs) */}
      <nav
        aria-label="Main"
        className={cn(
          'no-scrollbar flex-1 py-2',
          isCollapsed ? 'overflow-visible px-3' : 'overflow-y-auto overflow-x-hidden px-4'
        )}
      >
        <ul className="flex flex-col gap-1.5">
          {MAIN_HUBS.map(renderHubItem)}
        </ul>
      </nav>

      {/* Settings pinned at the bottom */}
      <div className={cn('shrink-0 border-t border-line py-3', isCollapsed ? 'px-3' : 'px-4')}>
        <ul className="flex flex-col gap-1.5">
          {renderHubItem(SETTINGS_HUB)}
        </ul>
      </div>
    </aside>
  );
};

/** The active hub's page tabs rendered as top pills. */
export const TopPills: React.FC<Pick<ShellProps, 'currentPage' | 'setCurrentPage'>> = ({ currentPage, setCurrentPage }) => {
  const hub = hubForPage(currentPage);
  const activeRef = useRef<HTMLButtonElement>(null);
  const urlTab = useUrlTab();

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [currentPage, urlTab]);

  if (!hub.tabs.length) return null;

  const effectivePage: Page = PARENT_TAB_PAGE[currentPage] ?? currentPage;
  const exactMatch = hub.tabs.some(t => t.page === effectivePage && (t.tab ?? null) === urlTab);

  return (
    <nav aria-label={`${hub.label} pages`} className="max-w-full overflow-hidden">
      <ul className="no-scrollbar flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[22px] surface-card p-1">
        {hub.tabs.map(tab => {
          const isActive = tab.page === effectivePage && (exactMatch ? (tab.tab ?? null) === urlTab : !tab.tab);
          return (
            <li key={tab.label} className="shrink-0">
              <button
                ref={isActive ? activeRef : undefined}
                type="button"
                onClick={() => { haptics.selection(); setCurrentPage(tab.page, tab.tab ?? null); setUrlTab(tab.tab ?? null); }}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex h-[38px] cursor-pointer items-center whitespace-nowrap rounded-full px-3 text-[.8125rem] font-bold transition-colors duration-[var(--duration-base)] pointer-coarse:h-11 lg:px-[15px] lg:text-sm',
                  isActive ? 'text-on-pill' : 'text-ink hover:bg-inset'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId={`page-pill-${hub.id}`}
                    transition={HIGHLIGHT}
                    className="absolute inset-0 rounded-full bg-pill"
                  />
                )}
                <span className="relative flex items-center gap-1.5">
                  {tab.icon && (
                    <Icon
                      name={tab.icon}
                      size={15}
                      className={cn('shrink-0 transition-opacity', isActive ? 'text-on-pill' : 'text-muted')}
                    />
                  )}
                  <span>{tab.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};


/** Phone: left-edge swipe-right gesture with live scrub offset to navigate back on pushed views. */
export const useEdgeSwipeBack = (onBack?: (() => void) | null) => {
  const start = useRef<{ x: number; y: number; t: number; active: boolean; locked: boolean; didHaptic: boolean } | null>(null);
  const [state, setState] = useState({ swipeProgress: 0, dragX: 0, isDragging: false });

  const reset = () => {
    start.current = null;
    setState(prev => (prev.dragX === 0 && !prev.isDragging && prev.swipeProgress === 0 ? prev : { swipeProgress: 0, dragX: 0, isDragging: false }));
  };

  return {
    swipeProgress: state.swipeProgress,
    dragX: state.dragX,
    isDragging: state.isDragging,
    handlers: {
      onTouchStart: (e: React.TouchEvent) => {
        if (!onBack || e.touches.length !== 1) return;
        const touch = e.touches[0];
        if (touch.clientX > 28) return;
        const el = e.target instanceof Element ? e.target : null;
        if (el?.closest('[role="dialog"], [data-no-swipe]')) return;
        start.current = { x: touch.clientX, y: touch.clientY, t: performance.now(), active: true, locked: false, didHaptic: false };
      },
      onTouchMove: (e: React.TouchEvent) => {
        const s0 = start.current;
        if (!s0 || !s0.active || !onBack) return;
        if (e.touches.length !== 1) {
          reset();
          return;
        }
        const touch = e.touches[0];
        const dx = touch.clientX - s0.x;
        const dy = touch.clientY - s0.y;
        if (!s0.locked) {
          if (dx <= 0 || (Math.abs(dy) > 12 && Math.abs(dy) * 1.4 > dx)) {
            if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) reset();
            return;
          }
          if (dx > 10 && dx > Math.abs(dy) * 1.4) {
            s0.locked = true;
          } else {
            return;
          }
        }
        const maxDrag = typeof window !== 'undefined' ? Math.round(window.innerWidth * 0.85) : 320;
        const clampedX = Math.max(0, Math.min(dx, maxDrag));
        if (clampedX >= 72 && !s0.didHaptic) {
          s0.didHaptic = true;
          haptics.impact('light');
        }
        setState({
          swipeProgress: Math.min(1, clampedX / 110),
          dragX: clampedX,
          isDragging: true,
        });
      },
      onTouchEnd: (e: React.TouchEvent) => {
        const s0 = start.current;
        if (!s0 || !s0.active || !onBack) {
          reset();
          return;
        }
        const touch = e.changedTouches[0];
        const dx = touch.clientX - s0.x;
        const dy = touch.clientY - s0.y;
        const dt = Math.max(1, performance.now() - s0.t);
        const velocity = dx / dt;
        const shouldBack = s0.locked && dx > 0 && dx > Math.abs(dy) * 1.2 && (dx >= 72 || (dx >= 40 && velocity > 0.45));
        reset();
        if (shouldBack) onBack();
      },
      onTouchCancel: reset,
    },
  };
};

/** True when a swipe starting on this element belongs to something else: a scrolling strip, field, chart or dialog. */
const ownsHorizontalSwipe = (start: EventTarget | null): boolean => {
  let el = start instanceof Element ? start : null;
  while (el && el !== document.body) {
    if (el.matches('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="slider"], [data-no-swipe], svg')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const overflowX = getComputedStyle(el).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
    el = el.parentElement;
  }
  return false;
};

/** Phone: swipe the page sideways to move to the next or previous tab of the current hub. */
export const usePageTabSwipe = (currentPage: Page, setCurrentPage: ShellProps['setCurrentPage']) => {
  const urlTab = useUrlTab();
  const start = useRef<{ x: number; y: number; blocked: boolean } | null>(null);

  const hub = hubForPage(currentPage);
  const effectivePage: Page = PARENT_TAB_PAGE[currentPage] ?? currentPage;
  const exactMatch = hub.tabs.some(t => t.page === effectivePage && (t.tab ?? null) === urlTab);
  const index = hub.tabs.findIndex(tab => tab.page === effectivePage && (exactMatch ? (tab.tab ?? null) === urlTab : !tab.tab));
  const isDetail = currentPage === 'AccountDetail' || currentPage === 'HoldingDetail';

  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      // Preserve iOS/iPadOS native edge-swipe back/forward history gestures.
      const nearScreenEdge = t.clientX < 28 || t.clientX > window.innerWidth - 28;
      start.current = { x: t.clientX, y: t.clientY, blocked: e.touches.length > 1 || nearScreenEdge || ownsHorizontalSwipe(e.target) };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s0 = start.current;
      start.current = null;
      if (!s0 || s0.blocked || isDetail || index < 0 || hub.tabs.length < 2) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s0.x;
      const dy = t.clientY - s0.y;
      if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
      const next = hub.tabs[index + (dx < 0 ? 1 : -1)];
      if (!next) return;
      setCurrentPage(next.page, next.tab ?? null);
      setUrlTab(next.tab ?? null);
    },
    onTouchCancel: () => { start.current = null; },
  };
};

/** Mobile top pill row for the active hub's page tabs. */
export const TabRow: React.FC<Pick<ShellProps, 'currentPage' | 'setCurrentPage'>> = ({ currentPage, setCurrentPage }) => {
  const hub = hubForPage(currentPage);
  if (!hub.tabs.length) return null;

  return (
    <div className="flex justify-center px-4 pb-2 pt-0.5 md:px-6">
      <TopPills currentPage={currentPage} setCurrentPage={setCurrentPage} />
    </div>
  );
};

const ProfileMenu: React.FC<ShellProps> = ({ user, setCurrentPage, isPrivacyMode, togglePrivacyMode, onLogout, onLock }) => (
  <Menu
    title="Your account"
    trigger={
      <AriaButton aria-label="Your account" className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full pointer-coarse:size-11">
        <Avatar user={user} />
      </AriaButton>
    }
    header={
      <div className="px-2.5 pb-2 pt-1.5">
        <p className="type-body-strong truncate text-ink">{user.firstName} {user.lastName}</p>
        <p className="type-caption truncate text-muted">{user.email}</p>
      </div>
    }
    footer={<p className="type-caption px-2.5 pb-1 pt-2 text-muted tabular-nums">{APP_VERSION}</p>}
    items={[
      { id: 'profile', label: 'Profile', icon: 'person', onAction: () => setCurrentPage('Personal Info') },
      { id: 'preferences', label: 'Preferences', icon: 'settings', onAction: () => setCurrentPage('Preferences') },
      { id: 'privacy', label: isPrivacyMode ? 'Show amounts (Privacy mode)' : 'Hide amounts (Privacy mode)', icon: isPrivacyMode ? 'visibility' : 'visibility_off', onAction: togglePrivacyMode },
      ...(onLock ? [{ id: 'lock', label: 'Lock Crystal', icon: 'lock', startsGroup: true, onAction: onLock }] : []),
      { id: 'logout', label: 'Sign out', icon: 'logout', startsGroup: !onLock, isDestructive: true, onAction: onLogout },
    ]}
  />
);

/** Page tab pills in the center, then notifications and profile on the right. */
export const TopBar: React.FC<ShellProps> = props => (
  <div className="mx-auto flex h-[72px] max-w-[1488px] items-center justify-between gap-4 px-4 md:px-6 lg:px-8">
    <div className="hidden flex-1 items-center justify-start min-w-0 lg:flex" aria-hidden="true" />
    <div className="flex min-w-0 items-center justify-center">
      <TopPills currentPage={props.currentPage} setCurrentPage={props.setCurrentPage} />
    </div>
    <div className="flex flex-1 shrink-0 items-center justify-end gap-1.5">
      {props.syncStatus && props.syncStatus !== 'saved' && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 rounded-full bg-inset px-2.5 py-1 text-xs font-medium text-muted"
        >
          {props.syncStatus === 'saving' ? (
            <>
              <Spinner className="size-3" />
              <span>Saving…</span>
            </>
          ) : (
            <>
              <span className="size-2 rounded-full bg-amber" aria-hidden="true" />
              <span>Unsaved</span>
            </>
          )}
        </span>
      )}
      {props.onOpenAssistant && (
        <Tooltip label="Ask Crystal" placement="bottom">
          <IconButton
            icon="sparkles"
            label="Ask Crystal"
            iconSize={20}
            onPress={props.onOpenAssistant}
          />
        </Tooltip>
      )}
      {props.notifications}
      <ProfileMenu {...props} />
    </div>
  </div>
);

interface DockToolProps {
  icon: any;
  label: string;
  onPress: () => void;
  isActive?: boolean;
  isBusy?: boolean;
  mouseX?: any;
}

const DockTool: React.FC<DockToolProps> = ({ icon, label, onPress, isActive, isBusy, mouseX }) => (
  <DockIcon mouseX={mouseX}>
    <Tooltip label={label} placement="top" delay={150}>
      <AriaButton
        onPress={onPress}
        aria-label={label}
        aria-current={isActive ? 'page' : undefined}
        isPending={isBusy}
        className={cn(
          'flex size-full items-center justify-center rounded-full text-ink outline-none transition-[background-color,color,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-primary/50',
          isActive
            ? 'bg-primary-soft text-primary font-bold shadow-xs ring-1 ring-primary/20'
            : 'hover:bg-primary-soft data-[hovered]:bg-primary-soft hover:text-primary data-[hovered]:text-primary active:scale-95'
        )}
      >
        {isBusy ? (
          <Spinner className="size-5" />
        ) : (
          <HugeiconsIcon
            icon={icon}
            size={20}
            strokeWidth={isActive ? 2 : 1.5}
            className={cn('shrink-0', isActive && 'text-primary')}
          />
        )}
      </AriaButton>
    </Tooltip>
  </DockIcon>
);

/**
 * Dock-based tool rail built on @magicui/dock, with custom spacing,
 * spring physics magnification, Hugeicons, and hover tooltips.
 */
export const ToolRail: React.FC<ShellProps> = ({
  currentPage,
  setCurrentPage,
  theme,
  setTheme,
  isPrivacyMode,
  togglePrivacyMode,
  isSyncing,
  onSync,
  onSearch,
  onCreate,
}) => {
  const isDark = useIsDark();
  const isCoarsePointer = usePointerCoarse();

  return (
    <Dock
      direction="middle"
      role="toolbar"
      aria-label="Tools"
      iconSize={isCoarsePointer ? 44 : 36}
      iconMagnification={48}
      disableMagnification={isCoarsePointer}
      className="tool-rail-dock glass-float fixed bottom-[calc(16px+env(safe-area-inset-bottom,0px))] left-1/2 z-[var(--z-bar)] mt-0 max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-2xl"
    >
      <DockTool icon={SearchingIcon} label="Search (⌘K)" onPress={onSearch} />
      <DockTool icon={AddInvoiceIcon} label="Add transaction (N)" onPress={onCreate} />
      <DockTool
        icon={AiAutoRotateIcon}
        label={isSyncing ? 'Syncing banks...' : 'Sync banks'}
        isBusy={isSyncing}
        onPress={onSync}
      />

      <DockSeparator />

      <DockTool
        icon={LogsIcon}
        label="Ledger"
        isActive={currentPage === 'Transactions'}
        onPress={() => {
          setCurrentPage('Transactions');
          setUrlTab(null);
        }}
      />
      <DockTool
        icon={ChartCandlestickIcon}
        label="Portfolio"
        isActive={currentPage === 'Investments' || currentPage === 'HoldingDetail'}
        onPress={() => {
          setCurrentPage('Investments');
          setUrlTab(null);
        }}
      />
      <DockTool
        icon={ChartEvaluationIcon}
        label="Forecast"
        isActive={currentPage === 'Forecasting'}
        onPress={() => {
          setCurrentPage('Forecasting');
          setUrlTab(null);
        }}
      />

      <DockSeparator />

      <DockTool
        icon={Settings05Icon}
        label="Settings"
        isActive={hubForPage(currentPage).id === 'settings'}
        onPress={() => {
          setCurrentPage('Personal Info');
          setUrlTab(null);
        }}
      />
      <DockIcon>
        <Tooltip label={isDark ? 'Use light theme' : 'Use dark theme'} placement="top" delay={150}>
          <SwitchButton
            theme={isDark ? 'dark' : 'light'}
            onThemeChange={nextTheme => setTheme(nextTheme)}
            aria-label={isDark ? 'Use light theme' : 'Use dark theme'}
            className="flex size-full items-center justify-center rounded-full text-ink outline-none transition-[background-color,color,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-primary/50 hover:bg-primary-soft data-[hovered]:bg-primary-soft hover:text-primary data-[hovered]:text-primary active:scale-95"
          >
            <HugeiconsIcon
              icon={isDark ? Sun01Icon : Moon02Icon}
              size={20}
              strokeWidth={1.5}
              className="shrink-0"
            />
          </SwitchButton>
        </Tooltip>
      </DockIcon>
      <DockTool
        icon={isPrivacyMode ? EyeClosedIcon : EyeIcon}
        label={isPrivacyMode ? 'Show amounts (Privacy mode)' : 'Hide amounts (Privacy mode)'}
        isActive={isPrivacyMode}
        onPress={togglePrivacyMode}
      />
    </Dock>
  );
};

/** Logo, Search, notifications and Create. Phones. (Legacy export kept for compatibility.) */
export const PhoneTopBar: React.FC<ShellProps> = ({ setCurrentPage, onSearch, onCreate, notifications }) => (
  <div className="flex h-14 items-center justify-between gap-2 pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))]">
    <button type="button" onClick={() => { setCurrentPage('Dashboard', null); setUrlTab(null); }} aria-label="Crystal, go to Home" className="flex min-h-11 cursor-pointer items-center">
      <CrystalLogo showText={false} />
    </button>
    <div className="flex items-center gap-1">
      <IconButton icon="search-01" label="Search" iconSize={24} onPress={onSearch} />
      {notifications}
      <IconButton icon="add-01" label="Add transaction" variant="primary" iconSize={24} onPress={onCreate} />
    </div>
  </div>
);

const MOBILE_PAGE_TITLES: Partial<Record<Page, string>> = {
  Dashboard: 'Home',
  Forecasting: 'Forecast',
  'Schedule & Bills': 'Calendar',
  'Personal Info': 'Profile',
  Integrations: 'Connections',
  'Data Management': 'Data',
  'Quotes & Invoices': 'Invoices',
  'Weekly Recap': 'Recaps',
  'Debt Payoff': 'Debt payoff',
  'Tax Pack': 'Tax pack',
  EnableBankingCallback: 'Connecting bank',
};

export const mobileTitleForPage = (page: Page): string => MOBILE_PAGE_TITLES[page] ?? page;

/**
 * Compact 44px iOS-style navigation bar for phones (<768px).
 * - Root screens: transparent at rest with collapsing centered title on scroll, no website logo.
 * - Detail screens: translucent bar with native `< Parent` back button and centered title.
 * - `+` quick add now lives in `MobileQuickAddFab` in the thumb zone.
 */
export const MobileNavBar: React.FC<ShellProps> = ({
  currentPage,
  onSearch,
  onOpenAssistant,
  notifications,
  syncStatus,
  isScrolled = false,
  mobileBack = null,
  isBrowseOpen = false,
}) => {
  const showTitle = Boolean(mobileBack) || isScrolled;
  const centerTitle = isBrowseOpen ? 'Browse' : mobileBack ? mobileBack.title : mobileTitleForPage(currentPage);

  return (
    <div
      className={cn(
        'relative flex min-h-[var(--mobile-nav-h,44px)] items-center justify-between gap-1 py-0.5 pl-[max(0.5rem,env(safe-area-inset-left,0px))] pr-[max(0.5rem,env(safe-area-inset-right,0px))] transition-colors duration-[var(--duration-fast)]',
        !showTitle && 'border-b border-transparent'
      )}
    >
      {/* Leading slot: back button on pushed detail screens, compact sync indicator on root */}
      <div className="relative z-10 flex shrink-0 items-center justify-start">
        {mobileBack ? (
          <button
            type="button"
            onClick={mobileBack.onBack}
            aria-label={`Back to ${mobileBack.label}`}
            className="touch-feedback -ml-1 inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 text-[0.9375rem] font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <Icon name="chevron_left" size={22} className="shrink-0" />
            <span className="max-w-[112px] truncate">{mobileBack.label}</span>
          </button>
        ) : syncStatus && syncStatus !== 'saved' ? (
          <span
            role="status"
            aria-live="polite"
            className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-inset px-2 py-0.5 text-[0.6875rem] font-semibold text-muted"
          >
            {syncStatus === 'saving' ? (
              <>
                <Spinner className="size-3" />
                <span>Saving</span>
              </>
            ) : (
              <>
                <span className="size-1.5 rounded-full bg-amber" aria-hidden="true" />
                <span>Unsaved</span>
              </>
            )}
          </span>
        ) : null}
      </div>

      {/* Center slot: exact viewport-centered iOS navigation title */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 flex items-center justify-center',
          mobileBack ? 'px-[104px]' : 'px-[132px]'
        )}
      >
        <span
          aria-hidden={!showTitle}
          style={
            mobileBack
              ? { opacity: 1, transform: 'translate3d(0, 0, 0)' }
              : {
                  opacity: 'var(--mobile-nav-progress, 0)',
                  transform: 'translate3d(0, calc((1 - var(--mobile-nav-progress, 0)) * 5px), 0)',
                }
          }
          className="max-w-full truncate text-[1.0625rem] font-bold tracking-[-0.015em] text-ink motion-reduce:transform-none"
        >
          {centerTitle}
        </span>
      </div>

      {/* Trailing slot: contextual 44x44 actions */}
      <div className="relative z-10 flex shrink-0 items-center justify-end gap-0.5">
        <IconButton icon="search-01" label="Search" iconSize={20} className="max-md:size-11" onPress={onSearch} />
        {onOpenAssistant && !mobileBack && !isBrowseOpen && (
          <IconButton icon="sparkles" label="Ask Crystal" iconSize={20} className="max-md:size-11" onPress={onOpenAssistant} />
        )}
        {notifications}
      </div>
    </div>
  );
};

/**
 * Mobile hub sub-navigation rendered inside `<main>` so it scrolls naturally with content
 * instead of locking 58px of permanent chrome above the viewport. Hidden on detail views.
 */
export const MobileSubNav: React.FC<Pick<ShellProps, 'currentPage' | 'setCurrentPage'>> = ({ currentPage, setCurrentPage }) => {
  const prefersReduced = useReducedMotion();
  const hub = hubForPage(currentPage);
  const tabs = mobileTabsForHub(hub);
  const activeRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const urlTab = useUrlTab();
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [currentPage, urlTab]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const update = () => setHasOverflow(el.scrollWidth > el.clientWidth + 2);
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [hub.id, tabs.length]);

  if (!tabs.length || currentPage === 'AccountDetail' || currentPage === 'HoldingDetail') return null;

  const hasDirectPage = tabs.some(t => t.page === currentPage);
  const effectivePage: Page = hasDirectPage ? currentPage : (PARENT_TAB_PAGE[currentPage] ?? currentPage);
  const exactMatch = tabs.some(t => t.page === effectivePage && (t.tab ?? null) === urlTab);

  return (
    <nav aria-label={`${hub.label} pages`} className="relative mb-3 max-w-full overflow-hidden">
      <ul
        ref={listRef}
        className={cn(
          'no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-[22px] surface-card p-1',
          hasOverflow && 'mobile-scroll-fade-x pr-5'
        )}
      >
        {tabs.map(tab => {
          const isActive = tab.page === effectivePage && (exactMatch ? (tab.tab ?? null) === urlTab : !tab.tab);
          return (
            <li key={tab.label} className="shrink-0">
              <button
                ref={isActive ? activeRef : undefined}
                type="button"
                onClick={() => { haptics.selection(); setCurrentPage(tab.page, tab.tab ?? null); setUrlTab(tab.tab ?? null); }}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'relative flex min-h-11 cursor-pointer items-center whitespace-nowrap rounded-full px-3.5 py-2 text-[.8125rem] font-bold transition-colors duration-[var(--duration-base)]',
                  isActive ? 'text-on-pill' : 'text-ink hover:bg-inset'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId={`mobile-page-pill-${hub.id}`}
                    transition={prefersReduced ? { duration: 0 } : HIGHLIGHT}
                    className="absolute inset-0 rounded-full bg-pill"
                  />
                )}
                <span className="relative flex items-center gap-1.5">
                  {tab.icon && (
                    <Icon
                      name={tab.icon}
                      size={15}
                      className={cn('shrink-0 transition-opacity', isActive ? 'text-on-pill' : 'text-muted')}
                    />
                  )}
                  <span>{tab.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

/** True while the on-screen keyboard covers the page, so the bar can step aside (D-070). */
const useKeyboardOpen = () => {
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // Ignore pinch-zoom (scale > 1), which shrinks visualViewport.height without opening the keyboard.
    const check = () => setOpen((viewport.scale ?? 1) <= 1.05 && window.innerHeight - viewport.height > 150);
    viewport.addEventListener('resize', check);
    return () => viewport.removeEventListener('resize', check);
  }, []);
  return isOpen;
};

const MOBILE_TABS: ({ id: string; label: string; icon: string; page: Page; isBrowse: false } | { id: 'browse'; label: string; icon: string; isBrowse: true })[] = [
  { id: 'overview', label: 'Home', icon: 'home-02', page: 'Dashboard', isBrowse: false },
  { id: 'accounts', label: 'Accounts', icon: 'layers-01', page: 'Accounts', isBrowse: false },
  { id: 'transactions', label: 'Activity', icon: 'arrow-data-transfer-horizontal', page: 'Transactions', isBrowse: false },
  { id: 'planning', label: 'Plan', icon: 'compass-01', page: 'Forecasting', isBrowse: false },
  { id: 'browse', label: 'Browse', icon: 'grid_view', isBrowse: true },
];

/**
 * 5-tab floating glass mobile bar: Home | Accounts | Activity | Plan | Browse.
 * Replaces the old overflow More sheet with a full-screen Browse tab (`MobileBrowseView`).
 */
export const MobileTabBar: React.FC<ShellProps> = ({
  currentPage,
  setCurrentPage,
  isBrowseOpen = false,
  onOpenBrowse,
  onCloseBrowse,
  onReselectActiveTab,
  onSelectMobileTab,
}) => {
  const prefersReduced = useReducedMotion();
  const isKeyboardOpen = useKeyboardOpen();
  const activeHub = hubForPage(currentPage);
  const isBrowseActive = isBrowseOpen || !PHONE_BAR_HUBS.includes(activeHub.id);

  if (isKeyboardOpen) return null;

  return (
    <nav
      aria-label="Main"
      className="glass-float fixed bottom-[calc(8px+env(safe-area-inset-bottom,0px))] left-[max(0.75rem,env(safe-area-inset-left,0px))] right-[max(0.75rem,env(safe-area-inset-right,0px))] z-[var(--z-bar)] flex items-center gap-0.5 rounded-[var(--radius-2xl)] p-1.5"
    >
      {MOBILE_TABS.map(tab => {
        const isActive = tab.isBrowse
          ? isBrowseActive
          : !isBrowseOpen && activeHub.id === tab.id;

        const handlePress = () => {
          haptics.selection();
          if (onSelectMobileTab) {
            onSelectMobileTab(tab.id, 'page' in tab ? tab.page : currentPage);
            return;
          }
          if (tab.isBrowse === true) {
            if (isBrowseOpen) {
              onReselectActiveTab?.();
            } else {
              onOpenBrowse?.();
            }
          } else {
            const page = 'page' in tab ? tab.page : 'Dashboard';
            if (isActive) {
              onReselectActiveTab?.();
            }
            onCloseBrowse?.();
            setCurrentPage(page, null);
            setUrlTab(null);
          }
        };

        return (
          <button
            key={tab.id}
            type="button"
            onClick={handlePress}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'touch-feedback relative flex min-h-[54px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[20px] px-0.5 py-1 text-[0.65625rem] font-bold leading-tight tracking-[-0.01em] transition-colors',
              isActive ? 'text-primary' : 'text-muted'
            )}
          >
            {isActive && (
              <motion.span
                layoutId="bar-pill"
                transition={prefersReduced ? { duration: 0 } : HIGHLIGHT}
                className="absolute inset-0 rounded-[20px] bg-primary-soft"
              />
            )}
            <Icon name={tab.icon} size={22} weight={isActive ? 'bold' : 'regular'} className="relative" />
            <span className="relative max-w-full truncate">{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

/** Thumb-zone floating quick-add button for phones (<768px). */
export const MobileQuickAddFab: React.FC<Pick<ShellProps, 'onCreate' | 'showMobileFab' | 'isFabCompact'>> = ({ onCreate, showMobileFab, isFabCompact = false }) => {
  const isKeyboardOpen = useKeyboardOpen();
  if (isKeyboardOpen || !showMobileFab) return null;

  return (
    <button
      type="button"
      data-compact={isFabCompact ? 'true' : 'false'}
      onClick={() => {
        haptics.impact('light');
        onCreate();
      }}
      aria-label="Add transaction"
      aria-haspopup="dialog"
      className={cn(
        'touch-feedback fixed bottom-[calc(80px+env(safe-area-inset-bottom,0px))] right-[max(1rem,env(safe-area-inset-right,0px))] z-[var(--z-bar)] flex cursor-pointer items-center justify-center rounded-full bg-pill text-on-pill shadow-md transition-[width,height,opacity,transform] duration-[var(--duration-base)] active:scale-95 motion-reduce:transition-none motion-reduce:transform-none',
        isFabCompact ? 'size-11 opacity-85' : 'size-[52px] opacity-100'
      )}
    >
      <Icon name="add-01" size={isFabCompact ? 20 : 24} />
    </button>
  );
};

/** Home, Accounts, Transactions, Planning and More, in glass, always labelled (Legacy alias). */
export const PhoneBar: React.FC<ShellProps> = props => <MobileTabBar {...props} />;
