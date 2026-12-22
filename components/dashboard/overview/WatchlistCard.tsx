import React from 'react';
import type { Currency, Page, WatchlistItemKind } from '../../../types';
import type { ResolvedWatchlistEntry } from '../../../utils/watchlistModel';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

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

const KIND_STYLE: Record<WatchlistItemKind, { dot: string; text: string }> = {
  metric: { dot: '#34D399', text: 'text-emerald-300' },
  goal: { dot: '#38BDF8', text: 'text-sky-300' },
  holding: { dot: '#A78BFA', text: 'text-violet-300' },
  account: { dot: '#FBBF24', text: 'text-amber-200' },
  category: { dot: '#FB7185', text: 'text-rose-300' },
};

/** Locked Widget #10 · Watchlist (A1 · Obsidian Ticker Board — Apple Stocks inspired). */
export const WatchlistCard: React.FC<WatchlistCardProps> = ({
  entries,
  currency,
  eurToDisplay,
  onPinDefaults,
  onNavigate,
  onOpenAccount,
  onInspect,
}) => {
  const box = useWidgetBox();
  const maxVisible = box.height > 0 ? Math.max(4, Math.floor((box.height - 68) / 52)) : 5;
  const visible = entries.slice(0, maxVisible);
  const remaining = Math.max(0, entries.length - visible.length);

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: '#141311',
    boxShadow: '0 22px 44px -20px rgba(0,0,0,0.8), inset 0 1px 0 rgba(255,255,255,0.1)',
  };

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
        className="di-dark group flex h-full w-full cursor-pointer flex-col justify-between gap-4 overflow-hidden rounded-[30px] p-5 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        style={surfaceStyle}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-white/55">
            Watchlist
          </span>
          <span
            aria-hidden="true"
            className="text-white/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div>
          <p className="text-lg font-extrabold tracking-tight text-white">Nothing pinned yet</p>
          <p className="mt-1 text-xs text-white/62">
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
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#0C0B09] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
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
      className="di-dark group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[30px] p-5 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
      style={surfaceStyle}
    >
      <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-white/55">
          Watchlist · {entries.length} pinned
        </span>
        <span
          aria-hidden="true"
          className="text-white/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      <ul className="no-scrollbar min-h-0 flex-1 divide-y divide-white/[0.08] overflow-y-auto">
        {visible.map(entry => {
          const style = KIND_STYLE[entry.kind] ?? KIND_STYLE.metric;
          const isLoss = entry.tone === 'loss' || (entry.format === 'money' && entry.value < 0);
          const valueClass = isLoss ? 'text-rose-300' : style.text;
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
                    <span className="block truncate text-[13px] font-bold text-white">
                      {entry.label}
                    </span>
                    <span className="block truncate text-[10.5px] font-medium text-white/55">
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
        <div className="mt-1 flex shrink-0 items-center justify-between border-t border-white/[0.08] pt-2 text-[11px] font-semibold text-white/55">
          <span>+{remaining} more pinned</span>
          <span className="text-white/75">Manage</span>
        </div>
      )}
    </div>
  );
};
