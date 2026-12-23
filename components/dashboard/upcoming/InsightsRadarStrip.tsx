import React, { useEffect, useRef, useState } from 'react';
import type { Page } from '../../../types';
import type { Insight, InsightKind } from '../../../utils/insightsModel';
import { useIsDark } from '../../../hooks/useIsDark';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

const KIND_LABEL: Record<InsightKind, string> = {
  cashFlow: 'Cash flow',
  idleCash: 'Idle cash',
  spendingAnomaly: 'Spending',
  savingsRate: 'Savings rate',
  subscriptions: 'Subscriptions',
  recordMonth: 'Record',
  incomeIncrease: 'Income',
  largePurchase: 'Large spend',
};

export interface InsightsRadarStripProps {
  insights: Insight[];
  onDismiss: (id: string) => void;
  onNavigate?: (page: Page) => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const colorForTone = (tone: Insight['tone'], kind: InsightKind, isDark: boolean) => {
  if (tone === 'attention' && kind === 'cashFlow') return isDark ? '#FB7185' : '#E11D48';
  if (tone === 'attention') return isDark ? '#FBBF24' : '#D97706';
  if (tone === 'positive') return isDark ? '#34D399' : '#059669';
  return isDark ? '#38BDF8' : '#0284C7';
};

/** Locked Coming Up #4 · Insights (Concept B · Signal Radar Strip). */
export const InsightsRadarStrip: React.FC<InsightsRadarStripProps> = ({
  insights,
  onDismiss,
  onNavigate,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 ? box.width < 680 : false;
  const [activeIdx, setActiveIdx] = useState(0);
  const [pendingDismiss, setPendingDismiss] = useState<Insight | null>(null);
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current);
    };
  }, []);

  const scheduleDismiss = (insight: Insight) => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      if (pendingDismiss) onDismiss(pendingDismiss.id);
    }
    setPendingDismiss(insight);
    dismissTimerRef.current = window.setTimeout(() => {
      onDismiss(insight.id);
      setPendingDismiss(null);
      dismissTimerRef.current = null;
    }, 4000);
  };

  const undoDismiss = () => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    setPendingDismiss(null);
  };

  const visibleInsights = pendingDismiss
    ? insights.filter(item => item.id !== pendingDismiss.id)
    : insights;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  if (pendingDismiss && visibleInsights.length === 0) {
    return (
      <section
        aria-label="Insight dismissed"
        className={cn(
          'flex h-full w-full items-center justify-between gap-4 rounded-[30px] px-6 py-4',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <p className={cn('truncate text-sm font-semibold', isDark ? 'text-white/80' : 'text-[#474D57]')}>
          Dismissed “{pendingDismiss.title}”
        </p>
        <button
          type="button"
          onClick={undoDismiss}
          className={cn(
            'shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors',
            isDark ? 'bg-white text-[#111315] hover:opacity-90' : 'bg-[#111315] text-white hover:opacity-90'
          )}
        >
          Undo
        </button>
      </section>
    );
  }

  if (visibleInsights.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Insights: all quiet"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] px-6 py-4 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-sky-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-full',
              isDark ? 'bg-emerald-400/18 text-emerald-300' : 'bg-[#D1FAE5] text-[#047857]'
            )}
          >
            <Icon name="auto_awesome" size={18} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold">All quiet — no anomalies ahead</p>
            <p className={cn('truncate text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Cash dips, spending spikes, and milestone wins appear here automatically.
            </p>
          </div>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={16} />
        </span>
      </button>
    );
  }

  const safeIdx = Math.min(activeIdx, visibleInsights.length - 1);
  const current = visibleInsights[safeIdx];
  const col = colorForTone(current.tone, current.kind, isDark);
  const kindLabel = KIND_LABEL[current.kind] ?? 'Signal';

  const controlsRow = (
    <div className="relative z-20 flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
      {pendingDismiss && (
        <button
          type="button"
          onClick={undoDismiss}
          className={cn(
            'cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold transition-colors',
            isDark ? 'bg-amber-400/20 text-amber-200 hover:bg-amber-400/30' : 'bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]'
          )}
        >
          Undo
        </button>
      )}
      {visibleInsights.length > 1 && (
        <div className={cn('inline-flex items-center gap-1 rounded-full p-0.5 sm:p-1', isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]')}>
          {visibleInsights.slice(0, 5).map((item, i) => {
            const itemCol = colorForTone(item.tone, item.kind, isDark);
            const isAct = i === safeIdx;
            const isUrgent = item.tone === 'attention';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveIdx(i)}
                aria-label={`Show insight ${i + 1}: ${item.title}${isUrgent ? ' (attention)' : ''}`}
                className={cn(
                  'relative flex size-8 cursor-pointer items-center justify-center rounded-full text-[11px] font-extrabold transition-colors sm:size-6',
                  isAct ? '' : isDark ? 'text-white/60 hover:text-white' : 'text-[#575C66] hover:text-[#111315]'
                )}
                style={
                  isAct
                    ? { backgroundColor: itemCol, color: item.tone === 'attention' ? '#1A1303' : '#FFFFFF' }
                    : undefined
                }
              >
                {i + 1}
                {!isAct && isUrgent && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0.5 top-0.5 size-1.5 rounded-full"
                    style={{ backgroundColor: itemCol }}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {current.page && onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate(current.page!)}
          className={cn(
            'inline-flex cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold transition-colors',
            isDark ? 'bg-white/[0.10] text-white hover:bg-white/[0.16]' : 'bg-[#F3F4F6] text-[#111315] hover:bg-[#E5E7EB]'
          )}
        >
          Open ›
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          scheduleDismiss(current);
          setActiveIdx(0);
        }}
        aria-label={`Dismiss ${current.title}`}
        className={cn(
          'flex size-8 cursor-pointer items-center justify-center rounded-full text-xs font-bold transition-colors sm:size-7',
          isDark ? 'bg-white/[0.08] text-white/75 hover:bg-white/[0.16] hover:text-white' : 'bg-[#F3F4F6] text-[#4C525C] hover:bg-[#E5E7EB]'
        )}
      >
        ✕
      </button>

      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none flex size-6 items-center justify-center transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none',
          isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
        )}
      >
        <Icon name="ChevronRight" size={16} />
      </span>
    </div>
  );

  return (
    <section
      aria-label={`Insights: ${current.title}.`}
      className={cn(
        'group relative flex h-full w-full overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isCompact ? 'flex-col justify-between gap-3' : 'flex-row items-center justify-between gap-5 px-6 py-4'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Insights: ${current.title}. Open insights inbox.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-sky-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {isCompact ? (
        <>
          {/* Compact Top Row: Eyebrow + Controls */}
          <div className="pointer-events-none relative z-10 flex w-full shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="di-live-dot size-2 shrink-0 rounded-full"
                style={{ backgroundColor: col, boxShadow: isDark ? `0 0 10px ${col}` : undefined }}
              />
              <span className={cn('truncate text-[11px] font-extrabold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                Insights · {kindLabel}
              </span>
            </div>
            {controlsRow}
          </div>

          {/* Compact Body: Full-width Metric + Message */}
          <div className="pointer-events-none relative z-10 flex w-full flex-1 flex-col justify-end gap-1.5">
            <div className="flex items-baseline gap-2.5">
              <span
                className="shrink-0 whitespace-nowrap tabular-nums text-[clamp(1.65rem,3vw,2.1rem)] font-extrabold leading-none tracking-tight"
                style={{ color: col }}
              >
                {current.metric || (current.kind === 'cashFlow' && current.tone === 'attention' ? 'Alert' : current.tone === 'positive' ? 'Win' : 'Watch')}
              </span>
              <p className="min-w-0 truncate text-sm font-extrabold">{current.title}</p>
            </div>
            <p className={cn('line-clamp-2 text-xs leading-relaxed', isDark ? 'text-white/65' : 'text-[#575C66]')}>
              {current.body}
            </p>
          </div>
        </>
      ) : (
        <>
          {/* Wide Left Bold Metric Beacon */}
          <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-4">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="di-live-dot size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: col, boxShadow: isDark ? `0 0 12px ${col}` : undefined }}
              />
              <div>
                <div className={cn('text-[11px] font-extrabold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                  Insights · {kindLabel}
                </div>
                <div className="whitespace-nowrap tabular-nums text-[clamp(1.25rem,2.1vw,1.625rem)] font-extrabold leading-none tracking-tight" style={{ color: col }}>
                  {current.metric || (current.kind === 'cashFlow' && current.tone === 'attention' ? 'Alert' : current.tone === 'positive' ? 'Win' : 'Watch')}
                </div>
              </div>
            </div>
            <div className={cn('h-10 w-px', isDark ? 'bg-white/12' : 'bg-black/[0.08]')} aria-hidden="true" />
          </div>

          {/* Wide Center Message */}
          <div className="pointer-events-none relative z-10 min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold">{current.title}</p>
            <p className={cn('mt-0.5 line-clamp-2 text-xs leading-relaxed', isDark ? 'text-white/65' : 'text-[#575C66]')}>
              {current.body}
            </p>
          </div>

          {controlsRow}
        </>
      )}
    </section>
  );
};
