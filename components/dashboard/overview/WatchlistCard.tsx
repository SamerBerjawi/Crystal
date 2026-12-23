import React from 'react';
import type { Currency, Page, WatchlistItemKind } from '../../../types';
import type { ResolvedWatchlistEntry } from '../../../utils/watchlistModel';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface WatchlistCardProps {
  entries: ResolvedWatchlistEntry[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onPinDefaults: () => void;
  onNavigate: (page: Page) => void;
  onOpenAccount: (id: string) => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const DARK_KIND_STYLE: Record<WatchlistItemKind, { dot: string; text: string }> = {
  metric: { dot: '#34D399', text: 'text-emerald-300' },
  goal: { dot: '#38BDF8', text: 'text-sky-300' },
  holding: { dot: '#A78BFA', text: 'text-violet-300' },
  account: { dot: '#FBBF24', text: 'text-amber-200' },
  category: { dot: '#FB7185', text: 'text-rose-300' },
};

const LIGHT_KIND_STYLE: Record<WatchlistItemKind, { dot: string; text: string }> = {
  metric: { dot: '#10B981', text: 'text-[#047857]' },
  goal: { dot: '#0EA5E9', text: 'text-[#0369A1]' },
  holding: { dot: '#8B5CF6', text: 'text-[#6D28D9]' },
  account: { dot: '#F59E0B', text: 'text-[#B45309]' },
  category: { dot: '#F43F5E', text: 'text-[#BE123C]' },
};

/** Locked Widget #10 · Watchlist (A1 · Obsidian Ticker Board in dark, L2 Pure Apple Studio in light). */
export const WatchlistCard: React.FC<WatchlistCardProps> = ({
  entries,
  currency,
  eurToDisplay,
  onPinDefaults,
  onNavigate,
  onOpenAccount,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const maxVisible = box.height > 0 ? Math.max(4, Math.floor((box.height - 68) / 52)) : 5;
  const visible = entries.slice(0, maxVisible);
  const remaining = Math.max(0, entries.length - visible.length);
  const kindStyle = isDark ? DARK_KIND_STYLE : LIGHT_KIND_STYLE;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#141311',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.8), inset 0 1px 0 rgba(255,255,255,0.1)',
      }
    : LIGHT_APPLE_SURFACE;

  if (entries.length === 0) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onInspect}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onInspect();
          }
        }}
        aria-label="Watchlist: nothing pinned yet. Open inspector."
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/55' : 'text-[#646A75]')}>
            Watchlist
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'transition-transform duration-200 group-hover:translate-x-0.5',
              isDark ? 'text-white/55 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div>
          <p className={cn('text-lg font-extrabold tracking-tight', isDark ? 'text-white' : 'text-[#111315]')}>
            Nothing pinned yet
          </p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/62' : 'text-[#646A75]')}>
            Pin metrics, accounts, holdings, or goals to track them here.
          </p>
        </div>
        <div>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              onPinDefaults();
            }}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300',
              isDark ? 'bg-white text-[#0C0B09]' : 'bg-[#111315] text-white'
            )}
          >
            + Pin defaults
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onInspect}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect();
        }
      }}
      aria-label={`Watchlist, ${entries.length} pinned. Open watchlist manager inspector.`}
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
        <span className={cn('text-[10.5px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/55' : 'text-[#646A75]')}>
          Watchlist · {entries.length} pinned
        </span>
        <span
          aria-hidden="true"
          className={cn(
            'transition-transform duration-200 group-hover:translate-x-0.5',
            isDark ? 'text-white/55 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      <ul className={cn('no-scrollbar min-h-0 flex-1 divide-y overflow-y-auto', isDark ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
        {visible.map(entry => {
          const style = kindStyle[entry.kind] ?? kindStyle.metric;
          const isLoss = entry.tone === 'loss' || (entry.format === 'money' && entry.value < 0);
          const valueClass = isLoss ? (isDark ? 'text-rose-300' : 'text-[#BE123C]') : style.text;
          return (
            <li key={entry.id}>
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  if (entry.accountId) onOpenAccount(entry.accountId);
                  else onNavigate(entry.page);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-opacity hover:opacity-85"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: style.dot }}
                  />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-[13px] font-bold', isDark ? 'text-white' : 'text-[#111315]')}>
                      {entry.label}
                    </span>
                    <span className={cn('block truncate text-[10.5px] font-medium', isDark ? 'text-white/55' : 'text-[#6C727E]')}>
                      {entry.sublabel}
                    </span>
                  </span>
                </span>
                <span
                  className={cn(
                    'shrink-0 whitespace-nowrap text-[13.5px] font-extrabold tabular-nums',
                    valueClass
                  )}
                >
                  {entry.format === 'money' ? (
                    <Amount value={eurToDisplay(entry.value)} currency={currency} tone={entry.tone} />
                  ) : entry.format === 'percent' ? (
                    `${entry.value}%`
                  ) : (
                    `${entry.value} mo`
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {remaining > 0 && (
        <div
          className={cn(
            'mt-1 flex shrink-0 items-center justify-between border-t pt-2 text-[11px] font-semibold',
            isDark ? 'border-white/[0.08] text-white/55' : 'border-black/[0.07] text-[#646A75]'
          )}
        >
          <span>+{remaining} more pinned</span>
          <span className={isDark ? 'text-white/75' : 'text-[#111315]'}>Manage</span>
        </div>
      )}
    </div>
  );
};
