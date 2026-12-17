import React, { useMemo, useState } from 'react';
import { parseLocalDate, getMainCurrency } from '../utils';
import { addDays, iso } from '../utils/scheduleModel';
import type { EventCertainty, EventKind, ForecastDay, ForecastEvent } from '../utils/forecastModel';
import { useIsMobile } from '../hooks/useIsMobile';
import { cn } from '../lib/utils';
import { Badge, ShowMore } from './ui/Display';
import { Switch, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Select } from './ui/Pickers';

const PAGE = 60;
const KIND_LABEL = { recurring: 'Recurring', bill: 'One-time', loan: 'Loan', card: 'Card', property: 'Property', goal: 'Goal', ledger: 'Booked' };

type ListFilter = 'all' | 'income' | 'expenses' | 'goals' | 'overdue' | 'dips';

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'income', label: 'Income' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'goals', label: 'Goals' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'dips', label: 'Under buffer' },
];

const canMove = (event: ForecastEvent) => (event.kind === 'recurring' || event.kind === 'bill') && !event.occurrence?.isReadOnly;

interface ForecastListProps {
  days: ForecastDay[];
  cushion?: number;
  accountName: (id?: string) => string | undefined;
  onOpen: (event: ForecastEvent) => void;
  onMove?: (event: ForecastEvent, toDate: string) => void;
}

const shortDate = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const monthLabel = (key: string) => parseLocalDate(`${key}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

type Mark = 'global' | 'month' | null;

interface Row { event: ForecastEvent; day: ForecastDay; mark: Mark }
interface Month { key: string; low: ForecastDay; rows: Row[] }

const MARK_STYLE: Record<Exclude<Mark, null>, string> = {
  global: 'bg-money-out-soft',
  month: 'bg-amber-soft',
};

/**
 * The forecast as a ledger, grouped by month: date, where it comes from, what it is, the amount, the balance after
 * it, and what kind of item it is. The lowest balance overall and in each month are marked (FCT-07).
 */
const CERTAINTY_LABELS: Record<EventCertainty, string> = {
  confirmed: 'Booked',
  contractual: 'Contractual',
  scheduled: 'Scheduled',
  planned: 'Goal plan',
  conditional: 'Conditional',
  estimated: 'Estimate',
};

const CERTAINTY_TONES: Record<EventCertainty, 'positive' | 'blue' | 'neutral' | 'attention'> = {
  confirmed: 'positive',
  contractual: 'blue',
  scheduled: 'neutral',
  planned: 'blue',
  conditional: 'attention',
  estimated: 'attention',
};

const ForecastList: React.FC<ForecastListProps> = ({ days, cushion = 0, accountName, onOpen, onMove }) => {
  const mainCurrency = getMainCurrency();
  const isPhone = useIsMobile();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ListFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | EventKind>('all');
  const [certaintyFilter, setCertaintyFilter] = useState<'all' | EventCertainty>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('all');
  const [overriddenOnly, setOverriddenOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const day of days) {
      for (const e of day.events) set.add(e.native.currency);
    }
    return [...set].sort();
  }, [days]);

  const { months, overall } = useMemo(() => {
    const lows = new Map<string, ForecastDay>();
    let global: ForecastDay | undefined;
    for (const day of days) {
      if (!global || day.total < global.total) global = day;
      const key = day.date.slice(0, 7);
      const current = lows.get(key);
      if (!current || day.total < current.total) lows.set(key, day);
    }
    const text = search.trim().toLowerCase();
    const matchesFilter = (event: ForecastEvent) => {
      if (filter === 'income' && event.amount <= 0) return false;
      if (filter === 'expenses' && !(event.amount < 0 && event.kind !== 'goal')) return false;
      if (filter === 'goals' && event.kind !== 'goal') return false;
      if (filter === 'overdue' && !event.overdue) return false;
      if (filter === 'dips' && !(event.balanceAfter < cushion)) return false;
      if (sourceFilter !== 'all' && event.kind !== sourceFilter) return false;
      if (certaintyFilter !== 'all' && event.certainty !== certaintyFilter) return false;
      if (currencyFilter !== 'all' && event.native.currency !== currencyFilter) return false;
      if (overriddenOnly && !event.overridden) return false;
      return true;
    };
    const grouped = new Map<string, Month>();
    for (const day of days) {
      const events = day.events.filter(event => matchesFilter(event) && (!text || event.description.toLowerCase().includes(text)));
      if (events.length === 0) continue;
      const key = day.date.slice(0, 7);
      const low = lows.get(key)!;
      const month = grouped.get(key) ?? { key, low, rows: [] };
      events.forEach((event, index) => {
        // The balance is lowest at the end of its day, so the mark goes on the day's last event.
        const isLast = index === events.length - 1 && events.length === day.events.length;
        const mark: Mark = isLast && day.date === low.date ? (global && day.date === global.date ? 'global' : 'month') : null;
        month.rows.push({ event, day, mark });
      });
      grouped.set(key, month);
    }
    return { months: [...grouped.values()], overall: global };
  }, [days, search, filter, sourceFilter, certaintyFilter, currencyFilter, overriddenOnly, cushion]);

  let remaining = limit;
  const visible = months.map(month => {
    const rows = month.rows.slice(0, Math.max(0, remaining));
    remaining -= rows.length;
    return { ...month, rows };
  }).filter(month => month.rows.length > 0);
  const total = months.reduce((sum, month) => sum + month.rows.length, 0);

  const origin = (event: ForecastEvent) => {
    const from = accountName(event.accountId);
    const to = accountName(event.toAccountId);
    return from && to ? `${from} to ${to}` : from ?? to ?? '';
  };

  const markBadge = (mark: Mark) => mark === 'global' ? <Badge tone="negative">Global lowest</Badge> : mark === 'month' ? <Badge tone="attention">Month's lowest</Badge> : null;

  const monthHeader = (month: Month) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 className="type-section-title text-ink">{monthLabel(month.key)}</h3>
      <p className="type-caption flex flex-wrap items-center gap-x-2 text-muted">
        <span>Lowest <span className="whitespace-nowrap text-ink"><Amount value={month.low.total} currency={getMainCurrency()} /></span> on {shortDate(month.low.date)}</span>
        {overall && month.low.date === overall.date && <Badge tone="negative">Global lowest</Badge>}
      </p>
    </div>
  );

  return (
    <section aria-label="Forecast list" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <TextInput className="w-full max-w-sm" label="Search the forecast" value={search} onChange={value => { setSearch(value); setLimit(PAGE); }} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter forecast items">
          {FILTERS.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setFilter(item.id); setLimit(PAGE); }}
              className={cn(
                'type-caption cursor-pointer rounded-full px-3 py-1 font-medium transition-colors',
                filter === item.id
                  ? 'bg-pill text-on-pill'
                  : 'bg-inset text-muted hover:bg-line/40 hover:text-ink'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3 border-b border-line pb-3">
        <Select
          className="w-40"
          label="Source"
          value={sourceFilter}
          onChange={v => { setSourceFilter(String(v) as 'all' | EventKind); setLimit(PAGE); }}
          options={[
            { id: 'all', label: 'All sources' },
            { id: 'recurring', label: 'Recurring' },
            { id: 'bill', label: 'One-time bills' },
            { id: 'loan', label: 'Loans' },
            { id: 'card', label: 'Cards' },
            { id: 'property', label: 'Property' },
            { id: 'goal', label: 'Goals' },
            { id: 'ledger', label: 'Booked future' },
          ]}
        />
        <Select
          className="w-40"
          label="Certainty"
          value={certaintyFilter}
          onChange={v => { setCertaintyFilter(String(v) as 'all' | EventCertainty); setLimit(PAGE); }}
          options={[
            { id: 'all', label: 'All certainty' },
            { id: 'confirmed', label: 'Booked' },
            { id: 'contractual', label: 'Contractual' },
            { id: 'scheduled', label: 'Scheduled' },
            { id: 'estimated', label: 'Estimate' },
            { id: 'conditional', label: 'Conditional' },
            { id: 'planned', label: 'Goal plan' },
          ]}
        />
        {availableCurrencies.length > 1 && (
          <Select
            className="w-32"
            label="Currency"
            value={currencyFilter}
            onChange={v => { setCurrencyFilter(String(v)); setLimit(PAGE); }}
            options={[
              { id: 'all', label: 'All FX' },
              ...availableCurrencies.map(c => ({ id: c, label: c })),
            ]}
          />
        )}
        <div className="pb-1.5">
          <Switch isSelected={overriddenOnly} onChange={v => { setOverriddenOnly(v); setLimit(PAGE); }}>
            Overridden only
          </Switch>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="type-body text-muted">Nothing matches.</p>
      ) : (
        <div className="space-y-6">
          {visible.map(month => isPhone ? (
            <section key={month.key} aria-label={monthLabel(month.key)} className="space-y-2">
              {monthHeader(month)}
              <ul className="divide-y divide-line">
                {month.rows.map(({ event, mark }) => (
                  <li key={event.key} className={cn('rounded-[var(--radius-md)]', mark && `${MARK_STYLE[mark]} px-2`)}>
                    <button type="button" onClick={() => onOpen(event)} className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 py-2 text-left">
                      <span className="min-w-0">
                        <span className="type-body-strong block truncate text-ink">{event.description}</span>
                        <span className="type-caption block truncate text-muted">{[shortDate(event.date), KIND_LABEL[event.kind], origin(event)].filter(Boolean).join(', ')}</span>
                        {mark && <span className="mt-1 inline-block">{markBadge(mark)}</span>}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="type-figure-row block text-ink"><Amount value={event.amount} currency={mainCurrency} tone="flow" /></span>
                        {event.native.currency !== mainCurrency && (
                          <span className="type-caption block text-muted"><Amount value={event.native.amount} currency={event.native.currency} tone="flow" /></span>
                        )}
                        <span className="type-caption block text-muted">Leaves <Amount value={event.balanceAfter} currency={mainCurrency} /></span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <div key={month.key} className="space-y-2">
              {monthHeader(month)}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0">
                  <caption className="sr-only">{monthLabel(month.key)}</caption>
                  <colgroup>
                    <col className="w-[96px]" />
                    <col className="w-[14%]" />
                    <col />
                    <col className="w-[100px]" />
                    <col className="w-[124px]" />
                    <col className="w-[84px]" />
                  </colgroup>
                  <thead>
                    <tr className="type-label border-b border-line text-muted">
                      <th scope="col" className="h-9 px-3 text-left font-semibold">Date</th>
                      <th scope="col" className="h-9 px-3 text-left font-semibold">Origin</th>
                      <th scope="col" className="h-9 px-3 text-left font-semibold">Description</th>
                      <th scope="col" className="h-9 px-3 text-right font-semibold">Amount</th>
                      <th scope="col" className="h-9 px-3 text-right font-semibold">Projected balance</th>
                      <th scope="col" className="h-9 px-3 text-left font-semibold">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {month.rows.map(({ event, mark }) => (
                      <tr key={event.key} className={cn('group cursor-pointer hover:bg-inset', mark && MARK_STYLE[mark])} onClick={() => onOpen(event)}>
                        <td className="h-14 border-t border-line px-3 type-body whitespace-nowrap text-ink">{shortDate(event.date)}</td>
                        <td className="h-14 truncate border-t border-line px-3 type-body text-muted">{origin(event)}</td>
                        <td className="h-14 border-t border-line px-3">
                          <button type="button" onClick={e => { e.stopPropagation(); onOpen(event); }} className="type-body-strong flex w-full min-w-0 cursor-pointer items-center gap-1.5 truncate text-left text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-[var(--focus)]">
                            <span className="truncate">{event.description}</span>
                            {event.overridden && <Badge tone="attention">Override</Badge>}
                            {event.certainty && (event.certainty === 'estimated' || event.certainty === 'conditional' || event.certainty === 'confirmed') && (
                              <Badge tone={CERTAINTY_TONES[event.certainty]}>{CERTAINTY_LABELS[event.certainty]}</Badge>
                            )}
                            {event.overdue && <Badge tone="attention">Overdue</Badge>}
                          </button>
                        </td>
                        <td className="type-figure-row h-12 border-t border-line px-3 text-right whitespace-nowrap text-ink">
                          <span className="block"><Amount value={event.amount} currency={mainCurrency} tone="flow" /></span>
                          {event.native.currency !== mainCurrency && (
                            <span className="type-caption block text-muted"><Amount value={event.native.amount} currency={event.native.currency} tone="flow" /></span>
                          )}
                        </td>
                        <td className="h-14 border-t border-line px-3 text-right">
                          <span className="type-figure-row block whitespace-nowrap text-ink"><Amount value={event.balanceAfter} currency={getMainCurrency()} /></span>
                          {mark && <span className="mt-0.5 inline-flex">{markBadge(mark)}</span>}
                        </td>
                        <td className="h-14 border-t border-line px-3 type-caption text-muted">
                          <div className="flex items-center justify-between gap-2">
                            <span>{KIND_LABEL[event.kind]}</span>
                            {onMove && canMove(event) && (
                              <button
                                type="button"
                                title="Move 1 week later"
                                onClick={e => { e.stopPropagation(); onMove(event, iso(addDays(parseLocalDate(event.date), 7))); }}
                                className="type-caption cursor-pointer rounded-full border border-line bg-solid px-2 py-0.5 font-medium text-ink opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:border-line-strong"
                              >
                                +1w
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <ShowMore remaining={total - limit} onPress={() => setLimit(value => value + PAGE)} />
        </div>
      )}
    </section>
  );
};

export default ForecastList;
