import React, { useContext, useMemo, useRef, useState } from 'react';
import type { Currency, Transaction } from '../../../types';
import type { SafeToSpend } from '../../../utils/safeToSpend';
import { convertToMain, parseLocalDate, toLocalISOString } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount, PrivacyContext } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';
import { haptics } from '../../../utils/haptics';

export interface SafeToSpendCardProps {
  data: SafeToSpend;
  currency: Currency;
  toDisplay: (eur: number) => number;
  transactions?: Transaction[];
  countUp?: boolean;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

type Mood = 'empty' | 'over' | 'tight' | 'healthy';

interface DayTick {
  key: string;
  label: string;
  type: 'past' | 'today' | 'future' | 'bill' | 'majorBill' | 'payday';
  heightPct: number;
  readoutTitle: string;
  readoutAmount: number | null;
  readoutNote: string;
}

const DARK_MOOD_THEME: Record<
  Mood,
  {
    bgColor: string;
    bg: string;
    rim: string;
    accent: string;
    accent2: string;
    dot: string;
    pillBg: string;
    pillText: string;
    billColor: string;
    majorColor: string;
  }
> = {
  empty: {
    bgColor: '#0B0D11',
    bg: 'linear-gradient(145deg, #1E232B 0%, #13171D 60%, #0B0D11 100%)',
    rim: 'rgba(255,255,255,0.12)',
    accent: '#94A3B8',
    accent2: '#CBD5E1',
    dot: '#94A3B8',
    pillBg: 'rgba(148,163,184,0.18)',
    pillText: '#E2E8F0',
    billColor: '#38BDF8',
    majorColor: '#FCD34D',
  },
  over: {
    bgColor: '#0A080A',
    bg: 'radial-gradient(ellipse 85% 65% at 50% 52%, rgba(255,75,102,0.34) 0%, rgba(76,12,28,0.52) 42%, #0A080A 80%)',
    rim: 'rgba(255,150,170,0.22)',
    accent: '#FF5C72',
    accent2: '#FF8A5B',
    dot: '#FF5C72',
    pillBg: 'rgba(255,92,114,0.22)',
    pillText: '#FFD1DA',
    billColor: '#60A5FA',
    majorColor: '#FCD34D',
  },
  tight: {
    bgColor: '#0B0907',
    bg: 'radial-gradient(ellipse 85% 65% at 50% 52%, rgba(245,158,11,0.32) 0%, rgba(78,44,6,0.52) 42%, #0B0907 80%)',
    rim: 'rgba(253,224,71,0.2)',
    accent: '#FBBF24',
    accent2: '#FB923C',
    dot: '#FBBF24',
    pillBg: 'rgba(251,191,36,0.22)',
    pillText: '#FEF08A',
    billColor: '#38BDF8',
    majorColor: '#FDE68A',
  },
  healthy: {
    bgColor: '#070B0B',
    bg: 'radial-gradient(ellipse 85% 65% at 50% 52%, rgba(16,185,129,0.34) 0%, rgba(10,58,49,0.52) 42%, #070B0B 80%)',
    rim: 'rgba(110,231,183,0.22)',
    accent: '#34D399',
    accent2: '#2DD4BF',
    dot: '#34D399',
    pillBg: 'rgba(52,211,153,0.2)',
    pillText: '#A7F3D0',
    billColor: '#38BDF8',
    majorColor: '#FCD34D',
  },
};

const LIGHT_MOOD_THEME: Record<
  Mood,
  {
    accent: string;
    accent2: string;
    dot: string;
    pillBg: string;
    pillText: string;
    billColor: string;
    majorColor: string;
  }
> = {
  empty: {
    accent: '#64748B',
    accent2: '#94A3B8',
    dot: '#64748B',
    pillBg: 'rgba(15,23,42,0.06)',
    pillText: '#474D57',
    billColor: '#0284C7',
    majorColor: '#FBBF24',
  },
  over: {
    accent: '#F43F5E',
    accent2: 'rgba(244,63,94,0.38)',
    dot: '#E11D48',
    pillBg: '#FFE4E6',
    pillText: '#BE123C',
    billColor: '#0284C7',
    majorColor: '#FBBF24',
  },
  tight: {
    accent: '#F59E0B',
    accent2: '#FB923C',
    dot: '#D97706',
    pillBg: '#FEF3C7',
    pillText: '#B45309',
    billColor: '#0284C7',
    majorColor: '#F59E0B',
  },
  healthy: {
    accent: '#10B981',
    accent2: '#34D399',
    dot: '#059669',
    pillBg: '#D1FAE5',
    pillText: '#047857',
    billColor: '#0284C7',
    majorColor: '#FBBF24',
  },
};

const shortDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const shortIso = (iso: string) => shortDay(parseLocalDate(iso));

/** Locked Widget #1 · Safe to spend (A2·2 · Ambient Aurora Depth in dark, L2 Pure Apple Studio in light). */
export const SafeToSpendCard: React.FC<SafeToSpendCardProps> = ({
  data,
  currency,
  toDisplay,
  transactions = [],
  countUp = true,
  onInspect,
  size = 's',
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isPrivate = useContext(PrivacyContext);
  const scrubRef = useRef({ startX: 0, didScrub: false });
  const lastTouchIdxRef = useRef<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const mood: Mood = !data.accounts.length
    ? 'empty'
    : data.amount < 0
      ? 'over'
      : data.perDay < 25 || (data.cash > 0 && data.amount / data.cash < 0.16)
        ? 'tight'
        : 'healthy';

  const darkTheme = DARK_MOOD_THEME[mood];
  const theme = isDark ? darkTheme : LIGHT_MOOD_THEME[mood];
  const isWide = box.width > 0 ? box.width >= 480 : size === 'l';
  const isCompact = box.width > 0 ? box.width < 260 || box.height < 210 : false;
  const isVeryCompact = box.width > 0 && box.width < 220;
  const untilLabel = data.until ? shortIso(data.until) : '—';
  const untilReason = data.untilReason === 'income' ? 'Salary' : 'Month end';

  const ticks = useMemo<DayTick[]>(() => {
    if (mood === 'empty') return [];
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const spendByDate = new Map<string, number>();
    const accountIds = new Set(data.accounts.map(a => a.id));
    for (const tx of transactions) {
      if (tx.amount >= 0 || tx.transferId || !accountIds.has(tx.accountId)) continue;
      const key = tx.date.slice(0, 10);
      spendByDate.set(key, (spendByDate.get(key) ?? 0) + Math.abs(convertToMain(tx.amount, tx.currency)));
    }

    const totalPast = 3;
    const futureSlots = 11;
    const totalSlots = totalPast + 1 + futureSlots;
    const billMax = data.payments.reduce((m, p) => Math.max(m, p.amount), 0);
    const billsBySlot = new Map<number, { total: number; desc: string; major: boolean; date: string }>();

    for (const p of data.payments) {
      const pDate = parseLocalDate(p.date);
      const diffDays = Math.max(0, Math.round((pDate.getTime() - today.getTime()) / 86_400_000));
      const rel = data.daysLeft > 0 ? diffDays / data.daysLeft : 0;
      const slot = Math.min(totalPast + futureSlots - 1, totalPast + 1 + Math.round(rel * (futureSlots - 2)));
      const prev = billsBySlot.get(slot);
      const total = (prev?.total ?? 0) + p.amount;
      billsBySlot.set(slot, {
        total,
        desc: prev ? `${prev.desc} +1` : p.description,
        major: (prev?.major ?? false) || (billMax > 0 && p.amount >= Math.max(250, billMax * 0.6)),
        date: p.date,
      });
    }

    const pastValues = [-3, -2, -1].map(offset => {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      return { date: d, spent: spendByDate.get(toLocalISOString(d)) ?? 0 };
    });
    const maxPast = Math.max(100, ...pastValues.map(v => v.spent));

    let running = Math.max(0, data.cash - data.cushion);
    const maxHeadroom = Math.max(1, running);

    const out: DayTick[] = [];
    for (let i = 0; i < totalSlots; i++) {
      if (i < totalPast) {
        const pv = pastValues[i];
        out.push({
          key: `p-${i}`,
          label: shortDay(pv.date),
          type: 'past',
          heightPct: Math.max(0.24, Math.min(0.84, pv.spent > 0 ? pv.spent / maxPast : 0.24)),
          readoutTitle: `${shortDay(pv.date)} · Past`,
          readoutAmount: pv.spent > 0 ? toDisplay(pv.spent) : null,
          readoutNote: pv.spent > 0 ? 'spent' : 'quiet day',
        });
      } else if (i === totalPast) {
        out.push({
          key: 'today',
          label: 'Today',
          type: 'today',
          heightPct: mood === 'over' ? 0.56 : 0.92,
          readoutTitle: 'Today',
          readoutAmount: mood === 'over' ? toDisplay(data.amount) : toDisplay(data.perDay),
          readoutNote: mood === 'over' ? 'shortfall' : '/ day',
        });
      } else if (i === totalSlots - 1) {
        out.push({
          key: 'end',
          label: untilLabel,
          type: 'payday',
          heightPct: 0.88,
          readoutTitle: `${untilReason} · ${untilLabel}`,
          readoutAmount: null,
          readoutNote: data.untilReason === 'income' ? 'resets runway' : 'month end',
        });
      } else {
        const bill = billsBySlot.get(i);
        if (bill) running = Math.max(0, running - bill.total);
        const stepRatio = Math.max(0.28, running / maxHeadroom);
        const approxDate = new Date(today);
        const dayOffset = Math.max(1, Math.round(((i - totalPast) / futureSlots) * data.daysLeft));
        approxDate.setDate(today.getDate() + dayOffset);

        if (bill) {
          out.push({
            key: `b-${i}`,
            label: shortIso(bill.date),
            type: bill.major ? 'majorBill' : 'bill',
            heightPct: bill.major ? 1 : 0.86,
            readoutTitle: `${shortIso(bill.date)} · ${bill.desc}`,
            readoutAmount: toDisplay(-bill.total),
            readoutNote: '',
          });
        } else {
          out.push({
            key: `f-${i}`,
            label: shortDay(approxDate),
            type: 'future',
            heightPct:
              mood === 'over'
                ? Math.max(0.36, 0.58 - (i - totalPast) * 0.022)
                : Math.max(0.28, Math.min(0.88, stepRatio * 0.84 - (i - totalPast) * 0.015)),
            readoutTitle: shortDay(approxDate),
            readoutAmount: mood === 'over' ? null : toDisplay(Math.max(0, running)),
            readoutNote: mood === 'over' ? 'over budget' : 'after bills',
          });
        }
      }
    }
    return out;
  }, [data, mood, transactions, toDisplay, untilLabel, untilReason]);

  const visibleTicks = isCompact ? ticks.filter((_, i) => i === 0 || i === 3 || i === ticks.length - 1 || i % 2 === 1) : ticks;
  const activeTick = hoverIdx !== null ? visibleTicks[hoverIdx] : null;
  const todaySlotIdx = visibleTicks.findIndex(t => t.type === 'today');
  const todayLeftPct =
    todaySlotIdx >= 0 && visibleTicks.length > 0 ? ((todaySlotIdx + 0.5) / visibleTicks.length) * 100 : 25;
  const showTodayFooterLabel = todayLeftPct >= 18 && todayLeftPct <= 82;

  const barMaxHeight =
    box.height > 0
      ? Math.max(46, Math.min(136, Math.round(box.height * (isWide ? 0.38 : 0.36))))
      : isWide
        ? 82
        : isCompact
          ? 46
          : 64;

  const cardSurfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: darkTheme.bgColor,
        backgroundImage: darkTheme.bg,
        boxShadow: `0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 ${darkTheme.rim}`,
      }
    : LIGHT_APPLE_SURFACE;

  if (mood === 'empty') {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Safe to spend: no spending account linked"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-5 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-white/80' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={cardSurfaceStyle}
      >
        <div className="flex w-full items-center justify-between">
          <span
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              isDark ? 'bg-white/12 text-white/85' : 'bg-black/[0.06] text-[#474D57]'
            )}
          >
            Safe to spend
          </span>
          <span
            aria-hidden="true"
            className={cn('transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/65' : 'text-[#8A909B]')}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-base font-bold tracking-tight">No spending account yet</p>
          <p className={cn('text-xs', isDark ? 'text-white/68' : 'text-[#646A75]')}>
            Add a checking or cash account to track your daily runway.
          </p>
        </div>
        <span
          className={cn(
            'self-start rounded-full px-3.5 py-1.5 text-xs font-bold',
            isDark ? 'bg-white text-[#0D1012]' : 'bg-[#111315] text-white'
          )}
        >
          Set up ›
        </span>
      </button>
    );
  }

  const pacePill = (
    <span
      className={cn(
        'inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-full font-bold tabular-nums',
        isCompact ? 'gap-1 px-2 py-0.5 text-[11px]' : 'gap-1.5 px-3 py-1 text-xs'
      )}
      style={{ background: theme.pillBg, color: theme.pillText }}
    >
      <span
        aria-hidden="true"
        className="di-live-dot size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: theme.dot }}
      />
      {mood === 'over' ? (
        <>
          <span>Over</span>
          <Amount value={toDisplay(Math.abs(data.amount))} currency={currency} />
        </>
      ) : (
        <>
          <Amount value={toDisplay(data.perDay)} currency={currency} />
          <span>{isVeryCompact ? '/d' : '/ day'}</span>
        </>
      )}
    </span>
  );

  const activeValueText = activeTick
    ? `${activeTick.readoutTitle}${activeTick.readoutAmount !== null && !isPrivate ? `, ${activeTick.readoutAmount.toFixed(0)} ${currency}` : ''}${activeTick.readoutNote ? ` ${activeTick.readoutNote}` : ''}`
    : `Today, ${mood === 'over' ? 'over budget' : `${toDisplay(data.perDay).toFixed(0)} ${currency} per day`}`;

  const handleSpectrumPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (visibleTicks.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.floor(rel * visibleTicks.length);
    if (idx !== hoverIdx) setHoverIdx(idx);
    return idx;
  };

  const handleSpectrumPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubRef.current = { startX: e.clientX, didScrub: false };
    lastTouchIdxRef.current = null;
    if (e.pointerType !== 'touch') {
      handleSpectrumPointer(e);
    }
  };

  const handleSpectrumPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      if (Math.abs(e.clientX - scrubRef.current.startX) > 6) {
        scrubRef.current.didScrub = true;
      }
      if (!scrubRef.current.didScrub) return;
      const idx = handleSpectrumPointer(e);
      if (idx !== undefined && idx !== lastTouchIdxRef.current) {
        lastTouchIdxRef.current = idx;
        haptics.selection();
      }
      return;
    }
    handleSpectrumPointer(e);
  };

  const handleSpectrumPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      setHoverIdx(null);
      lastTouchIdxRef.current = null;
    }
  };

  const handleSpectrumClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scrubRef.current.didScrub) {
      scrubRef.current.didScrub = false;
      e.stopPropagation();
      return;
    }
    onInspect();
  };

  const handleSpectrumKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (visibleTicks.length === 0) return;
    const base = hoverIdx ?? (todaySlotIdx >= 0 ? todaySlotIdx : 0);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setHoverIdx(Math.min(visibleTicks.length - 1, base + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setHoverIdx(Math.max(0, base - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setHoverIdx(visibleTicks.length - 1);
    } else if (e.key === 'Escape') {
      setHoverIdx(null);
    }
  };

  const spectrumDividerPct =
    todaySlotIdx > 0 && visibleTicks.length > 0 ? (todaySlotIdx / visibleTicks.length) * 100 : null;
  const activeBarCenterPct =
    hoverIdx !== null && visibleTicks.length > 0 ? ((hoverIdx + 0.5) / visibleTicks.length) * 100 : 50;

  const spectrum = (
    <div
      role="slider"
      tabIndex={0}
      data-no-swipe="true"
      aria-label="Daily spend spectrum"
      aria-valuemin={1}
      aria-valuemax={Math.max(1, visibleTicks.length)}
      aria-valuenow={(hoverIdx ?? Math.max(0, todaySlotIdx)) + 1}
      aria-valuetext={activeValueText}
      className={cn(
        'pointer-events-auto relative z-20 flex w-full touch-pan-y items-end gap-[4px] rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2',
        isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
      )}
      style={{ height: barMaxHeight + 14 }}
      onPointerMove={handleSpectrumPointerMove}
      onPointerDown={handleSpectrumPointerDown}
      onPointerUp={handleSpectrumPointerEnd}
      onPointerCancel={handleSpectrumPointerEnd}
      onPointerLeave={() => {
        setHoverIdx(null);
        lastTouchIdxRef.current = null;
      }}
      onBlur={() => setHoverIdx(null)}
      onClick={handleSpectrumClick}
      onKeyDown={handleSpectrumKey}
    >
      <span className="sr-only" aria-live="polite">{hoverIdx !== null ? activeValueText : ''}</span>
      {/* Vertical hairline separating past 3-day spend from upcoming runway */}
      {spectrumDividerPct !== null && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute bottom-0 top-1 w-px -translate-x-1/2 border-l border-dashed',
            isDark ? 'border-white/25' : 'border-black/20'
          )}
          style={{ left: `${spectrumDividerPct}%` }}
        />
      )}
      {/* Floating scrub tooltip anchored above the active spectrum bar */}
      {activeTick && hoverIdx !== null && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -top-7 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums shadow-lg',
            isDark ? 'border-white/15 bg-[#18181B]/95 text-white' : 'border-black/10 bg-[#111315]/95 text-white'
          )}
          style={{ left: `${Math.min(74, Math.max(26, activeBarCenterPct))}%` }}
        >
          <span>{activeTick.readoutTitle}</span>
          {activeTick.readoutAmount !== null && !isPrivate && (
            <>
              <span className="mx-1 opacity-50">·</span>
              <Amount value={activeTick.readoutAmount} currency={currency} />
            </>
          )}
          {activeTick.readoutNote && <span className="ml-1 opacity-75">{activeTick.readoutNote}</span>}
        </div>
      )}
      {visibleTicks.map((t, idx) => {
        const barH = Math.max(18, Math.round(t.heightPct * barMaxHeight));
        const isActive = hoverIdx === idx;
        let bg: string = theme.accent;
        let opacity = 0.92;
        let glow = '';

        if (t.type === 'past') {
          bg = isDark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.14)';
          opacity = isDark ? 0.36 : 1;
        } else if (t.type === 'today') {
          bg = isDark ? '#FFFFFF' : '#111315';
          opacity = 1;
          glow = isDark ? `0 0 12px ${theme.accent}` : '';
        } else if (t.type === 'payday') {
          bg = isDark
            ? 'linear-gradient(180deg, #6EE7B7 0%, #10B981 100%)'
            : 'linear-gradient(180deg, #34D399 0%, #059669 100%)';
          opacity = 1;
          glow = isDark ? '0 0 10px rgba(52,211,153,0.55)' : '';
        } else if (t.type === 'majorBill') {
          bg = isDark
            ? `linear-gradient(180deg, ${theme.majorColor} 0%, #F59E0B 100%)`
            : 'linear-gradient(180deg, #FBBF24 0%, #D97706 100%)';
          opacity = 1;
          glow = isDark ? '0 0 11px rgba(251,191,36,0.58)' : '';
        } else if (t.type === 'bill') {
          bg = isDark
            ? `linear-gradient(180deg, #7DD3FC 0%, ${theme.billColor} 100%)`
            : 'linear-gradient(180deg, #38BDF8 0%, #0284C7 100%)';
          opacity = 1;
          glow = isDark ? '0 0 9px rgba(56,189,248,0.5)' : '';
        } else if (mood === 'over') {
          bg = idx < visibleTicks.length * 0.6 ? theme.accent : isDark ? 'rgba(255,92,114,0.3)' : theme.accent2;
          opacity = isDark ? 0.85 : 0.92;
        } else if (idx > visibleTicks.length * 0.6) {
          bg = theme.accent2;
          opacity = isDark ? 0.72 : 0.88;
        }

        return (
          <div
            key={t.key}
            className="flex h-full flex-1 flex-col items-center justify-end px-[0.5px]"
            onMouseEnter={() => setHoverIdx(idx)}
          >
            {t.type === 'today' && (
              <span aria-hidden="true" className={cn('mb-1 text-[11px] leading-none', isDark ? 'text-white' : 'text-[#111315]')}>
                ▼
              </span>
            )}
            {t.type === 'majorBill' && (
              <span aria-hidden="true" className={cn('mb-1 size-1.5 rounded-full', isDark ? 'bg-amber-300' : 'bg-amber-500')} />
            )}
            {t.type === 'bill' && (
              <span aria-hidden="true" className={cn('mb-1 size-1.5 rounded-full', isDark ? 'bg-sky-300' : 'bg-sky-600')} />
            )}
            <div
              className={cn(
                'w-full max-w-[16px] rounded-full transition-all duration-300 motion-reduce:transition-none',
                isActive && (isDark ? 'scale-x-[1.15] scale-y-[1.08] brightness-125' : 'scale-x-[1.15] scale-y-[1.08] brightness-95')
              )}
              style={{
                height: barH,
                background: bg,
                opacity: isActive ? 1 : opacity,
                boxShadow: glow || undefined,
              }}
            />
          </div>
        );
      })}
    </div>
  );

  const footerRow = (
    <div
      className={cn(
        'relative flex items-center justify-between pt-1.5 text-[11px] font-semibold',
        isDark ? 'text-white/60' : 'text-[#646A75]'
      )}
    >
      <span>{todayLeftPct < 30 ? '−3d' : 'Past 3d'}</span>
      {showTodayFooterLabel && (
        <span
          className={cn('absolute font-bold', isDark ? 'text-white/90' : 'text-[#111315]')}
          style={{ left: `${todayLeftPct}%`, transform: 'translateX(-50%)' }}
        >
          Today
        </span>
      )}
      <span className={isDark ? 'text-emerald-300' : 'text-[#047857]'}>{untilLabel}</span>
    </div>
  );

  return (
    <section
      aria-label="Safe to spend."
      className={cn(
        'group relative flex h-full w-full overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isWide ? 'flex-row items-stretch justify-between gap-6 p-6' : isVeryCompact ? 'flex-col justify-between p-3.5' : isCompact ? 'flex-col justify-between p-4' : 'flex-col justify-between p-5'
      )}
      style={cardSurfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label="Safe to spend. Open inspector for bills and cushion controls."
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-emerald-400' : 'focus-visible:outline-[#111315]'
        )}
      />
      {isWide ? (
        <>
          <div className="pointer-events-none relative z-10 flex min-w-[180px] shrink-0 flex-col justify-between">
            <div className="max-w-[260px]">{pacePill}</div>
            <div>
              <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                Safe to spend
              </div>
              <div className={cn('mt-1 tabular-nums text-[40px] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#111315]')}>
                <Amount value={toDisplay(data.amount)} currency={currency} countUp={countUp} />
              </div>
              <p className={cn('mt-1.5 text-xs font-medium tabular-nums', isDark ? 'text-white/70' : 'text-[#646A75]')}>
                {mood === 'over' ? (
                  <>
                    Cash <Amount value={toDisplay(data.cash)} currency={currency} /> − Bills{' '}
                    <Amount value={toDisplay(data.upcoming + data.cushion)} currency={currency} />
                  </>
                ) : (
                  <>
                    {untilReason} · <span className={cn('font-bold', isDark ? 'text-white' : 'text-[#111315]')}>{untilLabel}</span>
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col justify-between">
            <div className={cn('flex items-center justify-end gap-1 text-xs font-semibold', isDark ? 'text-white/75' : 'text-[#646A75]')}>
              <span>{data.daysLeft}d left</span>
              <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"><Icon name="ChevronRight" size={16} /></span>
            </div>
            {spectrum}
            {footerRow}
          </div>
        </>
      ) : (
        <>
          <div className="pointer-events-none relative z-10 flex w-full items-center justify-between gap-2">
            <div className={cn('min-w-0 flex-1 transition-opacity duration-150', activeTick && hoverIdx !== null && 'opacity-0')}>{pacePill}</div>
            <div className={cn('flex shrink-0 items-center gap-0.5 text-xs font-semibold', isDark ? 'text-white/75' : 'text-[#646A75]')}>
              <span>{data.daysLeft}d</span>
              <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"><Icon name="ChevronRight" size={16} /></span>
            </div>
          </div>
          <div className="pointer-events-none relative z-10 my-2 w-full">
            {spectrum}
            {!isCompact && (box.height === 0 || box.height >= 260) && footerRow}
          </div>
          <div className="pointer-events-none relative z-10 flex w-full items-end justify-between gap-2">
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
                Safe to spend
              </div>
              <div className={cn('mt-0.5 min-w-0 whitespace-nowrap tabular-nums font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#111315]', isCompact ? 'text-[clamp(1.2rem,2.4vw,1.625rem)]' : 'text-[34px]')}>
                <Amount value={toDisplay(data.amount)} currency={currency} countUp={countUp} />
              </div>
              {mood === 'over' && !isCompact && (
                <div className={cn('mt-1 truncate text-[11px] font-medium tabular-nums', isDark ? 'text-white/65' : 'text-[#646A75]')}>
                  Cash <Amount value={toDisplay(data.cash)} currency={currency} /> − Bills{' '}
                  <Amount value={toDisplay(data.upcoming + data.cushion)} currency={currency} />
                </div>
              )}
            </div>
            <div className="shrink-0 whitespace-nowrap text-right">
              {!isVeryCompact && (
                <div className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/65' : 'text-[#646A75]')}>{untilReason}</div>
              )}
              <div className={cn('mt-0.5 text-xs font-bold', isDark ? 'text-white' : 'text-[#111315]')}>{untilLabel}</div>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
