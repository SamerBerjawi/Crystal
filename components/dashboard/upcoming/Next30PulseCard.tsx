import React, { useMemo, useState } from 'react';
import type { Currency } from '../../../types';
import type { HorizonNext30 } from '../../CashHorizonWidget';
import { currencySign, parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

export interface Next30PulseCardProps {
  next30: HorizonNext30;
  forecasts: { period: string; lowestBalance: number; date: string }[];
  currency: Currency;
  toDisplay: (eur: number) => number;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

interface PulseSlot {
  date: string;
  label: string;
  value: number;
  isLowest: boolean;
}

const shortDay = (iso: string) => {
  const d = parseLocalDate(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

const zoneColor = (val: number, buffer: number, isDark: boolean) => {
  const ref = buffer > 0 ? buffer : 1000;
  if (val < 0 || val < ref * 0.75) return isDark ? '#FB7185' : '#E11D48';
  if (val < ref * 1.15) return isDark ? '#FBBF24' : '#D97706';
  if (val < ref * 2.2) return isDark ? '#38BDF8' : '#0284C7';
  return isDark ? '#34D399' : '#059669';
};

/** Locked Coming Up #2 · Next 30 days (Concept A · Pressure Pulse Meter). */
export const Next30PulseCard: React.FC<Next30PulseCardProps> = ({
  next30,
  currency,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { coverage, days, expectedIn, goingOut, lowest, buffer } = next30;

  const isCompact = box.width > 0 && box.width < 320;
  const underBuffer = !coverage && !!lowest && buffer > 0 && lowest.value < buffer;
  const isNegative = !!lowest && lowest.value < 0;
  const bufferGap = underBuffer && lowest ? buffer - lowest.value : 0;

  const { slots, lowestSlotIdx, maxAbs } = useMemo(() => {
    if (days.length === 0) return { slots: [] as PulseSlot[], lowestSlotIdx: 0, maxAbs: 100 };
    const slotCount = Math.min(15, days.length);
    const out: PulseSlot[] = [];
    let lowIdx = 0;

    for (let i = 0; i < slotCount; i++) {
      const start = Math.floor((i * days.length) / slotCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * days.length) / slotCount));
      const slice = days.slice(start, end);
      // Aggregate by MINIMUM balance in each bucket so no secondary dip is ever masked
      let chosen = slice[0];
      for (const d of slice) {
        if (d.total < chosen.total) chosen = d;
      }
      if (lowest) {
        const hit = slice.find(d => d.date === lowest.date);
        if (hit) {
          chosen = hit;
          lowIdx = i;
        }
      }
      out.push({
        date: chosen.date,
        label: shortDay(chosen.date),
        value: chosen.total,
        isLowest: !!lowest && chosen.date === lowest.date,
      });
    }

    if (!out.some(s => s.isLowest)) {
      let minI = 0;
      for (let i = 1; i < out.length; i++) {
        if (out[i].value < out[minI].value) minI = i;
      }
      out[minI].isLowest = true;
      lowIdx = minI;
    }

    const maxV = Math.max(100, buffer * 1.15, ...out.map(s => Math.max(0, s.value)));
    return { slots: out, lowestSlotIdx: lowIdx, maxAbs: maxV };
  }, [days, lowest, buffer]);

  const activeIdx = hoverIdx !== null && slots[hoverIdx] ? hoverIdx : lowestSlotIdx;
  const activeSlot = slots[activeIdx] ?? null;

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        backgroundImage: `radial-gradient(ellipse 75% 65% at 50% 68%, ${
          isNegative || underBuffer ? 'rgba(244,63,94,0.16)' : 'rgba(56,189,248,0.10)'
        } 0%, #09090B 66%)`,
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  if (slots.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Next 30 days: no forecast data"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-5 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-pink-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex w-full items-center justify-between">
          <span className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>Next 30 days</span>
          <span aria-hidden="true" className={isDark ? 'text-white/60' : 'text-[#8A909B]'}><Icon name="ChevronRight" size={16} /></span>
        </div>
        <p className={cn('text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>No upcoming forecast data yet.</p>
      </button>
    );
  }

  const bufferLinePct = buffer > 0 ? Math.max(12, Math.min(86, Math.round((buffer / maxAbs) * 86))) : null;
  const statusAlert = isNegative || underBuffer;
  const pulseH = box.height > 0 ? Math.max(72, Math.min(124, Math.round(box.height * 0.36))) : 98;

  const activeSrText = activeSlot
    ? `${activeSlot.label}: ${Math.round(activeSlot.value)} ${currency}${buffer > 0 && activeSlot.value < buffer ? ', below buffer' : ''}`
    : '';

  const handlePulsePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (slots.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.floor(rel * slots.length);
    if (idx !== hoverIdx) setHoverIdx(idx);
  };

  const handlePulseKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (slots.length === 0) return;
    const base = hoverIdx ?? lowestSlotIdx;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx(Math.min(slots.length - 1, base + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx(Math.max(0, base - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHoverIdx(slots.length - 1);
    } else if (e.key === 'Escape') {
      setHoverIdx(null);
    }
  };

  return (
    <section
      aria-label="Next 30 days cash pulse."
      className={cn(
        'group relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Next 30 days cash pulse. Open forecast inspector."
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-pink-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Top Status & Hero Readout */}
      <div className="pointer-events-none relative z-10 flex w-full shrink-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Next 30 days
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
                statusAlert
                  ? isDark
                    ? 'bg-rose-500/24 text-rose-200'
                    : 'bg-[#FFE4E6] text-[#BE123C]'
                  : isDark
                    ? 'bg-emerald-400/20 text-emerald-200'
                    : 'bg-[#D1FAE5] text-[#047857]'
              )}
            >
              <span
                aria-hidden="true"
                className="di-live-dot size-1.5 rounded-full"
                style={{
                  backgroundColor: statusAlert
                    ? isDark
                      ? '#FB7185'
                      : '#E11D48'
                    : isDark
                      ? '#34D399'
                      : '#059669',
                }}
              />
              {isNegative ? (
                <span>Below {currencySign(currency)}0 · {lowest ? shortDay(lowest.date) : ''}</span>
              ) : underBuffer ? (
                <span>
                  <Amount value={bufferGap} currency={currency} /> under buffer
                </span>
              ) : (
                <span>Low · {lowest ? shortDay(lowest.date) : '—'}</span>
              )}
            </span>
          </div>
          <div className="mt-2 whitespace-nowrap tabular-nums text-[clamp(1.55rem,2.6vw,2.1rem)] font-extrabold leading-none tracking-tight">
            <Amount value={lowest?.value ?? 0} currency={currency} tone={isNegative ? 'loss' : 'plain'} />
          </div>
          <div className={cn('mt-1 text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Lowest projected balance
          </div>
        </div>
        <div className={cn('flex shrink-0 items-center gap-0.5 text-xs font-bold', isDark ? 'text-white/60' : 'text-[#646A75]')}>
          <span>30d</span>
          <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'group-hover:text-white' : 'group-hover:text-[#111315]')}>
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Seismic Dot-Capped Pulse Bars */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Next 30 days balance pulse"
        aria-valuemin={1}
        aria-valuemax={slots.length}
        aria-valuenow={activeIdx + 1}
        aria-valuetext={activeSrText}
        className={cn(
          'relative z-20 my-3 flex w-full touch-pan-y items-end gap-[5px] rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'focus-visible:outline-pink-400' : 'focus-visible:outline-[#111315]'
        )}
        style={{ height: pulseH }}
        onPointerMove={handlePulsePointer}
        onPointerDown={handlePulsePointer}
        onPointerLeave={() => setHoverIdx(null)}
        onBlur={() => setHoverIdx(null)}
        onClick={onInspect}
        onKeyDown={handlePulseKey}
      >
        <span className="sr-only" aria-live="polite">{hoverIdx !== null ? activeSrText : ''}</span>
        {/* Floating scrub tooltip anchored above the active pulse bar */}
        {hoverIdx !== null && activeSlot && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute -top-7 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums shadow-lg',
              isDark ? 'border-white/15 bg-[#18181B]/95 text-white' : 'border-black/10 bg-[#111315]/95 text-white'
            )}
            style={{ left: `${Math.min(84, Math.max(16, ((hoverIdx + 0.5) / slots.length) * 100))}%` }}
          >
            <span className="opacity-75">{activeSlot.label}</span>
            <span className="mx-1.5 opacity-45">·</span>
            <Amount value={activeSlot.value} currency={currency} />
          </div>
        )}
        {bufferLinePct !== null && (
          <div
            aria-hidden="true"
            className={cn('pointer-events-none absolute inset-x-0 border-t border-dashed', isDark ? 'border-white/24' : 'border-black/20')}
            style={{ bottom: `${bufferLinePct}%` }}
          >
            <span className={cn('absolute right-0 -top-4 text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#575C66]')}>
              Buffer
            </span>
          </div>
        )}

        {slots.map((slot, i) => {
          const ratio = Math.max(0, slot.value) / maxAbs;
          const pct = Math.max(16, Math.min(84, Math.round(ratio * 84)));
          const col = zoneColor(slot.value, buffer, isDark);
          const isHot = i === activeIdx;
          const belowBuf = buffer > 0 && slot.value < buffer;
          return (
            <div
              key={`${slot.date}-${i}`}
              className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
              onMouseEnter={() => setHoverIdx(i)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'shrink-0 rounded-full transition-all duration-200 motion-reduce:transition-none',
                  belowBuf ? 'size-2.5 border-2 bg-transparent' : 'size-2',
                  slot.isLowest && 'di-live-dot'
                )}
                style={{
                  backgroundColor: belowBuf ? 'transparent' : col,
                  borderColor: belowBuf ? col : undefined,
                  opacity: isHot ? 1 : 0.82,
                  boxShadow: isDark && isHot ? `0 0 10px ${col}` : undefined,
                }}
              />
              <div
                className={cn('w-full max-w-[10px] rounded-full transition-all duration-200 motion-reduce:transition-none', isHot && 'scale-y-[1.06]')}
                style={{
                  height: `${pct}%`,
                  background: isHot ? col : `linear-gradient(180deg, ${col} 0%, ${col}55 100%)`,
                  border: belowBuf ? `1.5px dashed ${col}` : undefined,
                  opacity: isHot ? 1 : 0.8,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Quiet Time Axis Ticks */}
      <div className={cn('pointer-events-none relative z-10 -mt-1.5 mb-2 flex items-center justify-between text-[11px] font-semibold tabular-nums', isDark ? 'text-white/60' : 'text-[#646A75]')}>
        <span>Today</span>
        <span>+15d</span>
        <span>+30d</span>
      </div>

      {/* Compact In / Out Strip */}
      <div
        className={cn(
          'pointer-events-none relative z-10 flex shrink-0 items-center justify-between gap-2 border-t pt-2.5 text-xs font-bold tabular-nums',
          isDark ? 'border-white/[0.09]' : 'border-black/[0.07]'
        )}
      >
        <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', isDark ? 'text-emerald-300' : 'text-[#047857]')}>
          <Icon name="arrow_downward" size={12} />
          <span className="opacity-80">{isCompact ? 'In' : 'Expected in'}</span>
          <Amount value={expectedIn} currency={currency} />
        </span>
        {box.width >= 460 && coverage && (
          <span className={cn('truncate text-[11px] font-semibold', isDark ? 'text-amber-300' : 'text-[#B45309]')}>
            Partial data
          </span>
        )}
        <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', isDark ? 'text-rose-300' : 'text-[#BE123C]')}>
          <Icon name="arrow_upward" size={12} />
          <span className="opacity-80">{isCompact ? 'Out' : 'Going out'}</span>
          <Amount value={goingOut} currency={currency} />
        </span>
      </div>
    </section>
  );
};
