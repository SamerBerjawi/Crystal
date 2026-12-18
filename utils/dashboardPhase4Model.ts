import type { Transaction } from '../types';
import { convertToMain, parseLocalDate, safeAdd, safeRound, toLocalISOString } from '../utils';
import type { ForecastDay, ForecastEvent } from './forecastModel';

export type HorizonId = 'today' | '30d' | '90d' | '1y';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface CashFlowHorizonItem {
  id: HorizonId;
  label: string;
  date: string;
  balance: number;
  delta: number;
  trend: 'up' | 'down' | 'flat';
  lowestInWindow: number;
  confidence: ConfidenceLevel;
}

export interface UpcomingEventItem {
  id: string;
  date: string;
  dueDate: string;
  description: string;
  amount: number;
  direction: 'in' | 'out';
  group: string;
  overdue: boolean;
  certainty?: ForecastEvent['certainty'];
}

export interface UpcomingEventsSummary {
  incoming: UpcomingEventItem[];
  outgoing: UpcomingEventItem[];
  all: UpcomingEventItem[];
  totalIn: number;
  totalOut: number;
  net: number;
}

export interface TimelineEntry {
  id: string;
  date: string;
  title: string;
  amount: number;
  source: 'posted' | 'forecast' | 'goal';
  overdue?: boolean;
  subtitle?: string;
}

export interface TimelineDayGroup {
  date: string;
  bucket: 'past' | 'today' | 'future';
  net: number;
  entries: TimelineEntry[];
}

export type CalendarDotKind = 'income' | 'bill' | 'goal' | 'expense';

export interface CalendarPreviewItem {
  id: string;
  title: string;
  amount: number;
  kind: CalendarDotKind;
}

export interface CalendarPreviewDay {
  date: string;
  dayOfMonth: number;
  isToday: boolean;
  dots: CalendarDotKind[];
  items: CalendarPreviewItem[];
}

export interface CalendarPreviewMonth {
  year: number;
  month: number;
  monthLabel: string;
  leadingEmptyDays: number;
  days: CalendarPreviewDay[];
}

export const addDaysIso = (iso: string, offsetDays: number): string => {
  const d = parseLocalDate(iso);
  return toLocalISOString(new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays));
};

const dayCash = (day: ForecastDay): number => day.cash ?? day.total;

export function computeCashFlowSnapshot(
  forecastDays: ForecastDay[],
  todayIso: string,
  cushion = 0,
): CashFlowHorizonItem[] {
  const specs: { id: HorizonId; label: string; offsetDays: number }[] = [
    { id: 'today', label: 'Today', offsetDays: 0 },
    { id: '30d', label: '30d', offsetDays: 30 },
    { id: '90d', label: '90d', offsetDays: 90 },
    { id: '1y', label: '1Y', offsetDays: 365 },
  ];

  if (forecastDays.length === 0) {
    return specs.map(s => ({
      id: s.id,
      label: s.label,
      date: addDaysIso(todayIso, s.offsetDays),
      balance: 0,
      delta: 0,
      trend: 'flat',
      lowestInWindow: 0,
      confidence: 'medium',
    }));
  }

  const findDayOnOrBefore = (targetIso: string): ForecastDay => {
    let best = forecastDays[0];
    for (const day of forecastDays) {
      if (day.date <= targetIso) best = day;
      else break;
    }
    return best;
  };

  const todayDay = findDayOnOrBefore(todayIso);
  const todayBalance = safeRound(dayCash(todayDay), 2);

  return specs.map(spec => {
    const targetIso = addDaysIso(todayIso, spec.offsetDays);
    const targetDay = findDayOnOrBefore(targetIso);
    const balance = safeRound(dayCash(targetDay), 2);
    const delta = safeRound(balance - todayBalance, 2);
    const trend: CashFlowHorizonItem['trend'] =
      delta > 0.01 ? 'up' : delta < -0.01 ? 'down' : 'flat';

    const windowDays = spec.offsetDays === 0
      ? [targetDay]
      : forecastDays.filter(d => d.date >= todayIso && d.date <= targetIso);
    const activeWindow = windowDays.length > 0 ? windowDays : [targetDay];
    const lowestInWindow = safeRound(Math.min(...activeWindow.map(dayCash)), 2);

    const events = activeWindow.flatMap(d => d.events);
    const softCount = events.filter(e => e.certainty === 'conditional' || e.certainty === 'estimated').length;
    const softRatio = events.length > 0 ? softCount / events.length : 0;

    let confidence: ConfidenceLevel = 'high';
    if (lowestInWindow < 0 || softRatio > 0.4) {
      confidence = 'low';
    } else if (lowestInWindow < cushion || softCount > 0) {
      confidence = 'medium';
    }

    return {
      id: spec.id,
      label: spec.label,
      date: targetDay.date,
      balance,
      delta,
      trend,
      lowestInWindow,
      confidence,
    };
  });
}

function classifyUpcomingGroup(event: ForecastEvent): string {
  const desc = event.description.toLowerCase();
  if (event.amount > 0) {
    if (/salary|payroll|wage|paycheck/.test(desc)) return 'Salary';
    if (/dividend|yield|coupon/.test(desc)) return 'Dividend';
    if (/refund|reimburse|cashback/.test(desc)) return 'Refund';
    if (event.transferInfo || /transfer/.test(desc)) return 'Transfer';
    return 'Income';
  }
  if (/mortgage/.test(desc)) return 'Mortgage';
  if (event.kind === 'loan' || /loan/.test(desc)) return 'Loan';
  if (event.sourceDomain === 'warrant-tax' || /\btax\b/.test(desc)) return 'Tax';
  if (event.kind === 'card' || /credit card|statement/.test(desc)) return 'Card';
  if (/insurance/.test(desc)) return 'Insurance';
  if (event.kind === 'goal') return 'Goal';
  if (event.kind === 'recurring') return 'Subscription';
  return 'Bill';
}

export function buildUpcomingEvents(
  forecastEvents: ForecastEvent[],
  todayIso: string,
  daysAhead = 30,
): UpcomingEventsSummary {
  const endIso = addDaysIso(todayIso, daysAhead);
  const all: UpcomingEventItem[] = forecastEvents
    .filter(e => e.amount !== 0 && (e.overdue || (e.date >= todayIso && e.date <= endIso)))
    .map(e => ({
      id: e.key,
      date: e.overdue ? todayIso : e.date,
      dueDate: e.dueDate || e.date,
      description: e.description,
      amount: safeRound(e.amount, 2),
      direction: (e.amount > 0 ? 'in' : 'out') as 'in' | 'out',
      group: classifyUpcomingGroup(e),
      overdue: e.overdue,
      certainty: e.certainty,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || Math.abs(b.amount) - Math.abs(a.amount));

  const incoming = all.filter(e => e.direction === 'in');
  const outgoing = all.filter(e => e.direction === 'out');
  const totalIn = safeRound(incoming.reduce((sum, e) => safeAdd(sum, e.amount), 0), 2);
  const totalOut = safeRound(outgoing.reduce((sum, e) => safeAdd(sum, Math.abs(e.amount)), 0), 2);
  const net = safeRound(totalIn - totalOut, 2);

  return { incoming, outgoing, all, totalIn, totalOut, net };
}

export function buildFinancialTimeline(
  transactions: Transaction[],
  forecastEvents: ForecastEvent[],
  todayIso: string,
  options?: { pastDays?: number; futureDays?: number },
): TimelineDayGroup[] {
  const pastDays = options?.pastDays ?? 7;
  const futureDays = options?.futureDays ?? 14;
  const startIso = addDaysIso(todayIso, -pastDays);
  const endIso = addDaysIso(todayIso, futureDays);

  const byDate = new Map<string, TimelineEntry[]>();
  const push = (date: string, entry: TimelineEntry) => {
    const list = byDate.get(date) ?? [];
    list.push(entry);
    byDate.set(date, list);
  };

  for (const tx of transactions) {
    if (tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment) continue;
    if (tx.date < startIso || tx.date > todayIso) continue;
    const raw = Math.abs(convertToMain(tx.amount, tx.currency));
    const amount = safeRound(tx.type === 'income' ? raw : -raw, 2);
    if (amount === 0) continue;
    push(tx.date, {
      id: `tx-${tx.id}`,
      date: tx.date,
      title: tx.merchant || tx.description || tx.category || 'Transaction',
      amount,
      source: 'posted',
      subtitle: tx.category || undefined,
    });
  }

  for (const ev of forecastEvents) {
    if (ev.amount === 0) continue;
    const date = ev.overdue ? todayIso : ev.date;
    if (date < todayIso || date > endIso) continue;
    push(date, {
      id: `fc-${ev.key}`,
      date,
      title: ev.description,
      amount: safeRound(ev.amount, 2),
      source: ev.kind === 'goal' ? 'goal' : 'forecast',
      overdue: ev.overdue,
      subtitle: ev.kind === 'goal' ? 'Goal' : classifyUpcomingGroup(ev),
    });
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => {
      const sorted = [...entries].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
      const net = safeRound(sorted.reduce((sum, item) => safeAdd(sum, item.amount), 0), 2);
      const bucket: TimelineDayGroup['bucket'] =
        date < todayIso ? 'past' : date === todayIso ? 'today' : 'future';
      return { date, bucket, net, entries: sorted };
    });
}

export function buildCalendarPreview(
  transactions: Transaction[],
  forecastEvents: ForecastEvent[],
  referenceDate: Date,
): CalendarPreviewMonth {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const todayIso = toLocalISOString(referenceDate);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthStartIso = toLocalISOString(new Date(year, month, 1));
  const monthEndIso = toLocalISOString(new Date(year, month, daysInMonth));
  const leadingEmptyDays = (new Date(year, month, 1).getDay() + 6) % 7;
  const monthLabel = referenceDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const dayItems = new Map<string, CalendarPreviewItem[]>();
  const pushItem = (date: string, item: CalendarPreviewItem) => {
    const list = dayItems.get(date) ?? [];
    list.push(item);
    dayItems.set(date, list);
  };

  for (const tx of transactions) {
    if (tx.transferId || tx.isSplitParent || tx.isCombinedParent || tx.isMarketAdjustment) continue;
    if (tx.date < monthStartIso || tx.date > monthEndIso) continue;
    const raw = Math.abs(convertToMain(tx.amount, tx.currency));
    const amount = safeRound(tx.type === 'income' ? raw : -raw, 2);
    if (amount === 0) continue;
    pushItem(tx.date, {
      id: `tx-${tx.id}`,
      title: tx.merchant || tx.description || tx.category || 'Transaction',
      amount,
      kind: tx.type === 'income' ? 'income' : 'expense',
    });
  }

  for (const ev of forecastEvents) {
    if (ev.amount === 0) continue;
    const date = ev.date;
    if (date < monthStartIso || date > monthEndIso) continue;
    const kind: CalendarDotKind =
      ev.kind === 'goal' ? 'goal' : ev.amount > 0 ? 'income' : 'bill';
    pushItem(date, {
      id: `fc-${ev.key}`,
      title: ev.description,
      amount: safeRound(ev.amount, 2),
      kind,
    });
  }

  const dotOrder: CalendarDotKind[] = ['bill', 'income', 'goal', 'expense'];
  const days: CalendarPreviewDay[] = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const date = toLocalISOString(new Date(year, month, d));
    const items = dayItems.get(date) ?? [];
    const present = new Set(items.map(i => i.kind));
    const dots = dotOrder.filter(k => present.has(k)).slice(0, 3);
    days.push({
      date,
      dayOfMonth: d,
      isToday: date === todayIso,
      dots,
      items: [...items].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
    });
  }

  return { year, month, monthLabel, leadingEmptyDays, days };
}
