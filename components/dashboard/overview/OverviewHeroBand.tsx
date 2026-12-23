import React, { useState } from 'react';
import type { Currency } from '../../../types';
import type { HeroPart, NeedsYouItem } from '../../ui/Summaries';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useIsDark } from '../../../hooks/useIsDark';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

const DARK_PART_COLORS = ['#34D399', '#38BDF8', '#FBBF24', '#FB7185'] as const;
const LIGHT_PART_COLORS = ['#10B981', '#0EA5E9', '#F59E0B', '#F43F5E'] as const;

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

/** Locked Hero NetWorthHero (Concept B · Obsidian Monarch in dark, L2 Pure Apple Studio in light). */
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
  const isDark = useIsDark();
  const [activeSeg, setActiveSeg] = useState<string | null>(null);
  const partColors = isDark ? DARK_PART_COLORS : LIGHT_PART_COLORS;
  const absDebts = Math.abs(debts);
  const assetSegments = parts.map((part, idx) => ({
    label: part.label,
    value: Math.max(0, part.value),
    displayValue: part.value,
    color: partColors[idx % 3],
    isDebt: false,
  }));
  const debtSegment = {
    label: 'Debts',
    value: absDebts,
    displayValue: absDebts > 0 ? -absDebts : 0,
    color: partColors[3],
    isDebt: true,
  };
  const segments = [...assetSegments, debtSegment];
  const assetTotal = assetSegments.reduce((sum, s) => sum + s.value, 0);
  const debtRatio = assetTotal > 0 ? Math.round((absDebts / assetTotal) * 100) : 0;
  const isUp = (change ?? 0) >= 0;

  return (
    <section
      aria-label="Total net worth."
      className={cn(
        'group relative flex h-full min-h-[208px] w-full flex-col justify-between gap-5 overflow-hidden rounded-[30px] p-6 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] motion-reduce:transition-none motion-reduce:transform-none max-md:p-5',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={
        isDark
          ? {
              backgroundColor: '#07080A',
              backgroundImage:
                'radial-gradient(ellipse 80% 65% at 15% 15%, rgba(52,211,153,0.16) 0%, #0C0F12 58%, #07080A 100%)',
              boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.12)',
            }
          : LIGHT_APPLE_SURFACE
      }
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Open Net worth balance sheet inspector"
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      <div className="pointer-events-none relative z-10 flex w-full items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Total net worth
            </span>
            {assetTotal > 0 && absDebts > 0 && (
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums', isDark ? 'bg-white/[0.08] text-white/70' : 'bg-black/[0.05] text-[#575C66]')}>
                {debtRatio}% debt / assets
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
            <span className={cn('tabular-nums text-[clamp(2rem,3.6vw,2.75rem)] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#111315]')}>
              <Amount value={value} currency={currency} countUp={countUp} />
            </span>
            {change !== null && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold tabular-nums',
                  isDark
                    ? isUp
                      ? 'bg-emerald-400/20 text-emerald-300'
                      : 'bg-rose-500/22 text-rose-200'
                    : isUp
                      ? 'bg-[#D1FAE5] text-[#047857]'
                      : 'bg-[#FFE4E6] text-[#BE123C]'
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
          className={cn(
            'shrink-0 transition-all duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
            isDark ? 'text-white/65 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </div>

      <div className="pointer-events-none relative z-10 w-full space-y-3">
        {(assetTotal > 0 || absDebts > 0) && (
          <div
            className="flex w-full items-center gap-2"
            onPointerLeave={() => setActiveSeg(null)}
          >
            {/* Solid Asset composition bar */}
            {assetTotal > 0 && (
              <div
                aria-hidden="true"
                className={cn(
                  'pointer-events-auto flex h-2.5 min-w-0 flex-1 gap-1 overflow-hidden rounded-full p-0.5',
                  isDark ? 'bg-white/10' : 'bg-black/[0.06]'
                )}
              >
                {assetSegments.map(seg =>
                  seg.value > 0 ? (
                    <span
                      key={seg.label}
                      onPointerEnter={() => setActiveSeg(seg.label)}
                      className={cn(
                        'h-full rounded-full transition-all duration-300 motion-reduce:transition-none',
                        activeSeg && activeSeg !== seg.label && 'opacity-35'
                      )}
                      style={{
                        width: `${(seg.value / assetTotal) * 100}%`,
                        backgroundColor: seg.color,
                      }}
                    />
                  ) : null
                )}
              </div>
            )}
            {/* Distinct Debt counterweight (striped/hatched, separated by divider) */}
            {absDebts > 0 && (
              <>
                {assetTotal > 0 && (
                  <span aria-hidden="true" className={cn('h-3.5 w-px shrink-0', isDark ? 'bg-white/20' : 'bg-black/15')} />
                )}
                <div
                  aria-hidden="true"
                  onPointerEnter={() => setActiveSeg(debtSegment.label)}
                  className={cn(
                    'pointer-events-auto h-2.5 shrink-0 overflow-hidden rounded-full p-0.5 transition-opacity duration-200 motion-reduce:transition-none',
                    isDark ? 'bg-rose-500/16' : 'bg-[#FFE4E6]',
                    activeSeg && activeSeg !== debtSegment.label && 'opacity-35'
                  )}
                  style={{
                    width: assetTotal > 0 ? `${Math.max(12, Math.min(36, debtRatio * 0.45))}%` : '100%',
                  }}
                >
                  <span
                    className="block h-full w-full rounded-full"
                    style={{
                      backgroundImage: `repeating-linear-gradient(-45deg, ${debtSegment.color}, ${debtSegment.color} 4px, transparent 4px, transparent 7px)`,
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
          {segments.map(seg => {
            const sharePct = assetTotal > 0 ? Math.round((seg.value / assetTotal) * 100) : 0;
            const isDim = activeSeg !== null && activeSeg !== seg.label;
            return (
              <div
                key={seg.label}
                onPointerEnter={() => seg.value > 0 && setActiveSeg(seg.label)}
                onPointerLeave={() => setActiveSeg(null)}
                className={cn(
                  'pointer-events-auto min-w-0 transition-opacity duration-200 motion-reduce:transition-none',
                  seg.value === 0 ? 'opacity-50' : isDim && 'opacity-40'
                )}
              >
                <dt className={cn('flex items-center justify-between gap-1.5 text-[11px] font-medium', isDark ? 'text-white/62' : 'text-[#646A75]')}>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: seg.isDebt ? undefined : seg.color,
                        backgroundImage: seg.isDebt
                          ? `repeating-linear-gradient(-45deg, ${seg.color}, ${seg.color} 2px, transparent 2px, transparent 4px)`
                          : undefined,
                      }}
                    />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  {seg.value > 0 && assetTotal > 0 && (
                    <span className={cn('shrink-0 tabular-nums text-[11px]', isDark ? 'text-white/60' : 'text-[#575C66]')}>
                      {sharePct}%
                    </span>
                  )}
                </dt>
                <dd
                  className={cn(
                    'mt-0.5 text-sm font-bold tabular-nums',
                    seg.isDebt && seg.value > 0
                      ? isDark
                        ? 'text-rose-300'
                        : 'text-[#BE123C]'
                      : isDark
                        ? 'text-white'
                        : 'text-[#111315]'
                  )}
                >
                  <Amount value={seg.displayValue} currency={currency} />
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
    </section>
  );
};

export interface OverviewNeedsYouProps {
  items: NeedsYouItem[];
  likelyCount: number;
  onConfirmLikely?: () => void;
  onInspect: () => void;
}

const badgeToneForItem = (id: string, isDark: boolean) => {
  if (isDark) {
    if (id === 'bills') return 'bg-rose-500/22 text-rose-200';
    if (id === 'categorise') return 'bg-amber-400/22 text-amber-200';
    if (id === 'tasks') return 'bg-violet-400/22 text-violet-200';
    return 'bg-sky-400/22 text-sky-200';
  }
  if (id === 'bills') return 'bg-[#FFE4E6] text-[#BE123C]';
  if (id === 'categorise') return 'bg-[#FEF3C7] text-[#B45309]';
  if (id === 'tasks') return 'bg-[#EDE9FE] text-[#6D28D9]';
  return 'bg-[#E0F2FE] text-[#0369A1]';
};

const URGENCY_RANK: Record<string, number> = {
  bills: 0,
  matches: 1,
  tasks: 2,
  categorise: 3,
};

/** Locked Hero NeedsYou (Concept A · Obsidian Triage Island in dark, L2 Pure Apple Studio in light). */
export const OverviewNeedsYou: React.FC<OverviewNeedsYouProps> = ({
  items,
  likelyCount,
  onConfirmLikely,
  onInspect,
}) => {
  const isDark = useIsDark();
  const waiting = items
    .filter(item => item.count > 0)
    .sort((a, b) => (URGENCY_RANK[a.id] ?? 9) - (URGENCY_RANK[b.id] ?? 9));
  const totalCount = waiting.reduce((sum, item) => sum + item.count, 0);

  return (
    <section
      aria-label={
        totalCount > 0
          ? `Needs you, ${totalCount} items waiting.`
          : 'Needs you, all clear.'
      }
      className={cn(
        'group relative flex h-full min-h-[208px] w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={
        isDark
          ? {
              background: '#090B0E',
              boxShadow: '0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 rgba(255,255,255,0.1)',
            }
          : LIGHT_APPLE_SURFACE
      }
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={
          totalCount > 0
            ? `Needs you, ${totalCount} items waiting. Open triage inspector.`
            : 'Needs you, all clear. Open triage inspector.'
        }
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-amber-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      <div className="pointer-events-none relative z-10 flex w-full items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider',
            totalCount > 0
              ? isDark
                ? 'text-amber-200'
                : 'text-[#B45309]'
              : isDark
                ? 'text-emerald-300'
                : 'text-[#047857]'
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2 rounded-full',
              totalCount > 0
                ? isDark
                  ? 'di-live-dot bg-amber-400'
                  : 'di-live-dot bg-[#F59E0B]'
                : isDark
                  ? 'bg-emerald-400'
                  : 'bg-[#10B981]'
            )}
          />
          {totalCount > 0 ? `Needs you · ${totalCount}` : 'Needs you'}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-all duration-200 group-hover:translate-x-0.5',
            isDark ? 'text-white/65 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
          )}
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </div>

      {waiting.length === 0 ? (
        <div className="pointer-events-none relative z-10 flex flex-1 flex-col justify-center py-3">
          <p className={cn('text-2xl font-bold tracking-tight', isDark ? 'text-emerald-300' : 'text-[#047857]')}>
            All clear
          </p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/65' : 'text-[#646A75]')}>
            Bills, categories and matches are up to date.
          </p>
        </div>
      ) : waiting.length === 1 ? (
        <>
          <div className="pointer-events-none relative z-10 my-2 flex flex-1 flex-col justify-center">
            <span className={cn('tabular-nums text-[42px] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#111315]')}>
              {waiting[0].count}
            </span>
            <p className={cn('mt-1.5 truncate text-sm font-medium', isDark ? 'text-white/75' : 'text-[#575C66]')}>
              {waiting[0].label}
            </p>
          </div>
          {likelyCount > 0 && onConfirmLikely ? (
            <button
              type="button"
              onClick={onConfirmLikely}
              className={cn(
                'relative z-20 mt-1 w-full cursor-pointer rounded-full py-2 text-center text-xs font-bold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2',
                isDark ? 'bg-white text-[#090B0E] focus-visible:outline-amber-300' : 'bg-[#111315] text-white focus-visible:outline-[#111315]'
              )}
            >
              Confirm {likelyCount} likely
            </button>
          ) : (
            <span
              className={cn(
                'pointer-events-none relative z-10 mt-1 inline-flex w-full items-center justify-center rounded-full py-2 text-xs font-bold transition-colors',
                isDark ? 'bg-white/12 text-white group-hover:bg-white/18' : 'bg-[#111315] text-white group-hover:opacity-92'
              )}
            >
              Review queue ›
            </span>
          )}
        </>
      ) : (
        <>
          <ul className={cn('relative z-20 my-2 w-full divide-y text-xs', isDark ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
            {waiting.slice(0, 4).map(item => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => (item.onOpen ? item.onOpen() : onInspect())}
                  className={cn(
                    'group/row flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg py-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-1px]',
                    item.id === 'bills' && (isDark ? 'border-l-2 border-rose-400 pl-2' : 'border-l-2 border-[#E11D48] pl-2'),
                    isDark ? 'hover:bg-white/[0.06] focus-visible:outline-amber-300' : 'hover:bg-black/[0.04] focus-visible:outline-[#111315]'
                  )}
                >
                  <span className={cn('truncate font-medium', isDark ? 'text-white/90' : 'text-[#111315]')}>
                    {item.label}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums',
                        badgeToneForItem(item.id, isDark)
                      )}
                    >
                      {item.count}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'transition-transform group-hover/row:translate-x-0.5 motion-reduce:transition-none',
                        isDark ? 'text-white/55 group-hover/row:text-white' : 'text-[#8A909B] group-hover/row:text-[#111315]'
                      )}
                    >
                      <Icon name="ChevronRight" size={14} />
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {likelyCount > 0 && onConfirmLikely ? (
            <button
              type="button"
              onClick={onConfirmLikely}
              className={cn(
                'relative z-20 mt-1 w-full cursor-pointer rounded-full py-2 text-center text-xs font-bold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2',
                isDark ? 'bg-white text-[#090B0E] focus-visible:outline-amber-300' : 'bg-[#111315] text-white focus-visible:outline-[#111315]'
              )}
            >
              Confirm {likelyCount} likely
            </button>
          ) : (
            <span className={cn('pointer-events-none relative z-10 mt-1 text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Tap to open triage queue
            </span>
          )}
        </>
      )}
    </section>
  );
};
