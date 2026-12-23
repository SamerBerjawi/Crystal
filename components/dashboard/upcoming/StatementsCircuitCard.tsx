import React, { useMemo, useState } from 'react';
import type { Currency } from '../../../types';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from '../overview/overviewTheme';

interface RawStatementPeriod {
  period: string;
  balance: number;
  paymentDue: string;
  amountPaid?: number;
  previousStatementBalance?: number;
}

export interface CreditCardStatementEntry {
  accountId: string;
  accountName: string;
  accountBalance: number;
  creditLimit?: number;
  cardNetwork?: string;
  financialInstitution?: string;
  currency: Currency | string;
  previous: RawStatementPeriod;
  current: RawStatementPeriod;
  future?: RawStatementPeriod;
  next?: RawStatementPeriod;
}

export interface StatementsCircuitCardProps {
  statements: CreditCardStatementEntry[];
  onInspect: (accountId?: string) => void;
  size?: 's' | 'm' | 'l';
}

type StageTone = 'ok' | 'warn' | 'active' | 'high' | 'idle';

interface StageModel {
  id: 'last' | 'this' | 'next';
  short: string;
  title: string;
  balance: number;
  period: string;
  due: string;
  status: string;
  tone: StageTone;
  icon: string;
}

const TONE_META: Record<
  StageTone,
  {
    fillDark: string;
    fillLight: string;
  }
> = {
  ok: {
    fillDark: 'linear-gradient(135deg, #047857 0%, #065F46 100%)',
    fillLight: '#047857',
  },
  warn: {
    fillDark: 'linear-gradient(135deg, #B45309 0%, #92400E 100%)',
    fillLight: '#B45309',
  },
  active: {
    fillDark: 'linear-gradient(135deg, #1D4ED8 0%, #1E40AF 100%)',
    fillLight: '#1D4ED8',
  },
  high: {
    fillDark: 'linear-gradient(135deg, #BE123C 0%, #9F1239 100%)',
    fillLight: '#BE123C',
  },
  idle: {
    fillDark: 'rgba(255,255,255,0.08)',
    fillLight: '#F3F4F6',
  },
};

const STAGE_TRACK_STOP: Record<StageTone, { dark: string; light: string }> = {
  ok: { dark: '#34D399', light: '#059669' },
  warn: { dark: '#FBBF24', light: '#D97706' },
  active: { dark: '#38BDF8', light: '#2563EB' },
  high: { dark: '#FB7185', light: '#E11D48' },
  idle: { dark: '#64748B', light: '#94A3B8' },
};

const dueCountdown = (dueStr: string): string | null => {
  if (!dueStr || dueStr === '—') return null;
  const parsed = new Date(dueStr);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const diff = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (diff < 0) return `${Math.abs(diff)}d overdue`;
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  if (diff <= 30) return `Due in ${diff}d`;
  return null;
};

const MARKER_LEFT: [string, string, string] = ['16%', '50%', '84%'];

/** Locked Coming Up #5 · Credit card statements (Cycle Machine + Glowing Gradient Top Bar). */
export const StatementsCircuitCard: React.FC<StatementsCircuitCardProps> = ({
  statements,
  onInspect,
}) => {
  const isDark = useIsDark();
  const [cardIdx, setCardIdx] = useState(0);
  const [selectedStage, setSelectedStage] = useState<number | null>(null);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const safeCardIdx = statements.length > 0 ? Math.min(cardIdx, statements.length - 1) : 0;
  const st = statements[safeCardIdx];

  const { stages, usedPct, isHigh, defaultStageIdx } = useMemo(() => {
    if (!st) return { stages: [] as StageModel[], usedPct: null as number | null, isHigh: false, defaultStageIdx: 1 };

    const limit = st.creditLimit && st.creditLimit > 0 ? st.creditLimit : 0;
    const pct = limit > 0 ? Math.max(0, Math.round((-st.accountBalance / limit) * 100)) : null;
    const high = pct !== null && pct >= 80;

    const prevBal = st.previous.balance;
    const prevOwed = prevBal < 0 ? Math.abs(prevBal) : 0;
    const prevPaid = st.current.amountPaid || 0;
    let lastStatus = 'Nothing owed';
    let lastTone: StageTone = 'ok';
    let lastIcon = 'check';
    if (prevOwed > 0) {
      if (prevPaid >= prevOwed) {
        lastStatus = 'Paid';
        lastTone = 'ok';
        lastIcon = 'check';
      } else {
        lastStatus = prevPaid > 0 ? 'Part paid' : 'To pay';
        lastTone = 'warn';
        lastIcon = 'alert-circle';
      }
    } else if (prevBal > 0) {
      lastStatus = 'Credit';
      lastTone = 'ok';
      lastIcon = 'check';
    }

    const futurePeriod = st.future ?? st.next ?? { period: 'Upcoming', balance: 0, paymentDue: '—' };
    const built: StageModel[] = [
      {
        id: 'last',
        short: 'Last',
        title: 'Last statement',
        balance: Math.abs(prevBal),
        period: st.previous.period,
        due: st.previous.paymentDue,
        status: lastStatus,
        tone: lastTone,
        icon: lastIcon,
      },
      {
        id: 'this',
        short: 'This',
        title: 'This statement',
        balance: Math.abs(st.current.balance),
        period: st.current.period,
        due: st.current.paymentDue,
        status: 'Building up',
        tone: high ? 'high' : 'active',
        icon: 'clock-01',
      },
      {
        id: 'next',
        short: 'Next',
        title: 'Next statement',
        balance: Math.abs(futurePeriod.balance),
        period: futurePeriod.period,
        due: futurePeriod.paymentDue,
        status: futurePeriod.balance !== 0 ? 'Scheduled' : 'Not started',
        tone: 'idle',
        icon: 'calendar-03',
      },
    ];

    return { stages: built, usedPct: pct, isHigh: high, defaultStageIdx: lastTone === 'warn' ? 0 : 1 };
  }, [st]);

  if (!st) {
    return (
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Credit card statements: none configured"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-sky-400' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div>
          <p className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Credit card statements
          </p>
          <p className="mt-1 text-lg font-extrabold tracking-tight">No statement cycles yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Add statement closing and due dates to a credit card account to track cycles here.
          </p>
        </div>
        <span aria-hidden="true" className={cn('shrink-0 transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/55' : 'text-[#8A909B]')}>
          <Icon name="ChevronRight" size={18} />
        </span>
      </button>
    );
  }

  const activeIdx = selectedStage !== null ? selectedStage : defaultStageIdx;
  const badgeText = (st.cardNetwork || st.accountName).slice(0, 2).toUpperCase();
  const s0 = isDark ? STAGE_TRACK_STOP[stages[0].tone].dark : STAGE_TRACK_STOP[stages[0].tone].light;
  const s1 = isDark ? STAGE_TRACK_STOP[stages[1].tone].dark : STAGE_TRACK_STOP[stages[1].tone].light;
  const s2 = isDark ? STAGE_TRACK_STOP[stages[2].tone].dark : STAGE_TRACK_STOP[stages[2].tone].light;
  const trackGradient = `linear-gradient(90deg, ${s0} 0%, ${s0} 26%, ${s1} 50%, ${s2} 78%, ${s2} 100%)`;

  return (
    <section
      aria-label={`Credit card statements for ${st.accountName}.`}
      className={cn(
        'group relative flex h-full w-full flex-col justify-between gap-4 overflow-hidden rounded-[30px] p-5 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none sm:p-6',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={() => onInspect(st.accountId)}
        aria-label={`Credit card statements for ${st.accountName}. Open statement cycle inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-sky-400' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Top Header */}
      <div className="pointer-events-none relative z-10 flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start justify-between gap-2 sm:flex-1">
          <div className="min-w-0">
            <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
              Credit card statements
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-6 w-9 shrink-0 items-center justify-center rounded-[6px] text-[11px] font-extrabold text-white"
                style={{ background: isHigh ? 'linear-gradient(135deg, #BE123C, #9F1239)' : 'linear-gradient(135deg, #4C3F91, #241C4C)' }}
              >
                {badgeText}
              </span>
              <span className="truncate text-sm font-extrabold">{st.accountName}</span>
            </div>
          </div>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none sm:hidden',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {statements.length > 1 && (
            <div className={cn('pointer-events-auto relative z-20 inline-flex items-center gap-1 rounded-full p-0.5', isDark ? 'bg-white/[0.06]' : 'bg-black/[0.05]')}>
              {statements.slice(0, 4).map((card, i) => (
                <button
                  key={card.accountId}
                  type="button"
                  onClick={() => {
                    setCardIdx(i);
                    setSelectedStage(null);
                  }}
                  className={cn(
                    'cursor-pointer rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors sm:px-2.5 sm:py-0.5',
                    i === safeCardIdx
                      ? isDark
                        ? 'bg-white text-[#111315]'
                        : 'bg-[#111315] text-white'
                      : isDark
                        ? 'text-white/65 hover:text-white'
                        : 'text-[#575C66] hover:text-[#111315]'
                  )}
                >
                  {card.accountName.split(' ')[0]}
                </button>
              ))}
            </div>
          )}
          <span
            aria-hidden="true"
            className={cn(
              'hidden shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none sm:inline-flex',
              isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Full-Width Glowing Gradient Progress Bar on Top (matching reference) */}
      <div className="pointer-events-none relative z-10 space-y-2.5">
        <div className={cn('flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold tabular-nums', isDark ? 'text-white/65' : 'text-[#575C66]')}>
          <span>
            {usedPct !== null ? (
              <>
                Limit used{' '}
                <strong className={cn(isHigh ? (isDark ? 'text-rose-300' : 'text-[#BE123C]') : isDark ? 'text-white' : 'text-[#111315]')}>
                  {usedPct}%
                </strong>
              </>
            ) : (
              'Statement cycle progress'
            )}
          </span>
          {st.creditLimit && st.creditLimit > 0 ? (
            <span>
              Available{' '}
              <strong className={isDark ? 'text-white' : 'text-[#111315]'}>
                <Amount value={Math.max(0, st.creditLimit + st.accountBalance)} currency={st.currency as Currency} />
              </strong>
              {' · '}Limit <Amount value={st.creditLimit} currency={st.currency as Currency} />
            </span>
          ) : (
            <span className="uppercase tracking-wider">{stages[activeIdx].title}</span>
          )}
        </div>

        <div className="relative flex h-6 items-center px-1" aria-hidden="true">
          <div
            className="h-2.5 w-full rounded-full"
            style={{
              background: trackGradient,
              boxShadow: isDark ? '0 0 18px rgba(52,211,153,0.18)' : undefined,
            }}
          />
          <span
            className="absolute top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#111315] transition-all duration-300 ease-out motion-reduce:transition-none"
            style={{
              left: MARKER_LEFT[activeIdx],
              boxShadow: isDark
                ? '0 0 18px rgba(255,255,255,0.62), 0 4px 10px rgba(0,0,0,0.45)'
                : '0 0 0 1.5px rgba(15,23,42,0.12), 0 6px 14px -4px rgba(15,23,42,0.3)',
            }}
          >
            <Icon name="ChevronRight" size={14} />
          </span>
        </div>

        <div className={cn('grid grid-cols-3 text-center text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#646A75]')}>
          <span className={activeIdx === 0 ? (isDark ? 'text-white' : 'text-[#111315]') : ''}>Last cycle</span>
          <span className={activeIdx === 1 ? (isDark ? 'text-white' : 'text-[#111315]') : ''}>Current cycle</span>
          <span className={activeIdx === 2 ? (isDark ? 'text-white' : 'text-[#111315]') : ''}>Next cycle</span>
        </div>
      </div>

      {/* 3 Chunky Interlocking Expanding Stage Capsules */}
      <div className="relative z-20 flex min-h-[116px] flex-col items-stretch gap-2.5 sm:flex-row">
        {stages.map((stage, i) => {
          const tm = TONE_META[stage.tone];
          const isSel = i === activeIdx;
          const isIdle = stage.tone === 'idle';
          const fill = isDark ? tm.fillDark : tm.fillLight;
          const textCls = isIdle ? (isDark ? 'text-white/78' : 'text-[#374151]') : 'text-white';
          const countdown = stage.tone === 'warn' ? dueCountdown(stage.due) : null;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => setSelectedStage(i)}
              className={cn(
                'flex min-w-0 cursor-pointer flex-col justify-between rounded-[22px] p-4 text-left transition-all duration-300 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
                isDark ? 'focus-visible:outline-white/90' : 'focus-visible:outline-[#111315]',
                textCls,
                isSel ? 'sm:flex-[1.85]' : 'sm:flex-[1.08]'
              )}
              style={{
                background: fill,
                border: !isDark && isIdle ? '1px solid rgba(15,17,21,0.06)' : undefined,
                boxShadow:
                  isSel && isDark
                    ? '0 14px 28px -12px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.28)'
                    : undefined,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', isIdle ? (isDark ? 'bg-white/10' : 'bg-black/[0.06]') : 'bg-white/22')}>
                  <Icon name={stage.icon} size={14} />
                </span>
                <span className="truncate text-[11px] font-extrabold uppercase tracking-wider opacity-92">
                  {isSel ? `${stage.title} · ${stage.status}` : `${stage.short} · ${stage.status === 'Building up' ? 'Building' : stage.status}`}
                </span>
              </div>
              <div className="mt-3 min-w-0">
                <div className={cn('whitespace-nowrap tabular-nums font-extrabold leading-none tracking-tight', isSel ? 'text-[clamp(1.3rem,2.1vw,1.65rem)]' : 'text-[18px]')}>
                  <Amount value={stage.balance} currency={st.currency as Currency} />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold opacity-90">
                  <span className="truncate">
                    {isSel ? `${stage.period} · due ${stage.due}` : `Due ${stage.due}`}
                  </span>
                  {countdown && (
                    <span className="shrink-0 rounded-full bg-black/22 px-2 py-0.5 text-[11px] font-bold">
                      {countdown}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
