import React from 'react';
import type { Currency } from '../../../types';
import type { HeroPart, NeedsYouItem } from '../../ui/Summaries';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

const PART_COLORS = ['#34D399', '#38BDF8', '#FBBF24', '#FB7185'] as const;

export interface OverviewNetWorthHeroProps {
  value: number;
  change: number | null;
  period: string;
  parts: HeroPart[];
  debts: number;
  currency: Currency;
  countUp?: boolean;
  onInspect: () => void;
}

/** Locked Hero NetWorthHero (Concept B · Obsidian Monarch). */
export const OverviewNetWorthHero: React.FC<OverviewNetWorthHeroProps> = ({
  value,
  change,
  period,
  parts,
  debts,
  currency,
  countUp = true,
  onInspect,
}) => {
  const absDebts = Math.abs(debts);
  const segments = [
    ...parts.map((part, idx) => ({
      label: part.label,
      value: Math.max(0, part.value),
      displayValue: part.value,
      color: PART_COLORS[idx % 3],
      isDebt: false,
    })),
    {
      label: 'Debts',
      value: absDebts,
      displayValue: absDebts > 0 ? -absDebts : 0,
      color: PART_COLORS[3],
      isDebt: true,
    },
  ];
  const barTotal = segments.reduce((sum, s) => sum + s.value, 0);
  const isUp = (change ?? 0) >= 0;

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label="Open Net worth balance sheet inspector"
      className="di-dark group flex h-full min-h-[208px] w-full cursor-pointer flex-col justify-between gap-5 overflow-hidden rounded-[30px] p-6 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 max-md:p-5"
      style={{
        backgroundColor: '#07080A',
        backgroundImage:
          'radial-gradient(ellipse 80% 65% at 15% 15%, rgba(52,211,153,0.16) 0%, #0C0F12 58%, #07080A 100%)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.12)',
      }}
    >
      <div className="flex w-full items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/60">
            Total net worth
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
            <span className="tabular-nums text-[clamp(2rem,3.6vw,2.75rem)] font-bold leading-none tracking-tight text-white">
              <Amount value={value} currency={currency} countUp={countUp} />
            </span>
            {change !== null && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold tabular-nums',
                  isUp ? 'bg-emerald-400/20 text-emerald-300' : 'bg-rose-500/22 text-rose-200'
                )}
              >
                <Icon name={isUp ? 'arrow_upward' : 'arrow_downward'} size={13} />
                <Amount value={Math.abs(change)} currency={currency} />
                <span className="font-medium opacity-85">{period}</span>
              </span>
            )}
          </div>
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/65 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </div>

      <div className="w-full space-y-3">
        {barTotal > 0 && (
          <div
            aria-hidden="true"
            className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-white/10 p-0.5"
          >
            {segments.map(seg =>
              seg.value > 0 ? (
                <span
                  key={seg.label}
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${(seg.value / barTotal) * 100}%`,
                    backgroundColor: seg.color,
                  }}
                />
              ) : null
            )}
          </div>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
          {segments.map(seg => (
            <div key={seg.label} className={cn('min-w-0', seg.value === 0 && 'opacity-50')}>
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-white/62">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate">{seg.label}</span>
              </dt>
              <dd
                className={cn(
                  'mt-0.5 text-sm font-bold tabular-nums',
                  seg.isDebt && seg.value > 0 ? 'text-rose-300' : 'text-white'
                )}
              >
                <Amount value={seg.displayValue} currency={currency} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </button>
  );
};

export interface OverviewNeedsYouProps {
  items: NeedsYouItem[];
  likelyCount: number;
  onConfirmLikely?: () => void;
  onInspect: () => void;
}

const badgeToneForItem = (id: string) => {
  if (id === 'bills') return 'bg-rose-500/22 text-rose-200';
  if (id === 'categorise') return 'bg-amber-400/22 text-amber-200';
  if (id === 'tasks') return 'bg-violet-400/22 text-violet-200';
  return 'bg-sky-400/22 text-sky-200';
};

/** Locked Hero NeedsYou (Concept A · Obsidian Triage Island). */
export const OverviewNeedsYou: React.FC<OverviewNeedsYouProps> = ({
  items,
  likelyCount,
  onConfirmLikely,
  onInspect,
}) => {
  const waiting = items.filter(item => item.count > 0);
  const totalCount = waiting.reduce((sum, item) => sum + item.count, 0);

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
      aria-label={
        totalCount > 0
          ? `Needs you, ${totalCount} items waiting. Open triage inspector.`
          : 'Needs you, all clear. Open triage inspector.'
      }
      className="di-dark group flex h-full min-h-[208px] w-full cursor-pointer flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
      style={{
        background: '#090B0E',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 rgba(255,255,255,0.1)',
      }}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider',
            totalCount > 0 ? 'text-amber-200' : 'text-emerald-300'
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2 rounded-full',
              totalCount > 0 ? 'di-live-dot bg-amber-400' : 'bg-emerald-400'
            )}
          />
          {totalCount > 0 ? `Needs you · ${totalCount}` : 'Needs you'}
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/65 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </div>

      {waiting.length === 0 ? (
        <div className="flex flex-1 flex-col justify-center py-3">
          <p className="text-2xl font-bold tracking-tight text-emerald-300">All clear</p>
          <p className="mt-1 text-xs text-white/65">
            Bills, categories and matches are up to date.
          </p>
        </div>
      ) : waiting.length === 1 ? (
        <>
          <div className="my-2 flex flex-1 flex-col justify-center">
            <span className="tabular-nums text-[42px] font-bold leading-none tracking-tight text-white">
              {waiting[0].count}
            </span>
            <p className="mt-1.5 truncate text-sm font-medium text-white/75">
              {waiting[0].label}
            </p>
          </div>
          {likelyCount > 0 && onConfirmLikely ? (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onConfirmLikely();
              }}
              className="mt-1 w-full cursor-pointer rounded-full bg-white py-2 text-center text-xs font-bold text-[#090B0E] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              Confirm {likelyCount} likely
            </button>
          ) : (
            <span className="mt-1 inline-flex w-full items-center justify-center rounded-full bg-white/12 py-2 text-xs font-bold text-white transition-colors group-hover:bg-white/18">
              Review queue ›
            </span>
          )}
        </>
      ) : (
        <>
          <ul className="my-2 w-full divide-y divide-white/[0.08] text-xs">
            {waiting.slice(0, 4).map(item => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                <span className="truncate font-medium text-white/88">{item.label}</span>
                <span
                  className={cn(
                    'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums',
                    badgeToneForItem(item.id)
                  )}
                >
                  {item.count}
                </span>
              </li>
            ))}
          </ul>
          {likelyCount > 0 && onConfirmLikely ? (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onConfirmLikely();
              }}
              className="mt-1 w-full cursor-pointer rounded-full bg-white py-2 text-center text-xs font-bold text-[#090B0E] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
            >
              Confirm {likelyCount} likely
            </button>
          ) : (
            <span className="mt-1 text-[11px] font-semibold text-white/60">
              Tap to open triage queue
            </span>
          )}
        </>
      )}
    </div>
  );
};
