import React, { useMemo, useState } from 'react';
import type { Account, Currency, Transaction } from '../../../types';
import { accountCardKind, accountHasCard } from '../../../utils/accountsModel';
import { cardLook, cardStyleOf } from '../../../utils/cardStyle';
import { parseLocalDate } from '../../../utils';
import CardFace from '../../CardFace';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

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

/** Locked Widget #5 · Cards (B2 · Adaptive Card-Tint Aurora). */
export const CardsStageCard: React.FC<CardsStageCardProps> = ({
  accounts,
  transactions,
  currency,
  toDisplay,
  onInspect,
}) => {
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
        className="di-dark group flex h-full w-full cursor-pointer items-center justify-between gap-4 rounded-[30px] p-6 text-left text-white transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
        style={{ background: '#0A0B0F', boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.1)' }}
      >
        <div>
          <p className="text-base font-bold">No cards added yet</p>
          <p className="mt-1 text-xs text-white/65">Add card details to any account to track utilization and due dates.</p>
        </div>
        <span className="shrink-0 rounded-full bg-white px-4 py-1.5 text-xs font-bold text-[#0A0B0F]">+ Add card</span>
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

  const frontMetric = cardMetric(front);
  const dotColorFor = (card: Account) => {
    const look = cardLook(cardStyleOf(card));
    return look?.background ?? auroraForCard(card).accent;
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onInspect(front.id)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect(front.id);
        }
      }}
      aria-label={`Cards stage showing ${front.name}. Open cards inspector.`}
      className="di-dark group grid h-full w-full cursor-pointer grid-cols-1 items-center gap-3.5 overflow-hidden rounded-[30px] p-5 text-left text-white transition-all duration-500 ease-out hover:-translate-y-0.5 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60 md:grid-cols-[180px_minmax(0,1fr)_188px] lg:grid-cols-[228px_minmax(0,1fr)_minmax(240px,288px)] lg:gap-5"
      style={{
        backgroundColor: aurora.bgColor,
        backgroundImage: aurora.bgImage,
        boxShadow: `0 22px 44px -20px rgba(0,0,0,0.74), inset 0 1px 0 ${aurora.rim}`,
      }}
    >
      {/* Left: Interactive overlapping card deck */}
      <div className="flex justify-center">
        <div className="relative h-[164px] w-[228px] shrink-0 origin-center md:scale-[0.84] lg:scale-100">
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
                onClick={e => {
                  e.stopPropagation();
                  if (pos === 0) onInspect(card.id);
                  else setFrontId(card.id);
                }}
                aria-label={pos === 0 ? `Inspect ${card.name}` : `Bring ${card.name} forward`}
                className="absolute bottom-0 left-0 h-[142px] w-[226px] origin-bottom cursor-pointer transition-all duration-500 ease-out focus-visible:outline-2 focus-visible:outline-white disabled:pointer-events-none"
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
      <div className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-xs font-bold uppercase tracking-wider text-white/70">
            {front.name} · {accountCardKind(front)}
          </span>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[10px] font-bold',
              frontMetric.isHigh
                ? 'bg-rose-500/24 text-rose-200'
                : front.status === 'closed'
                  ? 'bg-white/12 text-white/70'
                  : 'bg-white/14 text-white/90'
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

        <div className="flex flex-wrap items-baseline gap-2">
          <span className="whitespace-nowrap tabular-nums text-[clamp(1.375rem,2.4vw,2.125rem)] font-bold leading-none tracking-tight text-white">
            <Amount value={frontMetric.used} currency={currency} />
          </span>
          <span className="text-xs font-medium text-white/60">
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
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/12">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${frontMetric.pct}%`,
                  background: frontMetric.isHigh ? '#FB7185' : aurora.accent,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-medium text-white/68 tabular-nums">
              <span>{frontMetric.pct}% used</span>
              <span>
                <Amount value={Math.max(0, frontMetric.limit - frontMetric.used)} currency={currency} /> left
              </span>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-2.5 text-xs font-medium text-white/70 tabular-nums">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1">
              <span className="text-white/55">Balance</span>
              <span className="font-bold text-white">
                <Amount value={frontMetric.balance} currency={currency} />
              </span>
            </span>
            <span className="inline-flex items-center rounded-full bg-white/[0.08] px-2.5 py-1 text-white/78">
              {frontMetric.txCount} {frontMetric.txCount === 1 ? 'charge' : 'charges'} this month
            </span>
          </div>
        )}
      </div>

      {/* Right: Clean card pill switcher */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="hidden justify-end pb-0.5 md:flex">
          <span aria-hidden="true" className="text-white/65 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-white">
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {cards.slice(0, 4).map(card => {
            const active = card.id === front.id;
            const m = cardMetric(card);
            return (
              <button
                key={card.id}
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setFrontId(card.id);
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-[12px] px-3 py-1.5 text-xs font-semibold transition-colors',
                  active ? 'bg-white/18 text-white' : 'bg-white/[0.06] text-white/78 hover:bg-white/12'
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
                <span className={cn('shrink-0 text-[11px] font-bold tabular-nums', m.isHigh ? 'text-rose-300' : 'text-white/90')}>
                  <Amount value={m.used} currency={currency} />
                </span>
              </button>
            );
          })}
        </div>
        {cards.length > 4 && (
          <span className="pt-0.5 text-right text-[10px] font-semibold text-white/55">
            +{cards.length - 4} more in Inspector
          </span>
        )}
      </div>
    </div>
  );
};
