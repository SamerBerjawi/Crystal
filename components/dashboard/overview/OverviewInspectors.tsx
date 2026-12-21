import React, { useMemo, useState } from 'react';
import type {
  Account,
  Category,
  Currency,
  DisplayTransaction,
  Duration,
  FinancialGoal,
  ForecastDuration,
  Page,
  Transaction,
} from '../../../types';
import type { SafeToSpend } from '../../../utils/safeToSpend';
import type { HeroPart, NeedsYouItem } from '../../ui/Summaries';
import {
  accountCardKind,
  accountHasCard,
  computeAccount90dSparkline,
  isLiquidAccount,
  latestTransactions,
} from '../../../utils/accountsModel';
import { holdsMoney } from '../../../utils/accountScope';
import { convertToMain, getMainCurrency, parseLocalDate, safeRound } from '../../../utils';
import { DURATION_OPTIONS, FORECAST_DURATION_OPTIONS } from '../../../constants';
import { SidePanel } from '../../ui/Overlays';
import { Button } from '../../ui/Actions';
import { Amount } from '../../ui/Money';
import { Sparkline } from '../../ui/Display';
import { Switch } from '../../ui/Fields';
import { AccountMark } from '../../ui/Summaries';
import { MerchantLogo } from '../../EntityIcon';
import CardFace from '../../CardFace';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

export type OverviewInspectorKind =
  | 'wealth'
  | 'triage'
  | 'safeToSpend'
  | 'netWorth'
  | 'accounts'
  | 'activity'
  | 'cards';

export interface OverviewInspectorsProps {
  active: { kind: OverviewInspectorKind; cardId?: string } | null;
  onClose: () => void;
  // Shared
  currency: Currency;
  accounts: Account[];
  transactions: Transaction[];
  recentTransactions: DisplayTransaction[];
  conversionRates?: Partial<Record<Currency, number>>;
  toDisplay: (amount: number, from: Currency) => number;
  eurToDisplay: (eur: number) => number;
  displayToEur: (val: number) => number;
  onOpenAccount: (id: string) => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  onAddTransaction: () => void;
  onTransactionClick: (tx: DisplayTransaction) => void;
  onQuickCategorize: (tx: DisplayTransaction, categoryName: string) => void;
  expenseCategories: Category[];
  // Wealth hero
  netWorthDisplay: number;
  netWorthChangeDisplay: number | null;
  periodLabel: string;
  heroParts: HeroPart[];
  debtsDisplay: number;
  // Triage
  needsYouItems: NeedsYouItem[];
  likelyCount: number;
  onConfirmLikely: () => void;
  // Safe to spend
  safeToSpend: SafeToSpend;
  onCushionChange: (amountEur: number) => void;
  // Net worth trajectory
  netWorthData: { name: string; value?: number; forecast?: number }[];
  goals: FinancialGoal[];
  duration: Duration;
  setDuration: (d: Duration) => void;
  forecastDuration: ForecastDuration;
  setForecastDuration: (d: ForecastDuration) => void;
  showForecast: boolean;
  setShowForecast: (v: boolean) => void;
  showGoals: boolean;
  setShowGoals: (v: boolean) => void;
  showLifeEvents: boolean;
  setShowLifeEvents: (v: boolean) => void;
  onManageLifeEvents: () => void;
}

const TITLES: Record<OverviewInspectorKind, { title: string; description: string }> = {
  wealth: { title: 'Net worth', description: 'Balance sheet breakdown' },
  triage: { title: 'Needs you', description: 'Unified action queue' },
  safeToSpend: { title: 'Safe to spend', description: 'Cushion, bills & what-if check' },
  netWorth: { title: 'Net worth trajectory', description: 'History, forecast & floor' },
  accounts: { title: 'Accounts', description: 'Balances, segments & 90-day trends' },
  activity: { title: 'Recent activity', description: 'Search, filter & quick categorise' },
  cards: { title: 'Cards', description: 'Limits, cycles & recent charges' },
};

const shortIso = (iso: string) =>
  parseLocalDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const OverviewInspectors: React.FC<OverviewInspectorsProps> = props => {
  const { active, onClose } = props;
  const meta = active ? TITLES[active.kind] : TITLES.wealth;

  return (
    <SidePanel
      isOpen={!!active}
      onClose={onClose}
      title={meta.title}
      description={meta.description}
      width={480}
    >
      {active?.kind === 'wealth' && <WealthInspectorBody {...props} />}
      {active?.kind === 'triage' && <TriageInspectorBody {...props} />}
      {active?.kind === 'safeToSpend' && <SafeToSpendInspectorBody {...props} />}
      {active?.kind === 'netWorth' && <NetWorthInspectorBody {...props} />}
      {active?.kind === 'accounts' && <AccountsInspectorBody {...props} />}
      {active?.kind === 'activity' && <ActivityInspectorBody {...props} />}
      {active?.kind === 'cards' && <CardsInspectorBody {...props} initialCardId={active.cardId} />}
    </SidePanel>
  );
};

/* ---------- 1. Wealth Balance Sheet Inspector ---------- */
const WealthInspectorBody: React.FC<OverviewInspectorsProps> = ({
  netWorthDisplay,
  netWorthChangeDisplay,
  periodLabel,
  heroParts,
  debtsDisplay,
  currency,
  setCurrentPage,
  onClose,
}) => {
  const totalAssets = heroParts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const absDebt = Math.abs(debtsDisplay);
  const gross = totalAssets + absDebt;
  const equityPct = gross > 0 ? Math.round((totalAssets / gross) * 100) : 100;
  const colors = ['#34D399', '#38BDF8', '#FBBF24', '#FB7185'];

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5 space-y-3">
        <p className="type-caption text-muted">Total net worth</p>
        <p className="tabular-nums text-4xl font-bold tracking-tight text-ink">
          <Amount value={netWorthDisplay} currency={currency} />
        </p>
        {netWorthChangeDisplay !== null && (
          <p className={cn('type-caption font-semibold', netWorthChangeDisplay >= 0 ? 'text-money-in' : 'text-money-out')}>
            <Amount value={netWorthChangeDisplay} currency={currency} tone="flow" /> {periodLabel}
          </p>
        )}
        {gross > 0 && (
          <div className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-line/60 p-0.5">
            {heroParts.map((p, idx) =>
              p.value > 0 ? (
                <span key={p.label} className="h-full rounded-full" style={{ width: `${(p.value / gross) * 100}%`, backgroundColor: colors[idx % 3] }} />
              ) : null
            )}
            {absDebt > 0 && (
              <span className="h-full rounded-full" style={{ width: `${(absDebt / gross) * 100}%`, backgroundColor: colors[3] }} />
            )}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
          <div><div className="text-muted">Assets</div><div className="mt-0.5 font-bold tabular-nums text-ink"><Amount value={totalAssets} currency={currency} /></div></div>
          <div><div className="text-muted">Debts</div><div className="mt-0.5 font-bold tabular-nums text-money-out"><Amount value={absDebt > 0 ? -absDebt : 0} currency={currency} /></div></div>
          <div><div className="text-muted">Equity</div><div className="mt-0.5 font-bold tabular-nums text-money-in">{equityPct}%</div></div>
        </div>
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {heroParts.map((p, idx) => {
          const share = totalAssets > 0 ? ((Math.max(0, p.value) / totalAssets) * 100).toFixed(1) : '0.0';
          return (
            <li key={p.label} className="flex items-center justify-between px-4 py-3 text-sm">
              <span className="flex items-center gap-2.5">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: colors[idx % 3] }} />
                <span className="font-semibold text-ink">{p.label}</span>
                <span className="text-xs text-muted">{share}%</span>
              </span>
              <Amount value={p.value} currency={currency} className="font-bold tabular-nums text-ink" />
            </li>
          );
        })}
        <li className="flex items-center justify-between px-4 py-3 text-sm">
          <span className="flex items-center gap-2.5">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: colors[3] }} />
            <span className="font-semibold text-ink">Debts</span>
          </span>
          <Amount value={absDebt > 0 ? -absDebt : 0} currency={currency} tone="loss" className="font-bold tabular-nums" />
        </li>
      </ul>

      <div className="grid grid-cols-2 gap-2.5">
        <Button variant="secondary" onPress={() => { onClose(); setCurrentPage('Accounts'); }}>Open Accounts</Button>
        <Button variant="primary" onPress={() => { onClose(); setCurrentPage('Investments'); }}>Open Investments</Button>
      </div>
    </div>
  );
};

/* ---------- 2. Unified Triage Inspector ---------- */
const TriageInspectorBody: React.FC<OverviewInspectorsProps> = ({
  needsYouItems,
  likelyCount,
  onConfirmLikely,
  onClose,
}) => {
  const waiting = needsYouItems.filter(item => item.count > 0);

  return (
    <div className="space-y-4">
      {likelyCount > 0 && (
        <Button
          block
          variant="primary"
          size="lg"
          onPress={() => {
            onClose();
            onConfirmLikely();
          }}
        >
          Confirm {likelyCount} likely match{likelyCount === 1 ? '' : 'es'}
        </Button>
      )}
      {waiting.length === 0 ? (
        <div className="rounded-[22px] border border-money-in/25 bg-money-in-soft/50 p-6 text-center">
          <p className="text-xl font-bold text-money-in">All clear</p>
          <p className="mt-1 text-xs text-muted">Bills, categories, transfers and tasks are all caught up.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
          {waiting.map(item => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  item.onOpen();
                }}
                className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-inset"
              >
                <span className="font-semibold text-ink">{item.label}</span>
                <span className="flex items-center gap-2">
                  <span className="rounded-full bg-inset px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
                    {item.count}
                  </span>
                  <Icon name="ChevronRight" size={16} className="text-muted" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/* ---------- 3. Safe to Spend Inspector ---------- */
const SafeToSpendInspectorBody: React.FC<OverviewInspectorsProps> = ({
  safeToSpend,
  currency,
  eurToDisplay,
  displayToEur,
  onCushionChange,
  onOpenAccount,
  onClose,
}) => {
  const [simulatedPaid, setSimulatedPaid] = useState<Set<string>>(() => new Set());
  const [whatIfRaw, setWhatIfRaw] = useState('');

  const displayCushion = Math.round(eurToDisplay(safeToSpend.cushion));
  const sliderMax = Math.max(1500, Math.ceil((displayCushion + 500) / 500) * 500);

  const paidBackEur = safeToSpend.payments.reduce((sum, p, i) => {
    const key = `${p.date}-${p.description}-${i}`;
    return simulatedPaid.has(key) ? sum + p.amount : sum;
  }, 0);

  const adjustedUpcomingEur = Math.max(0, safeToSpend.upcoming - paidBackEur);
  const adjustedAmountEur = safeRound(safeToSpend.cash - adjustedUpcomingEur - safeToSpend.cushion, 2);
  const adjustedPerDayEur = adjustedAmountEur > 0 ? safeRound(adjustedAmountEur / safeToSpend.daysLeft, 2) : 0;

  const whatIfEur = displayToEur(Math.max(0, Number(whatIfRaw.replace(',', '.')) || 0));
  const afterWhatIfEur = safeRound(adjustedAmountEur - whatIfEur, 2);
  const afterWhatIfPerDayEur = afterWhatIfEur > 0 ? safeRound(afterWhatIfEur / safeToSpend.daysLeft, 2) : 0;

  const cashDisplay = Math.max(1, eurToDisplay(safeToSpend.cash));
  const safePct = adjustedAmountEur > 0 ? Math.max(4, Math.round((eurToDisplay(adjustedAmountEur) / cashDisplay) * 100)) : 0;
  const billsPct = Math.round((eurToDisplay(adjustedUpcomingEur) / cashDisplay) * 100);
  const cushionPct = Math.max(0, 100 - safePct - billsPct);

  const togglePaid = (key: string) => {
    setSimulatedPaid(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-5 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="type-caption text-muted">Available to spend</p>
            <p className={cn('tabular-nums text-4xl font-bold tracking-tight', adjustedAmountEur < 0 ? 'text-money-out' : 'text-ink')}>
              <Amount value={eurToDisplay(adjustedAmountEur)} currency={currency} />
            </p>
          </div>
          <span className={cn('rounded-full px-3 py-1 text-xs font-bold tabular-nums', adjustedAmountEur < 0 ? 'bg-money-out-soft text-money-out' : 'bg-money-in-soft text-money-in')}>
            {adjustedAmountEur < 0 ? 'Over budget' : <><Amount value={eurToDisplay(adjustedPerDayEur)} currency={currency} /> / day</>}
          </span>
        </div>
        <div className="flex h-2.5 w-full gap-1 overflow-hidden rounded-full bg-line/60 p-0.5">
          <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${safePct}%` }} />
          <div className="h-full rounded-full bg-sky-500 transition-all duration-300" style={{ width: `${billsPct}%` }} />
          <div className="h-full rounded-full bg-amber-400 transition-all duration-300" style={{ width: `${cushionPct}%` }} />
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div><div className="text-muted">Cash</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(safeToSpend.cash)} currency={currency} /></div></div>
          <div><div className="text-muted">Bills</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(-adjustedUpcomingEur)} currency={currency} /></div></div>
          <div><div className="text-muted">Cushion</div><div className="font-bold tabular-nums text-ink"><Amount value={eurToDisplay(-safeToSpend.cushion)} currency={currency} /></div></div>
        </div>
      </div>

      {/* Safety Cushion Slider */}
      <div className="rounded-[20px] border border-line p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">Safety cushion</h3>
            <p className="text-xs text-muted">Held back before calculating safe spend</p>
          </div>
          <span className="tabular-nums text-base font-bold text-ink">
            <Amount value={eurToDisplay(safeToSpend.cushion)} currency={currency} />
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={sliderMax}
          step={50}
          value={Math.min(sliderMax, Math.max(0, displayCushion))}
          aria-label="Safety cushion amount"
          onChange={e => onCushionChange(Math.round(displayToEur(Number(e.target.value)) * 100) / 100)}
          className="h-2 w-full cursor-pointer accent-primary"
        />
        <div className="flex gap-2">
          {[0, 250, 500, 1000].map(preset => (
            <button
              key={preset}
              type="button"
              onClick={() => onCushionChange(Math.round(displayToEur(preset) * 100) / 100)}
              className={cn(
                'flex-1 cursor-pointer rounded-full py-1.5 text-xs font-bold transition-colors',
                Math.abs(displayCushion - preset) < 1
                  ? 'bg-primary text-on-primary'
                  : 'bg-inset text-ink hover:bg-line'
              )}
            >
              {preset === 0 ? '0' : preset.toLocaleString()}
            </button>
          ))}
        </div>
      </div>

      {/* What-If Simulator */}
      <div className="rounded-[20px] border border-line p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-ink">Can I buy this?</h3>
        <div className="flex gap-2">
          <input
            type="number"
            min={0}
            inputMode="decimal"
            value={whatIfRaw}
            onChange={e => setWhatIfRaw(e.target.value)}
            placeholder={`Amount in ${currency}`}
            aria-label="Simulated purchase amount"
            className="w-full rounded-xl border border-line bg-inset px-3 py-2 text-sm font-semibold tabular-nums text-ink outline-none focus:border-primary"
          />
          {whatIfRaw && (
            <Button variant="ghost" size="sm" onPress={() => setWhatIfRaw('')}>Reset</Button>
          )}
        </div>
        {whatIfEur > 0 ? (
          <p className="text-xs text-muted">
            {afterWhatIfEur < 0 ? (
              <span className="font-semibold text-money-out">
                Puts you <Amount value={eurToDisplay(Math.abs(afterWhatIfEur))} currency={currency} /> over your safe limit.
              </span>
            ) : (
              <>
                Leaves <strong className="text-money-in"><Amount value={eurToDisplay(afterWhatIfEur)} currency={currency} /></strong> safe ·{' '}
                <strong className="text-ink"><Amount value={eurToDisplay(afterWhatIfPerDayEur)} currency={currency} />/day</strong> until {shortIso(safeToSpend.until)}.
              </>
            )}
          </p>
        ) : (
          <p className="text-xs text-muted">Preview how a purchase shifts your daily pace.</p>
        )}
      </div>

      {/* Bills Before Payday */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-ink">Bills before {shortIso(safeToSpend.until)}</h3>
          <span className="text-xs text-muted">Check to simulate paid</span>
        </div>
        {safeToSpend.payments.length === 0 ? (
          <p className="rounded-[20px] border border-line p-4 text-xs text-muted">No upcoming bills before payday.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {safeToSpend.payments.map((p, i) => {
              const key = `${p.date}-${p.description}-${i}`;
              const checked = simulatedPaid.has(key);
              return (
                <li key={key}>
                  <label className={cn('flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-inset', checked && 'opacity-50')}>
                    <span className="flex min-w-0 items-center gap-3">
                      <input type="checkbox" checked={checked} onChange={() => togglePaid(key)} className="size-4 accent-primary" />
                      <span className="min-w-0">
                        <span className={cn('block truncate font-semibold text-ink', checked && 'line-through')}>{p.description}</span>
                        <span className="block text-[11px] text-muted">{checked ? 'Simulated paid' : `Due ${shortIso(p.date)}`}</span>
                      </span>
                    </span>
                    <Amount value={eurToDisplay(-p.amount)} currency={currency} className={cn('shrink-0 font-bold tabular-nums text-ink', checked && 'line-through')} />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Spending Accounts */}
      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">Included spending accounts</h3>
        <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
          {safeToSpend.accounts.map(acc => (
            <li key={acc.id}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAccount(acc.id);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-xs hover:bg-inset"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <AccountMark account={acc} size={26} />
                  <span className="truncate font-semibold text-ink">{acc.name}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Amount value={acc.balance} currency={acc.currency} className="font-bold tabular-nums text-ink" />
                  <Icon name="ChevronRight" size={14} className="text-muted" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

/* ---------- 4. Net Worth Trajectory Inspector ---------- */
const NetWorthInspectorBody: React.FC<OverviewInspectorsProps> = ({
  netWorthData,
  currency,
  goals,
  duration,
  setDuration,
  forecastDuration,
  setForecastDuration,
  showForecast,
  setShowForecast,
  showGoals,
  setShowGoals,
  showLifeEvents,
  setShowLifeEvents,
  onManageLifeEvents,
  onClose,
}) => {
  const [view, setView] = useState<'chart' | 'table'>('chart');

  const points = useMemo(() => {
    const out: { name: string; val: number; isProjected: boolean }[] = [];
    for (const p of netWorthData) {
      const val = p.value !== undefined ? p.value : p.forecast;
      if (val === undefined) continue;
      out.push({ name: p.name, val, isProjected: p.value === undefined && p.forecast !== undefined });
    }
    return out;
  }, [netWorthData]);

  const actualPts = points.filter(p => !p.isProjected);
  const todayVal = actualPts.length > 0 ? actualPts[actualPts.length - 1].val : points[0]?.val ?? 0;
  const endVal = points.length > 0 ? points[points.length - 1].val : 0;
  const forecastSlice = points.slice(Math.max(0, actualPts.length - 1));
  const lowest = forecastSlice.reduce((best, p) => (p.val < best.val ? p : best), forecastSlice[0] ?? { name: '', val: 0 });

  const W = 420;
  const H = 160;
  const vals = points.map(p => p.val);
  const minV = vals.length ? Math.min(...vals) : 0;
  const maxV = vals.length ? Math.max(...vals) : 100;
  const pad = Math.max((maxV - minV) * 0.14, 50);
  const yMin = minV - pad;
  const yMax = maxV + pad;
  const xOf = (i: number) => (points.length <= 1 ? W / 2 : (i / (points.length - 1)) * W);
  const yOf = (v: number) => 12 + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * (H - 24);
  const poly = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.val).toFixed(1)}`).join(' ');

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-[18px] border border-line bg-inset/60 p-3">
          <div className="text-muted">Today</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={todayVal} currency={currency} /></div>
        </div>
        <div className="rounded-[18px] border border-money-out/25 bg-money-out-soft/45 p-3">
          <div className="text-money-out">Floor</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-money-out"><Amount value={lowest?.val ?? 0} currency={currency} /></div>
        </div>
        <div className="rounded-[18px] border border-blue/25 bg-blue-soft/45 p-3">
          <div className="text-blue">End</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={endVal} currency={currency} /></div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Trajectory view</h3>
        <div className="inline-flex rounded-full bg-inset p-1 text-xs">
          {(['chart', 'table'] as const).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => setView(tab)}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 font-semibold capitalize transition-colors',
                view === tab ? 'bg-solid text-ink shadow-sm' : 'text-muted'
              )}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {view === 'chart' ? (
        <div className="overflow-hidden rounded-[20px] border border-line bg-inset/40 p-4">
          {points.length > 1 ? (
            <svg viewBox={`0 0 ${W} ${H}`} className="h-[160px] w-full" role="img" aria-label="Net worth trajectory chart">
              <line x1={0} x2={W} y1={yOf(lowest.val)} y2={yOf(lowest.val)} stroke="var(--money-out)" strokeDasharray="4 4" strokeWidth={1.2} />
              <polyline fill="none" stroke="var(--blue)" strokeWidth={2.4} strokeLinejoin="round" points={poly} />
            </svg>
          ) : (
            <p className="py-10 text-center text-xs text-muted">Not enough points to plot yet.</p>
          )}
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto rounded-[20px] border border-line">
          <table className="w-full text-xs">
            <thead className="sticky top-0 border-b border-line bg-solid text-muted">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Date</th>
                <th className="px-2 py-2 text-left font-semibold">Type</th>
                <th className="px-4 py-2 text-right font-semibold">Net worth</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {points.slice(-30).map(p => (
                <tr key={p.name}>
                  <td className="px-4 py-2 font-medium text-ink">{shortIso(p.name)}</td>
                  <td className="px-2 py-2 text-muted">{p.isProjected ? 'Forecast' : 'Actual'}</td>
                  <td className="px-4 py-2 text-right font-bold tabular-nums text-ink"><Amount value={p.val} currency={currency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Relocated Chart Options */}
      <div className="space-y-3 rounded-[20px] border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted">History range</span>
          <div className="flex flex-wrap gap-1">
            {DURATION_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDuration(opt.value)}
                className={cn(
                  'cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
                  duration === opt.value ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted">Forecast horizon</span>
          <div className="flex flex-wrap gap-1">
            {FORECAST_DURATION_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setForecastDuration(opt.value)}
                className={cn(
                  'cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
                  forecastDuration === opt.value ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2 border-t border-line pt-3">
          <Switch isSelected={showForecast} onChange={setShowForecast}>Show forecast</Switch>
          <Switch isSelected={showGoals} onChange={setShowGoals}>Show goals</Switch>
          <Switch isSelected={showLifeEvents} onChange={setShowLifeEvents}>Show life events</Switch>
        </div>
        <Button variant="soft" size="sm" icon="flag" onPress={() => { onClose(); onManageLifeEvents(); }}>
          Manage life events
        </Button>
      </div>

      {goals.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-ink">Goals in window</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {goals.slice(0, 6).map(g => (
              <li key={g.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{g.name}</span>
                  {g.date && <span className="block text-[11px] text-muted">{shortIso(g.date)}</span>}
                </span>
                <Amount value={g.amount} currency={g.currency || currency} className="shrink-0 font-bold tabular-nums text-ink" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/* ---------- 5. Accounts Inspector ---------- */
const AccountsInspectorBody: React.FC<OverviewInspectorsProps> = ({
  accounts,
  transactions,
  conversionRates,
  toDisplay,
  currency,
  onOpenAccount,
  setCurrentPage,
  onClose,
}) => {
  const [seg, setSeg] = useState<'all' | 'cash' | 'savings' | 'invest' | 'debt'>('all');

  const open = useMemo(() => accounts.filter(holdsMoney), [accounts]);
  const liquidTotal = useMemo(
    () => open.filter(isLiquidAccount).reduce((s, a) => s + toDisplay(a.balance, a.currency), 0),
    [open, toDisplay]
  );
  const assets = useMemo(
    () => open.reduce((s, a) => s + Math.max(0, toDisplay(a.balance, a.currency)), 0),
    [open, toDisplay]
  );
  const debt = useMemo(
    () => open.reduce((s, a) => s + Math.min(0, toDisplay(a.balance, a.currency)), 0),
    [open, toDisplay]
  );

  const filtered = useMemo(() => {
    const match = (a: Account) => {
      if (seg === 'cash') return a.type === 'Checking' || (a.type === 'Other Assets' && a.otherSubType === 'Cash');
      if (seg === 'savings') return a.type === 'Savings';
      if (seg === 'invest') return a.type === 'Investment';
      if (seg === 'debt') return a.type === 'Credit Card' || a.type === 'Loan' || a.type === 'Other Liabilities';
      return true;
    };
    return open.filter(match).sort((a, b) => Math.abs(toDisplay(b.balance, b.currency)) - Math.abs(toDisplay(a.balance, a.currency)));
  }, [open, seg, toDisplay]);

  const trends = useMemo(() => {
    const byAcc = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      const list = byAcc.get(tx.accountId);
      if (list) list.push(tx);
      else byAcc.set(tx.accountId, [tx]);
    }
    const map = new Map<string, { data: { value: number }[]; isPositive: boolean }>();
    for (const a of filtered) {
      const spark = computeAccount90dSparkline(a, byAcc.get(a.id) ?? [], undefined, { conversionRates });
      if (spark.sparklineData.length > 1) {
        map.set(a.id, { data: spark.sparklineData.map(p => ({ value: p.value })), isPositive: spark.isPositiveTrend });
      }
    }
    return map;
  }, [filtered, transactions, conversionRates]);

  return (
    <div className="space-y-5">
      <div className="rounded-[22px] border border-line bg-inset/60 p-4 space-y-3">
        <div>
          <p className="type-caption text-muted">Liquid cash</p>
          <p className="tabular-nums text-3xl font-bold tracking-tight text-ink"><Amount value={liquidTotal} currency={currency} /></p>
        </div>
        <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
          <div><div className="text-muted">Assets</div><div className="font-bold tabular-nums text-ink"><Amount value={assets} currency={currency} /></div></div>
          <div><div className="text-muted">Debt</div><div className="font-bold tabular-nums text-money-out"><Amount value={debt} currency={currency} /></div></div>
          <div><div className="text-muted">Net</div><div className="font-bold tabular-nums text-ink"><Amount value={assets + debt} currency={currency} /></div></div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {([
          ['all', `All (${open.length})`],
          ['cash', 'Cash'],
          ['savings', 'Savings'],
          ['invest', 'Invest'],
          ['debt', 'Debt'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSeg(id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
              seg === id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {filtered.length === 0 ? (
          <li className="p-6 text-center text-xs text-muted">No accounts in this segment.</li>
        ) : (
          filtered.map(acc => {
            const val = toDisplay(acc.balance, acc.currency);
            const trend = trends.get(acc.id);
            return (
              <li key={acc.id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccount(acc.id);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-inset"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    <AccountMark account={acc} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink">{acc.name}</span>
                      <span className="block truncate text-[11px] text-muted">{acc.financialInstitution || acc.type}</span>
                    </span>
                  </span>
                  {trend && <Sparkline data={trend.data} isPositive={trend.isPositive} width={54} height={22} />}
                  <Amount value={val} currency={currency} className={cn('shrink-0 text-xs font-bold tabular-nums', val < 0 ? 'text-money-out' : 'text-ink')} />
                </button>
              </li>
            );
          })
        )}
      </ul>

      <Button block variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts'); }}>
        Open Accounts
      </Button>
    </div>
  );
};

/* ---------- 6. Recent Activity Inspector ---------- */
const ActivityInspectorBody: React.FC<OverviewInspectorsProps> = ({
  recentTransactions,
  accounts,
  expenseCategories,
  onTransactionClick,
  onQuickCategorize,
  onAddTransaction,
  onClose,
}) => {
  const [filter, setFilter] = useState<'all' | 'review' | 'expense' | 'income' | 'recurring'>('all');
  const [query, setQuery] = useState('');
  const mainCurrency = getMainCurrency();

  const accountLookup = useMemo(() => {
    const map = new Map<string, Account>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  const isNeedsCat = (tx: DisplayTransaction) =>
    !tx.isTransfer && (!tx.category || tx.category.toLowerCase() === 'uncategorized' || tx.category.toLowerCase() === 'uncategorised');

  const reviewCount = recentTransactions.filter(isNeedsCat).length;
  const spent = recentTransactions.filter(t => !t.isTransfer && t.amount < 0).reduce((s, t) => s + Math.abs(convertToMain(t.amount, t.currency)), 0);
  const income = recentTransactions.filter(t => !t.isTransfer && t.amount > 0).reduce((s, t) => s + convertToMain(t.amount, t.currency), 0);

  const quickCats = expenseCategories.slice(0, 3).map(c => c.name);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recentTransactions.filter(t => {
      if (filter === 'review' && !isNeedsCat(t)) return false;
      if (filter === 'expense' && (t.isTransfer || t.amount >= 0)) return false;
      if (filter === 'income' && (t.isTransfer || t.amount <= 0)) return false;
      if (filter === 'recurring' && !t.recurringSourceId) return false;
      if (q && !`${t.merchant ?? ''} ${t.description} ${t.category ?? ''} ${t.accountName ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [recentTransactions, filter, query]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-[18px] border border-line bg-inset/60 p-3">
          <div className="text-muted">Spent</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink"><Amount value={-spent} currency={mainCurrency} /></div>
        </div>
        <div className="rounded-[18px] border border-money-in/25 bg-money-in-soft/45 p-3">
          <div className="text-money-in">Income</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-money-in"><Amount value={income} currency={mainCurrency} /></div>
        </div>
        <div className="rounded-[18px] border border-amber/30 bg-amber-soft/50 p-3">
          <div className="text-attention-text">To review</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink">{reviewCount}</div>
        </div>
      </div>

      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Search merchant, category, account…"
        aria-label="Search recent transactions"
        className="w-full rounded-xl border border-line bg-inset px-3.5 py-2 text-sm text-ink outline-none focus:border-primary"
      />

      <div className="flex flex-wrap gap-1.5">
        {([
          ['all', `All (${recentTransactions.length})`],
          ['review', `To review (${reviewCount})`],
          ['expense', 'Spending'],
          ['income', 'Income'],
          ['recurring', 'Recurring'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={cn(
              'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
              filter === id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
        {filtered.length === 0 ? (
          <li className="p-6 text-center text-xs text-muted">No matching transactions.</li>
        ) : (
          filtered.slice(0, 20).map(tx => {
            const needsCat = isNeedsCat(tx);
            const acc = tx.accountId ? accountLookup.get(tx.accountId) : undefined;
            const title = tx.isTransfer ? tx.transferLabel || tx.description : tx.merchant || tx.description;
            return (
              <li key={tx.id} className="px-4 py-3 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTransactionClick(tx);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <MerchantLogo merchant={tx.merchant} description={tx.description} isTransfer={!!tx.isTransfer} account={acc} size={28} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-ink">{title}</span>
                      <span className={cn('block truncate text-[11px]', needsCat ? 'font-semibold text-attention-text' : 'text-muted')}>
                        {tx.isTransfer ? 'Transfer' : needsCat ? 'Needs category' : tx.category} · {shortIso(tx.date)}
                      </span>
                    </span>
                  </span>
                  <Amount value={convertToMain(tx.amount, tx.currency)} currency={mainCurrency} tone={tx.isTransfer ? 'plain' : 'flow'} className="shrink-0 text-xs font-bold tabular-nums text-ink" />
                </button>
                {needsCat && quickCats.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-9">
                    <span className="text-[10px] text-muted">Assign:</span>
                    {quickCats.map(catName => (
                      <button
                        key={catName}
                        type="button"
                        onClick={() => onQuickCategorize(tx, catName)}
                        className="cursor-pointer rounded-full bg-amber-soft px-2.5 py-0.5 text-[10px] font-bold text-ink hover:opacity-80"
                      >
                        {catName}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>

      <Button block variant="primary" icon="add" onPress={() => { onClose(); onAddTransaction(); }}>
        Add transaction
      </Button>
    </div>
  );
};

/* ---------- 7. Cards Inspector ---------- */
const CardsInspectorBody: React.FC<OverviewInspectorsProps & { initialCardId?: string }> = ({
  accounts,
  transactions,
  currency,
  toDisplay,
  onOpenAccount,
  setCurrentPage,
  onClose,
  initialCardId,
}) => {
  const cards = useMemo(
    () => accounts.filter(accountHasCard).sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed')),
    [accounts]
  );
  const [selectedId, setSelectedId] = useState<string | undefined>(initialCardId);
  const activeCard = cards.find(c => c.id === selectedId) ?? cards[0];

  const cardTxs = useMemo(
    () => (activeCard ? latestTransactions(transactions.filter(t => t.accountId === activeCard.id && !t.isSplitParent), 5) : []),
    [activeCard, transactions]
  );

  if (!activeCard) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">No cards added yet. Add card details to any account to see it here.</p>
        <Button block variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts', 'cards'); }}>Open Accounts</Button>
      </div>
    );
  }

  const now = new Date();
  const monthSpent = transactions
    .filter(t => {
      if (t.accountId !== activeCard.id || t.amount >= 0 || t.transferId) return false;
      const d = parseLocalDate(t.date);
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d <= now;
    })
    .reduce((s, t) => s + Math.abs(toDisplay(t.amount, t.currency)), 0);

  const limit = activeCard.creditLimit ? toDisplay(activeCard.creditLimit, activeCard.currency) : 0;
  const used =
    activeCard.type === 'Credit Card'
      ? Math.abs(toDisplay(Math.min(activeCard.balance, 0), activeCard.currency))
      : monthSpent;
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const isHigh = activeCard.type === 'Credit Card' && limit > 0 && pct >= 80;

  return (
    <div className="space-y-5">
      {cards.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {cards.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedId(c.id)}
              className={cn(
                'cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                c.id === activeCard.id ? 'bg-primary text-on-primary' : 'bg-inset text-muted hover:text-ink'
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      <div className="mx-auto aspect-[1.586/1] w-full max-w-[360px]">
        <CardFace account={activeCard} />
      </div>

      <div className="rounded-[20px] border border-line bg-inset/50 p-4 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="type-caption text-muted">{activeCard.type === 'Credit Card' ? 'Balance owed' : 'Spent this month'}</p>
            <p className="tabular-nums text-2xl font-bold text-ink">
              <Amount value={used} currency={currency} />
              {limit > 0 && (
                <span className="ml-1.5 text-xs font-medium text-muted">
                  / <Amount value={limit} currency={currency} />
                </span>
              )}
            </p>
          </div>
          <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-bold', isHigh ? 'bg-money-out-soft text-money-out' : 'bg-inset text-ink')}>
            {isHigh ? `${pct}% limit` : accountCardKind(activeCard)}
          </span>
        </div>
        {limit > 0 && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-line">
            <div className={cn('h-full rounded-full transition-all', isHigh ? 'bg-money-out' : 'bg-primary')} style={{ width: `${pct}%` }} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 border-t border-line pt-2.5 text-xs">
          <div><div className="text-muted">Institution</div><div className="font-semibold text-ink">{activeCard.financialInstitution || activeCard.type}</div></div>
          <div><div className="text-muted">Account balance</div><div className="font-bold tabular-nums text-ink"><Amount value={toDisplay(activeCard.balance, activeCard.currency)} currency={currency} /></div></div>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">Latest card charges</h3>
        {cardTxs.length === 0 ? (
          <p className="rounded-[20px] border border-line p-4 text-xs text-muted">No recent transactions on this card.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[20px] border border-line">
            {cardTxs.map(tx => (
              <li key={tx.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{tx.merchant || tx.description}</span>
                  <span className="block text-[11px] text-muted">{tx.category} · {shortIso(tx.date)}</span>
                </span>
                <Amount value={toDisplay(tx.amount, tx.currency)} currency={currency} tone="flow" className="shrink-0 font-bold tabular-nums text-ink" />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Button variant="secondary" onPress={() => { onClose(); onOpenAccount(activeCard.id); }}>Open account</Button>
        <Button variant="primary" onPress={() => { onClose(); setCurrentPage('Accounts', 'cards'); }}>All {cards.length} cards</Button>
      </div>
    </div>
  );
};
