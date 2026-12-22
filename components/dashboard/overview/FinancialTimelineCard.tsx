import React, { useMemo, useState } from 'react';
import type { Currency } from '../../../types';
import { parseLocalDate } from '../../../utils';
import type { TimelineDayGroup } from '../../../utils/dashboardPhase4Model';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

export type TimelineScope = 'all' | 'past' | 'today' | 'future';

export interface FinancialTimelineCardProps {
  days: TimelineDayGroup[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenTransactions: () => void;
  onOpenPlanning: () => void;
  onInspect: (scope?: TimelineScope) => void;
  size?: 's' | 'm' | 'l';
}

const formatDayPill = (date: string, bucket: TimelineDayGroup['bucket']) => {
  if (bucket === 'today') return 'Today';
  return parseLocalDate(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

const SOURCE_LABEL: Record<string, string> = {
  posted: 'Posted',
  forecast: 'Forecast',
  goal: 'Goal',
};

/** Locked Widget #8 · Financial timeline (C2 · Smoked Bronze Timeline — Dynamic Island day capsules). */
export const FinancialTimelineCard: React.FC<FinancialTimelineCardProps> = ({
  days,
  currency,
  eurToDisplay,
  onInspect,
}) => {
  const box = useWidgetBox();
  const [scope, setScope] = useState<TimelineScope>('all');
  const isNarrow = box.width > 0 && box.width < 520;
  const maxVisible = box.height > 0 ? Math.max(4, Math.floor((box.height - 84) / 48)) : 5;

  const visibleDays = useMemo(() => {
    const filtered = scope === 'all' ? days : days.filter(d => d.bucket === scope);
    return filtered.slice(0, maxVisible);
  }, [days, scope, maxVisible]);

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: '#0E0B08',
    backgroundImage:
      'radial-gradient(ellipse 70% 60% at 85% 50%, rgba(251,146,60,0.18) 0%, transparent 55%)',
    boxShadow:
      '0 22px 44px -20px rgba(0,0,0,0.75), inset 0 1px 0 rgba(253,186,116,0.16)',
  };

  if (days.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onInspect(scope)}
        aria-label="Financial timeline: no events yet"
        className="di-dark group flex h-full w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-[30px] p-6 text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        style={surfaceStyle}
      >
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-orange-200/75">
            Financial timeline
          </p>
          <p className="mt-1 text-lg font-extrabold tracking-tight text-white">
            No timeline events yet
          </p>
          <p className="mt-1 text-xs text-white/60">
            Recent posted items and upcoming scheduled movements appear here.
          </p>
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/60 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onInspect(scope)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect(scope);
        }
      }}
      aria-label="Financial timeline. Open full timeline inspector."
      className={cn(
        'di-dark group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[30px] text-left text-white transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400',
        isNarrow ? 'p-4' : 'px-6 py-5'
      )}
      style={surfaceStyle}
    >
      {/* Header + inline scope pills */}
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 sm:flex-nowrap">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-orange-200/78">
          Financial timeline
        </span>
        <div
          className="order-3 flex w-full items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.06] p-0.5 sm:order-none sm:mr-auto sm:ml-2 sm:w-auto sm:inline-flex"
          onClick={e => e.stopPropagation()}
        >
          {([
            { id: 'all', label: 'All' },
            { id: 'past', label: 'Past' },
            { id: 'today', label: 'Today' },
            { id: 'future', label: 'Future' },
          ] as const).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={e => {
                e.stopPropagation();
                setScope(opt.id);
              }}
              className={cn(
                'flex-1 cursor-pointer rounded-full px-2.5 py-0.5 text-center text-[11px] font-bold transition-colors sm:flex-none',
                scope === opt.id
                  ? 'bg-orange-300 text-[#1A120A]'
                  : 'text-white/68 hover:text-white'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 text-white/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white"
        >
          <Icon name="ChevronRight" size={16} />
        </span>
      </div>

      {/* Day Capsules */}
      {visibleDays.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-[20px] border border-white/[0.08] bg-white/[0.03] px-4 py-6 text-xs font-medium text-white/60">
          Nothing scheduled in {scope}
        </div>
      ) : (
        <ul className="no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
          {visibleDays.map(day => {
            const first = day.entries[0];
            const extraCount = Math.max(0, day.entries.length - 1);
            const isToday = day.bucket === 'today';
            const isFuture = day.bucket === 'future';
            const netVal = eurToDisplay(day.net);
            return (
              <li
                key={day.date}
                className={cn(
                  'flex shrink-0 items-center justify-between gap-3 px-4 py-2.5 transition-colors',
                  isNarrow ? 'rounded-[18px]' : 'rounded-full',
                  isToday
                    ? 'border border-emerald-400/28 bg-emerald-400/[0.16]'
                    : isFuture
                      ? 'border border-orange-300/[0.13] bg-orange-400/[0.08]'
                      : 'border border-white/[0.05] bg-white/[0.05]'
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      'shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10.5px] font-bold tabular-nums',
                      isToday
                        ? 'bg-emerald-400/28 text-emerald-100'
                        : isFuture
                          ? 'bg-orange-300/18 text-orange-100'
                          : 'bg-white/10 text-white/78'
                    )}
                  >
                    {formatDayPill(day.date, day.bucket)}
                  </span>
                  <span className="truncate text-[13px] font-bold text-white">
                    {first?.title ?? 'Movement'}
                  </span>
                  {extraCount > 0 && (
                    <span className="shrink-0 rounded-full bg-white/12 px-1.5 py-0.5 text-[10px] font-bold text-white/75 tabular-nums">
                      +{extraCount}
                    </span>
                  )}
                  {!isNarrow && first?.source && (
                    <span className="shrink-0 text-[11px] font-medium text-white/50">
                      {SOURCE_LABEL[first.source] ?? first.source}
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    'shrink-0 whitespace-nowrap text-[13px] font-extrabold tabular-nums',
                    netVal >= 0 ? 'text-emerald-300' : 'text-rose-300'
                  )}
                >
                  <Amount value={netVal} currency={currency} tone="flow" />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
