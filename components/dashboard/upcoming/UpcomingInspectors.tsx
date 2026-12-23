import React, { useMemo, useState } from 'react';
import type { Account, BillPayment, Currency, FinancialGoal, Page, RecurringTransaction, RecurringTransactionOverride, Task, Transaction } from '../../../types';
import type { CashFlowHorizonItem } from '../../../utils/dashboardPhase4Model';
import type { HorizonNext30 } from '../../CashHorizonWidget';
import type { Insight } from '../../../utils/insightsModel';
import type { CreditCardStatementEntry } from './StatementsCircuitCard';
import { buildAgendaItems } from './TodayAgendaCard';
import { useLocalDay } from '../../../hooks/useLocalDay';
import { holdsMoney } from '../../../utils/accountScope';
import { convertToMain, parseLocalDate } from '../../../utils';
import { LIQUID_ACCOUNT_TYPES } from '../../../constants';
import { Amount } from '../../ui/Money';
import { Button } from '../../ui/Actions';
import Icon from '../../ui/Icon';
import { cn } from '../../../lib/utils';

const shortDay = (iso: string) => {
  const d = parseLocalDate(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** 1 · Cash Flow Outlook Inspector */
export const CashFlowOutlookInspector: React.FC<{
  horizons: CashFlowHorizonItem[];
  initialHorizonId?: string;
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onNavigate: (page: Page) => void;
}> = ({ horizons, initialHorizonId, currency, eurToDisplay, onNavigate }) => {
  const defaultId = initialHorizonId && horizons.some(h => h.id === initialHorizonId)
    ? initialHorizonId
    : horizons[1]?.id ?? horizons[0]?.id ?? 'today';
  const [selectedId, setSelectedId] = useState(defaultId);
  const active = horizons.find(h => h.id === selectedId) ?? horizons[0];

  if (!active) {
    return <p className="text-sm text-muted">No forecast data available yet.</p>;
  }

  const confTone =
    active.confidence === 'high'
      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
      : active.confidence === 'low'
        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1.5 rounded-full bg-inset p-1">
        {horizons.map(h => (
          <button
            key={h.id}
            type="button"
            onClick={() => setSelectedId(h.id)}
            className={cn(
              'flex-1 cursor-pointer rounded-full px-3 py-1.5 text-xs font-bold transition-colors',
              h.id === active.id ? 'bg-solid text-ink shadow-xs' : 'text-muted hover:text-ink'
            )}
          >
            {h.label}
          </button>
        ))}
      </div>

      <div className="rounded-[20px] border border-line bg-surface p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-muted">
            {active.label} · {shortDay(active.date)}
          </span>
          <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize', confTone)}>
            {active.confidence} confidence
          </span>
        </div>
        <div className="tabular-nums text-3xl font-extrabold text-ink">
          <Amount value={eurToDisplay(active.balance)} currency={currency} />
        </div>
        {active.id !== 'today' && (
          <div className="text-xs font-bold tabular-nums">
            <Amount value={eurToDisplay(active.delta)} currency={currency} tone="flow" /> vs today
          </div>
        )}
      </div>

      <div className="rounded-[18px] border border-line bg-inset/60 p-4 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-muted">Lowest cash in window</span>
          <span className="font-bold tabular-nums text-ink">
            <Amount value={eurToDisplay(active.lowestInWindow)} currency={currency} tone={active.lowestInWindow < 0 ? 'loss' : 'plain'} />
          </span>
        </div>
        <p className="text-muted leading-relaxed">
          {active.confidence === 'high'
            ? 'Projected window stays above your safety threshold with confirmed scheduled entries.'
            : active.confidence === 'low'
              ? 'Cash dips below zero or relies heavily on uncertain/estimated items in this window.'
              : 'Contains estimated items or comes close to your cushion — worth reviewing upcoming bills.'}
        </p>
      </div>

      <div className="divide-y divide-line rounded-[18px] border border-line bg-surface">
        {horizons.map(h => (
          <button
            key={h.id}
            type="button"
            onClick={() => setSelectedId(h.id)}
            className={cn(
              'flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-xs transition-colors hover:bg-inset/60',
              h.id === active.id && 'bg-inset/50'
            )}
          >
            <div>
              <span className="font-bold text-ink">{h.label}</span>
              <span className="ml-2 text-muted">{shortDay(h.date)}</span>
            </div>
            <div className="text-right tabular-nums">
              <div className="font-bold text-ink">
                <Amount value={eurToDisplay(h.balance)} currency={currency} />
              </div>
              <div className="text-[11px] text-muted">
                Floor <Amount value={eurToDisplay(h.lowestInWindow)} currency={currency} />
              </div>
            </div>
          </button>
        ))}
      </div>

      <Button variant="primary" className="w-full" icon="arrow_forward" onPress={() => onNavigate('Forecasting')}>
        Open Forecasting
      </Button>
    </div>
  );
};

/** 2 · Next 30 Days Inspector */
export const Next30Inspector: React.FC<{
  next30: HorizonNext30;
  forecasts: { period: string; lowestBalance: number; date: string }[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onNavigate: (page: Page) => void;
}> = ({ next30, forecasts, currency, eurToDisplay, onNavigate }) => {
  const { expectedIn, goingOut, lowest, buffer, coverage } = next30;
  const underBuffer = !coverage && !!lowest && buffer > 0 && lowest.value < buffer;
  const gap = underBuffer && lowest ? buffer - lowest.value : 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[18px] border border-line bg-surface p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Expected in</div>
          <div className="mt-1 tabular-nums text-lg font-extrabold text-money-in">
            <Amount value={expectedIn} currency={currency} />
          </div>
        </div>
        <div className="rounded-[18px] border border-line bg-surface p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Going out</div>
          <div className="mt-1 tabular-nums text-lg font-extrabold text-money-out">
            <Amount value={goingOut} currency={currency} />
          </div>
        </div>
      </div>

      <div className="rounded-[20px] border border-line bg-surface p-4 space-y-1.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
          Lowest point {lowest ? `· ${shortDay(lowest.date)}` : ''}
        </div>
        <div className="tabular-nums text-2xl font-extrabold text-ink">
          <Amount value={lowest?.value ?? 0} currency={currency} tone={(lowest?.value ?? 0) < 0 ? 'loss' : 'plain'} />
        </div>
        {buffer > 0 && (
          <p className="text-xs text-muted">
            {underBuffer ? (
              <>
                Drops <Amount value={gap} currency={currency} className="font-bold text-money-out" /> under your{' '}
                <Amount value={buffer} currency={currency} /> buffer.
              </>
            ) : (
              <>
                Stays safely above your <Amount value={buffer} currency={currency} /> buffer.
              </>
            )}
          </p>
        )}
      </div>

      {forecasts.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Longer-horizon floors</div>
          <div className="divide-y divide-line rounded-[18px] border border-line bg-surface">
            {forecasts.map(item => (
              <div key={item.period} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-bold text-ink">{item.period}</div>
                  <div className="text-muted">{shortDay(item.date)}</div>
                </div>
                <span className="font-extrabold tabular-nums text-ink">
                  <Amount value={eurToDisplay(item.lowestBalance)} currency={currency} tone={item.lowestBalance < 0 ? 'loss' : 'plain'} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <Button variant="primary" className="w-full" icon="arrow_forward" onPress={() => onNavigate('Forecasting')}>
        Open Forecasting
      </Button>
    </div>
  );
};

/** 3 · Runway Stress-Test Inspector */
export const RunwayInspector: React.FC<{
  accounts: Account[];
  transactions: Transaction[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onOpenAccount: (id: string) => void;
}> = ({ accounts, transactions, currency, eurToDisplay, onOpenAccount }) => {
  const [cutPct, setCutPct] = useState(15);

  const { liquidAccounts, liquidTotal, monthlyBurn, baseMonths, topCategories } = useMemo(() => {
    const liqAccs = accounts.filter(a => LIQUID_ACCOUNT_TYPES.includes(a.type) && holdsMoney(a));
    const total = liqAccs.reduce((sum, a) => sum + convertToMain(a.balance, a.currency), 0);
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
    const catMap = new Map<string, number>();
    let spent = 0;

    for (const t of transactions) {
      if (t.type !== 'expense' || t.transferId || t.isSplitParent || t.isCombinedParent) continue;
      if (parseLocalDate(t.date) < ninetyDaysAgo) continue;
      const amt = Math.abs(convertToMain(t.amount, t.currency));
      spent += amt;
      const key = t.category || 'Uncategorised';
      catMap.set(key, (catMap.get(key) ?? 0) + amt / 3);
    }

    const burn = spent / 3;
    const cats = [...catMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, monthly]) => ({ name, monthly }));

    return {
      liquidAccounts: liqAccs,
      liquidTotal: total,
      monthlyBurn: burn,
      baseMonths: burn > 0 ? Math.max(0, total / burn) : null,
      topCategories: cats,
    };
  }, [accounts, transactions]);

  const adjustedBurn = monthlyBurn * (1 - cutPct / 100);
  const adjustedMonths = adjustedBurn > 0 ? Math.max(0, liquidTotal / adjustedBurn) : null;
  const gained = baseMonths !== null && adjustedMonths !== null ? adjustedMonths - baseMonths : 0;

  return (
    <div className="space-y-5">
      <div className="rounded-[20px] border border-line bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-ink">What if you cut spend by {cutPct}%?</span>
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
            +{gained.toFixed(1)} mo
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={40}
          step={5}
          value={cutPct}
          onChange={e => setCutPct(Number(e.target.value))}
          aria-label="Spend cut percentage"
          className="w-full cursor-pointer accent-emerald-500"
        />
        <div className="flex items-center justify-between text-xs text-muted tabular-nums">
          <span>
            New burn: <strong className="text-ink"><Amount value={eurToDisplay(adjustedBurn)} currency={currency} />/mo</strong>
          </span>
          <span>
            New runway: <strong className="text-ink">{adjustedMonths !== null ? `${adjustedMonths.toFixed(1)} mo` : '—'}</strong>
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
          Liquid reserve ({liquidAccounts.length})
        </div>
        <div className="divide-y divide-line rounded-[18px] border border-line bg-surface">
          {liquidAccounts.map(acc => (
            <button
              key={acc.id}
              type="button"
              onClick={() => onOpenAccount(acc.id)}
              className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-xs transition-colors hover:bg-inset/60"
            >
              <span className="truncate font-semibold text-ink">{acc.name}</span>
              <span className="shrink-0 font-bold tabular-nums text-ink">
                <Amount value={eurToDisplay(convertToMain(acc.balance, acc.currency))} currency={currency} />
              </span>
            </button>
          ))}
        </div>
      </div>

      {topCategories.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Top monthly burn drivers</div>
          <div className="divide-y divide-line rounded-[18px] border border-line bg-surface">
            {topCategories.map(cat => (
              <div key={cat.name} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <span className="truncate font-medium text-ink">{cat.name}</span>
                <span className="shrink-0 font-bold tabular-nums text-muted">
                  <Amount value={eurToDisplay(cat.monthly)} currency={currency} />/mo
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/** 4 · Insights Inbox Inspector */
export const InsightsInboxInspector: React.FC<{
  insights: Insight[];
  onDismiss: (id: string) => void;
  onNavigate: (page: Page) => void;
}> = ({ insights, onDismiss, onNavigate }) => {
  const [filter, setFilter] = useState<'all' | 'attention' | 'positive' | 'neutral'>('all');
  const shown = filter === 'all' ? insights : insights.filter(i => i.tone === filter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 rounded-full bg-inset p-1">
        {([
          { id: 'all', label: `All (${insights.length})` },
          { id: 'attention', label: 'Watch' },
          { id: 'positive', label: 'Wins' },
          { id: 'neutral', label: 'Notes' },
        ] as const).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setFilter(opt.id)}
            className={cn(
              'flex-1 cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
              filter === opt.id ? 'bg-solid text-ink shadow-xs' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-[18px] border border-line bg-inset/50 p-6 text-center text-xs text-muted">
          No signals in this filter right now.
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map(item => (
            <div key={item.id} className="rounded-[18px] border border-line bg-surface p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink">{item.title}</div>
                  {item.metric && (
                    <span className="mt-1 inline-flex rounded-full bg-inset px-2 py-0.5 text-[11px] font-bold tabular-nums text-ink">
                      {item.metric}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onDismiss(item.id)}
                  className="cursor-pointer rounded-full px-2 py-1 text-xs font-bold text-muted hover:bg-inset hover:text-ink"
                >
                  Dismiss
                </button>
              </div>
              <p className="text-xs leading-relaxed text-muted">{item.body}</p>
              {item.page && (
                <button
                  type="button"
                  onClick={() => onNavigate(item.page!)}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-primary hover:underline"
                >
                  Open {item.page} <Icon name="ChevronRight" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/** 5 · Statements Cycle Inspector */
export const StatementsCycleInspector: React.FC<{
  statements: CreditCardStatementEntry[];
  initialAccountId?: string;
  onOpenAccount: (id: string) => void;
}> = ({ statements, initialAccountId, onOpenAccount }) => {
  const defaultId = initialAccountId && statements.some(s => s.accountId === initialAccountId)
    ? initialAccountId
    : statements[0]?.accountId;
  const [selectedId, setSelectedId] = useState(defaultId);
  const st = statements.find(s => s.accountId === selectedId) ?? statements[0];

  if (!st) {
    return <p className="text-sm text-muted">No credit card statements configured yet.</p>;
  }

  const limit = st.creditLimit && st.creditLimit > 0 ? st.creditLimit : 0;
  const usedPct = limit > 0 ? Math.min(100, Math.max(0, Math.round((-st.accountBalance / limit) * 100))) : null;
  const futurePeriod = st.future ?? st.next ?? { period: 'Upcoming', balance: 0, paymentDue: '—' };
  const phases = [
    { label: 'Last statement', data: st.previous, paid: st.current.amountPaid || 0 },
    { label: 'This statement', data: st.current, paid: 0 },
    { label: 'Next statement', data: futurePeriod, paid: 0 },
  ];

  return (
    <div className="space-y-5">
      {statements.length > 1 && (
        <div className="flex flex-wrap gap-1.5 rounded-full bg-inset p-1">
          {statements.map(card => (
            <button
              key={card.accountId}
              type="button"
              onClick={() => setSelectedId(card.accountId)}
              className={cn(
                'flex-1 cursor-pointer rounded-full px-3 py-1.5 text-xs font-bold transition-colors',
                card.accountId === st.accountId ? 'bg-solid text-ink shadow-xs' : 'text-muted hover:text-ink'
              )}
            >
              {card.accountName}
            </button>
          ))}
        </div>
      )}

      {usedPct !== null && (
        <div className="rounded-[20px] border border-line bg-surface p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-muted">Credit limit used</span>
            <span className="tabular-nums text-ink">{usedPct}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-inset">
            <div
              className={cn('h-full rounded-full', usedPct >= 80 ? 'bg-money-out' : 'bg-primary')}
              style={{ width: `${usedPct}%` }}
            />
          </div>
          <div className="flex justify-between text-[11px] text-muted tabular-nums">
            <span>Limit <Amount value={limit} currency={st.currency as Currency} /></span>
            <span>Available <Amount value={Math.max(0, limit + st.accountBalance)} currency={st.currency as Currency} /></span>
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        {phases.map(p => (
          <div key={p.label} className="rounded-[18px] border border-line bg-surface p-4 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-muted">{p.label}</span>
              <span className="text-muted">Due {p.data.paymentDue}</span>
            </div>
            <div className="tabular-nums text-xl font-extrabold text-ink">
              <Amount value={Math.abs(p.data.balance)} currency={st.currency as Currency} />
            </div>
            <div className="flex items-center justify-between text-muted">
              <span>{p.data.period}</span>
              {p.label === 'Last statement' && p.data.balance < 0 && (
                <span>
                  Paid <Amount value={p.paid} currency={st.currency as Currency} className="font-bold text-ink" />
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <Button variant="primary" className="w-full" icon="arrow_forward" onPress={() => onOpenAccount(st.accountId)}>
        Open {st.accountName}
      </Button>
    </div>
  );
};

/** 6 · Today & Upcoming Agenda Inspector */
export const TodayAgendaInspector: React.FC<{
  tasks: Task[];
  recurringTransactions: RecurringTransaction[];
  bills: BillPayment[];
  goals: FinancialGoal[];
  overrides: RecurringTransactionOverride[];
  currency: Currency;
  eurToDisplay: (eur: number) => number;
  onTaskUpdate: (task: Task) => void;
  onProcessItem: (item: RecurringTransaction | BillPayment) => void;
  onNavigate: (page: Page) => void;
}> = ({
  tasks,
  recurringTransactions,
  bills,
  goals,
  overrides,
  currency,
  eurToDisplay,
  onTaskUpdate,
  onProcessItem,
  onNavigate,
}) => {
  const todayStr = useLocalDay();
  const [filter, setFilter] = useState<'all' | 'bills' | 'tasks' | 'goals'>('all');
  const items = useMemo(
    () => buildAgendaItems(todayStr, tasks, recurringTransactions, bills, goals, overrides),
    [todayStr, tasks, recurringTransactions, bills, goals, overrides]
  );

  const filtered = useMemo(() => {
    if (filter === 'bills') return items.filter(i => i.type === 'bill' || i.type === 'recurring');
    if (filter === 'tasks') return items.filter(i => i.type === 'task');
    if (filter === 'goals') return items.filter(i => i.type === 'goal');
    return items;
  }, [items, filter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 rounded-full bg-inset p-1">
        {([
          { id: 'all', label: `All (${items.length})` },
          { id: 'bills', label: 'Bills' },
          { id: 'tasks', label: 'Tasks' },
          { id: 'goals', label: 'Goals' },
        ] as const).map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setFilter(opt.id)}
            className={cn(
              'flex-1 cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors',
              filter === opt.id ? 'bg-solid text-ink shadow-xs' : 'text-muted hover:text-ink'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[18px] border border-line bg-inset/50 p-6 text-center text-xs text-muted">
          Nothing due in this filter over the next 14 days.
        </div>
      ) : (
        <div className="divide-y divide-line rounded-[18px] border border-line bg-surface">
          {filtered.map((item, idx) => {
            const late = item.daysUntil < 0;
            const label = late ? `${Math.abs(item.daysUntil)}d late` : item.daysUntil === 0 ? 'Today' : `In ${item.daysUntil}d`;
            if (item.type === 'task') {
              return (
                <div key={`t-${item.data.id}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-ink truncate">{item.data.title}</div>
                    <div className={cn('text-[11px]', late ? 'text-money-out font-semibold' : 'text-muted')}>Task · {label}</div>
                  </div>
                  <Button size="sm" variant="ghost" onPress={() => onTaskUpdate({ ...item.data, status: 'Done' })}>
                    Done
                  </Button>
                </div>
              );
            }
            if (item.type === 'goal') {
              return (
                <div key={`g-${item.data.id}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-ink truncate">{item.data.name}</div>
                    <div className="text-[11px] text-muted">Goal target · {label}</div>
                  </div>
                  <Button size="sm" variant="ghost" onPress={() => onNavigate('Goals')}>
                    Open
                  </Button>
                </div>
              );
            }
            const isBill = item.type === 'bill';
            const data = item.data as BillPayment | RecurringTransaction;
            const incoming = isBill ? (data as BillPayment).type === 'deposit' : (data as RecurringTransaction).type === 'income';
            const eurAmt = convertToMain(Math.abs(data.amount), (data as { currency?: Currency }).currency || 'EUR');
            return (
              <div key={`${item.type}-${data.id}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-ink truncate">{data.description}</div>
                  <div className={cn('text-[11px]', late ? 'text-money-out font-semibold' : 'text-muted')}>
                    {isBill ? 'Bill' : 'Recurring'} · {label}
                  </div>
                </div>
                <span className="shrink-0 font-extrabold tabular-nums text-ink">
                  <Amount value={eurToDisplay(incoming ? eurAmt : -eurAmt)} currency={currency} tone="flow" />
                </span>
                <Button size="sm" variant="secondary" onPress={() => onProcessItem(data)}>
                  {isBill ? 'Pay' : 'Post'}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      <Button variant="primary" className="w-full" icon="arrow_forward" onPress={() => onNavigate('Schedule & Bills')}>
        Open Schedule &amp; Bills
      </Button>
    </div>
  );
};
