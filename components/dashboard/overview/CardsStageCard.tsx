import React, { useMemo, useState } from 'react';
import type { Account, Currency, Transaction } from '../../../types';
import { accountCardKind, accountHasCard } from '../../../utils/accountsModel';
import { cardLook, cardStyleOf } from '../../../utils/cardStyle';
import { parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import CardFace from '../../CardFace';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface CardsStageCardProps {
  accounts: Account[];
  transactions: Transaction[];
  currency: Currency;
  toDisplay: (amount: number, from: Currency) => number;
  onInspect: (cardId?: string) => void;
  size?: 's' | 'm' | 'l';
}

const ACCENT_BY_COLOR: Record<string, { glow: string; accent: string; dark: string }> = {
  forest: { glow: 'rgba(52,211,153,0.26)', accent: '#34D399', dark: '#081814' },
  teal: { glow: 'rgba(45,212,191,0.25)', accent: '#2DD4BF', dark: '#071717' },
  ocean: { glow: 'rgba(56,189,248,0.26)', accent: '#38BDF8', dark: '#081220' },
  indigo: { glow: 'rgba(129,140,248,0.3)', accent: '#818CF8', dark: '#0D1024' },
  plum: { glow: 'rgba(192,132,252,0.28)', accent: '#C084FC', dark: '#160C22' },
  rose: { glow: 'rgba(251,113,133,0.28)', accent: '#FB7185', dark: '#1D0A11' },
  ember: { glow: 'rgba(251,146,60,0.28)', accent: '#FB923C', dark: '#1C0E07' },
  amber: { glow: 'rgba(251,191,36,0.28)', accent: '#FBBF24', dark: '#161108' },
  olive: { glow: 'rgba(163,230,53,0.24)', accent: '#A3E635', dark: '#111608' },
  slate: { glow: 'rgba(148,163,184,0.24)', accent: '#94A3B8', dark: '#0D1016' },
};

const auroraForCard = (card: Account) => {
  const colorId = cardStyleOf(card).color;
  const theme =
    (colorId && ACCENT_BY_COLOR[colorId]) ||
    (card.type === 'Credit Card'
      ? ACCENT_BY_COLOR.amber
      : card.type === 'Checking'
        ? ACCENT_BY_COLOR.teal
        : ACCENT_BY_COLOR.indigo);
  return {
    bgColor: theme.dark,
    bgImage: `radial-gradient(ellipse 80% 75% at 24% 45%, ${theme.glow} 0%, ${theme.dark} 58%, #07080B 100%)`,
    rim: `${theme.accent}44`,
    accent: theme.accent,
  };
};

/** Locked Widget #5 · Cards (B2 · Adaptive Card-Tint Aurora in dark, L2 Pure Apple Studio in light). */
export const CardsStageCard: React.FC<CardsStageCardProps> = ({
  accounts,
  transactions,
  currency,
  toDisplay,
  onInspect,
}) => {
  const isDark = useIsDark();
  const cards = useMemo(
    () =>
      accounts
        .filter(accountHasCard)
        .sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed')),
    [accounts]
  );
  const [frontId, setFrontId] = useState<string | null>(null);

  const monthSpend = useMemo(() => {
    const now = new Date();
    const spent: Record<string, { spent: number; count: number }> = {};
    for (const t of transactions) {
      if (t.amount >= 0 || t.transferId) continue;
      const d = parseLocalDate(t.date);
      if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth() || d > now) continue;
      const prev = spent[t.accountId] ?? { spent: 0, count: 0 };
      spent[t.accountId] = {
        spent: prev.spent + Math.abs(toDisplay(t.amount, t.currency)),
        count: prev.count + 1,
      };
    }
    return spent;
  }, [transactions, toDisplay]);

  if (cards.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onInspect()}
        aria-label="Cards: none added yet"
        className={cn(
          'group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2',
          isDark ? 'di-dark text-white focus-visible:outline-white/80' : 'di-light text-[#111315] focus-visible:outline-[#111315]'
        )}
        style={
          isDark
            ? { background: '#0A0B0F', boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.1)' }
            : LIGHT_APPLE_SURFACE
        }
      >
        <div>
          <p className="text-base font-bold">No cards added yet</p>
          <p className={cn('mt-1 text-xs', isDark ? 'text-white/65' : 'text-[#646A75]')}>
            Add card details to any account to track utilization and due dates.
          </p>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full px-4 py-1.5 text-xs font-bold',
            isDark ? 'bg-white text-[#0A0B0F]' : 'bg-[#111315] text-white'
          )}
        >
          + Add card
        </span>
      </button>
    );
  }

  const frontIndex = Math.max(0, cards.findIndex(c => c.id === frontId));
  const front = cards[frontIndex];
  const aurora = auroraForCard(front);

  const cardMetric = (card: Account) => {
    const entry = monthSpend[card.id];
    const spent = entry?.spent ?? 0;
    const txCount = entry?.count ?? 0;
    const balance = toDisplay(card.balance, card.currency);
    const limit = card.creditLimit ? toDisplay(card.creditLimit, card.currency) : 0;
    const used =
      card.type === 'Credit Card'
        ? Math.abs(toDisplay(Math.min(card.balance, 0), card.currency))
        : spent;
    const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    const isHigh = card.type === 'Credit Card' && limit > 0 && pct >= 80;
    return { used, limit, spent, txCount, balance, pct, isHigh };
  };

  const nextDueLabel = (paymentDate?: number) => {
    if (!paymentDate || paymentDate < 1 || paymentDate > 31) return null;
    const now = new Date();
    const candidate = new Date(now.getFullYear(), now.getMonth(), paymentDate);
    if (candidate < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
      candidate.setMonth(candidate.getMonth() + 1);
    }
    return candidate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  const frontMetric = cardMetric(front);
  const frontDue = front.type === 'Credit Card' ? nextDueLabel(front.paymentDate) : null;
  const sortedCards = [...cards].sort((a, b) => {
    const ma = cardMetric(a);
    const mb = cardMetric(b);
    if (ma.isHigh !== mb.isHigh) return Number(mb.isHigh) - Number(ma.isHigh);
    if (ma.used !== mb.used) return mb.used - ma.used;
    return Number(a.status === 'closed') - Number(b.status === 'closed');
  });
  const handleDeckKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (cards.length < 2) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setFrontId(cards[(frontIndex + 1) % cards.length].id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setFrontId(cards[(frontIndex - 1 + cards.length) % cards.length].id);
    }
  };
  const dotColorFor = (card: Account) => {
    const look = cardLook(cardStyleOf(card));
    return look?.background ?? auroraForCard(card).accent;
  };

  return (
    <section
      aria-label={`Cards stage showing ${front.name}.`}
      className={cn(
        'group relative grid h-full w-full grid-cols-1 items-center gap-3.5 overflow-hidden rounded-[30px] p-5 text-left transition-all duration-500 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transition-none motion-reduce:transform-none md:grid-cols-[180px_minmax(0,1fr)_188px] lg:grid-cols-[228px_minmax(0,1fr)_minmax(240px,288px)] lg:gap-5',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={
        isDark
          ? {
              backgroundColor: aurora.bgColor,
              backgroundImage: aurora.bgImage,
              boxShadow: `0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 ${aurora.rim}`,
            }
          : LIGHT_APPLE_SURFACE
      }
    >
      <button
        type="button"
        onClick={() => onInspect(front.id)}
        aria-label={`Cards stage showing ${front.name}. Open cards inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-white/80' : 'focus-visible:outline-[#111315]'
        )}
      />

      {/* Left: Interactive overlapping card deck */}
      <div className="pointer-events-none relative z-10 flex justify-center">
        <div
          role="group"
          aria-label="Card deck (use Left and Right arrow keys to cycle)"
          tabIndex={cards.length > 1 ? 0 : -1}
          onKeyDown={handleDeckKey}
          className={cn(
            'pointer-events-auto relative h-[164px] w-[228px] shrink-0 origin-center rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 md:scale-[0.84] lg:scale-100',
            isDark ? 'focus-visible:outline-white/80' : 'focus-visible:outline-[#111315]'
          )}
        >
          {cards.map((card, index) => {
            const pos = (index - frontIndex + cards.length) % cards.length;
            const depth = Math.min(pos, 2);
            const shown = pos < 3;
            return (
              <button
                key={card.id}
                type="button"
                tabIndex={pos === 0 ? 0 : -1}
                disabled={!shown}
                onClick={() => {
                  if (pos === 0) onInspect(card.id);
                  else setFrontId(card.id);
                }}
                aria-label={pos === 0 ? `Inspect ${card.name}` : `Bring ${card.name} forward`}
                className={cn(
                  'pointer-events-auto absolute bottom-0 left-0 h-[142px] w-[226px] origin-bottom cursor-pointer transition-all duration-500 ease-out motion-reduce:transition-none focus-visible:outline-2 disabled:pointer-events-none',
                  isDark ? 'focus-visible:outline-white/90' : 'focus-visible:outline-[#111315]'
                )}
                style={{
                  transform: `translateY(${-depth * 11}px) scale(${1 - depth * 0.05})`,
                  opacity: shown ? 1 - pos * 0.14 : 0,
                  zIndex: 20 - pos,
                  filter: pos > 0 ? 'brightness(0.84)' : undefined,
                }}
              >
                <CardFace account={card} className="!shadow-xl" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Hero utilization / spend readout */}
      <div className="pointer-events-none relative z-10 min-w-0 space-y-2.5">
        <div className="space-y-0.5">
          <div className={cn('text-[11px] font-bold uppercase tracking-[0.08em]', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Cards
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('truncate text-xs font-bold uppercase tracking-wider', isDark ? 'text-white/75' : 'text-[#374151]')}>
              {front.name} · {accountCardKind(front)}
            </span>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
              frontMetric.isHigh
                ? isDark
                  ? 'bg-rose-500/24 text-rose-200'
                  : 'bg-[#FFE4E6] text-[#BE123C]'
                : front.status === 'closed'
                  ? isDark
                    ? 'bg-white/12 text-white/70'
                    : 'bg-black/[0.06] text-[#575C66]'
                  : isDark
                    ? 'bg-white/14 text-white/90'
                    : 'bg-black/[0.06] text-[#1F242B]'
            )}
          >
            {frontMetric.isHigh
              ? `${frontMetric.pct}% limit`
              : front.status === 'closed'
                ? 'Closed'
                : front.last4
                  ? `•••• ${front.last4}`
                  : accountCardKind(front)}
          </span>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline gap-2">
          <span className={cn('whitespace-nowrap tabular-nums text-[clamp(1.375rem,2.4vw,2.125rem)] font-bold leading-none tracking-tight', isDark ? 'text-white' : 'text-[#111315]')}>
            <Amount value={frontMetric.used} currency={currency} />
          </span>
          <span className={cn('text-xs font-medium', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            {frontMetric.limit > 0 ? (
              <>
                of <Amount value={frontMetric.limit} currency={currency} /> limit
              </>
            ) : (
              'spent this month'
            )}
          </span>
        </div>

        {frontMetric.limit > 0 ? (
          <>
            <div className={cn('h-2.5 w-full overflow-hidden rounded-full', isDark ? 'bg-white/12' : 'bg-black/[0.08]')}>
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${frontMetric.pct}%`,
                  background: frontMetric.isHigh ? (isDark ? '#FB7185' : '#F43F5E') : aurora.accent,
                }}
              />
            </div>
            <div className={cn('flex flex-wrap items-center justify-between gap-2 text-xs font-medium tabular-nums', isDark ? 'text-white/68' : 'text-[#646A75]')}>
              <span className="flex items-center gap-2">
                <span>{frontMetric.pct}% used</span>
                {frontDue && (
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', isDark ? 'bg-white/10 text-white/85' : 'bg-black/[0.06] text-[#1F242B]')}>
                    Due {frontDue}
                  </span>
                )}
              </span>
              <span>
                <Amount value={Math.max(0, frontMetric.limit - frontMetric.used)} currency={currency} /> left
              </span>
            </div>
          </>
        ) : (
          <div
            className={cn(
              'flex flex-wrap items-center gap-2 border-t pt-2.5 text-xs font-medium tabular-nums',
              isDark ? 'border-white/[0.08] text-white/70' : 'border-black/[0.07] text-[#474D57]'
            )}
          >
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1',
                isDark ? 'bg-white/[0.08]' : 'border border-black/[0.07] bg-[#F4F5F7]'
              )}
            >
              <span className={isDark ? 'text-white/60' : 'text-[#646A75]'}>Balance</span>
              <span className={cn('font-bold', isDark ? 'text-white' : 'text-[#111315]')}>
                <Amount value={frontMetric.balance} currency={currency} />
              </span>
            </span>
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-1',
                isDark ? 'bg-white/[0.08] text-white/78' : 'border border-black/[0.07] bg-[#F4F5F7] text-[#474D57]'
              )}
            >
              {frontMetric.txCount} {frontMetric.txCount === 1 ? 'charge' : 'charges'} this month
            </span>
          </div>
        )}
      </div>

      {/* Right: Clean card pill switcher */}
      <div className="pointer-events-none relative z-10 flex min-w-0 flex-col gap-1.5">
        <div className="hidden justify-end pb-0.5 md:flex">
          <span
            aria-hidden="true"
            className={cn(
              'transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none',
              isDark ? 'text-white/65 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]'
            )}
          >
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {sortedCards.slice(0, 4).map(card => {
            const active = card.id === front.id;
            const m = cardMetric(card);
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setFrontId(card.id)}
                className={cn(
                  'pointer-events-auto relative flex w-full cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-[12px] px-3 py-1.5 text-xs font-semibold transition-colors motion-reduce:transition-none',
                  isDark
                    ? active
                      ? 'bg-white/18 text-white'
                      : 'bg-white/[0.06] text-white/78 hover:bg-white/12'
                    : active
                      ? 'border border-black/[0.10] bg-white text-[#111315] shadow-[0_4px_12px_-4px_rgba(15,17,21,0.16)]'
                      : 'border border-transparent bg-black/[0.045] text-[#4C525C] hover:bg-black/[0.08]'
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: dotColorFor(card) }}
                  />
                  <span className="truncate">{card.name}</span>
                </span>
                <span
                  className={cn(
                    'shrink-0 text-[11px] font-bold tabular-nums',
                    m.isHigh
                      ? isDark
                        ? 'text-rose-300'
                        : 'text-[#BE123C]'
                      : isDark
                        ? 'text-white/90'
                        : 'text-[#111315]'
                  )}
                >
                  <Amount value={m.used} currency={currency} />
                </span>
                {card.type === 'Credit Card' && m.limit > 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-0 h-[2px]"
                    style={{
                      width: `${m.pct}%`,
                      background: m.isHigh ? (isDark ? '#FB7185' : '#E11D48') : auroraForCard(card).accent,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
        {cards.length > 4 && (
          <span className={cn('pt-0.5 text-right text-[11px] font-semibold', isDark ? 'text-white/60' : 'text-[#6C727E]')}>
            +{cards.length - 4} more in Inspector
          </span>
        )}
      </div>
    </section>
  );
};
