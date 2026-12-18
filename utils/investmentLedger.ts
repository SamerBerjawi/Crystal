import type { Account, Currency, InvestmentEventStatus, InvestmentEventType, InvestmentTransaction, Warrant } from '../types';
import { round2, safeMultiply } from '../utils';
import { effectiveEventType, type UnresolvedInvestmentEvent } from './investmentEngine';
import { normalizeTicker } from './investmentInstruments';

export type ActivityEventGroup = 'all' | 'trades' | 'income' | 'corporate' | 'transfers' | 'grants' | 'unresolved';

export interface InvestmentActivityRow {
  id: string;
  date: string;
  settlementDate?: string;
  symbol: string;
  name: string;
  eventType: InvestmentEventType;
  kindLabel: string;
  quantity: number;
  price: number;
  fee: number;
  withholding: number;
  grossNative: number;
  netNative: number;
  currency: Currency;
  accountId?: string;
  accountName?: string;
  instrumentId?: string;
  linkedTransactionId?: string;
  status: InvestmentEventStatus;
  unresolvedReason?: string;
  isGrant: boolean;
  trade?: InvestmentTransaction;
  grant?: Warrant;
}

const EVENT_LABELS: Record<InvestmentEventType, string> = {
  buy: 'Buy',
  sell: 'Sell',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  dividend: 'Dividend',
  interest: 'Interest',
  reinvestment: 'Reinvestment',
  fee: 'Fee',
  withholding: 'Withholding',
  grant: 'Grant',
  vest: 'Vest',
  split: 'Split',
  reverse_split: 'Reverse split',
  spinoff: 'Spin-off',
  merger: 'Merger',
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
  redemption: 'Redemption',
  exercise: 'Exercise',
  expiry: 'Expiry',
  valuation: 'Valuation',
  opening_position: 'Opening position',
  correction: 'Correction',
};

export function eventGroupOf(eventType: InvestmentEventType): Exclude<ActivityEventGroup, 'all' | 'unresolved'> {
  if (eventType === 'grant' || eventType === 'vest' || eventType === 'exercise' || eventType === 'expiry') return 'grants';
  if (eventType === 'dividend' || eventType === 'interest' || eventType === 'reinvestment' || eventType === 'withholding') return 'income';
  if (eventType === 'deposit' || eventType === 'withdrawal' || eventType === 'transfer_in' || eventType === 'transfer_out') return 'transfers';
  if (eventType === 'split' || eventType === 'reverse_split' || eventType === 'spinoff' || eventType === 'merger' || eventType === 'opening_position' || eventType === 'correction') return 'corporate';
  return 'trades';
}

export function buildInvestmentActivityRows(params: {
  trades: InvestmentTransaction[];
  warrants: Warrant[];
  accounts: Account[];
  today: string;
  unresolvedEvents?: UnresolvedInvestmentEvent[];
  currencyOf?: (symbol: string) => Currency;
}): InvestmentActivityRow[] {
  const accountNames = new Map(params.accounts.map(a => [a.id, a.name]));
  const unresolvedById = new Map((params.unresolvedEvents ?? []).map(u => [u.eventId, u]));
  const currencyOf = params.currencyOf ?? (() => 'EUR' as Currency);

  const rows: InvestmentActivityRow[] = [];

  for (const tx of params.trades) {
    const et = effectiveEventType(tx);
    const day = (tx.effectiveDate ?? tx.tradeDate ?? tx.date ?? '').slice(0, 10);
    const q = Number(tx.quantity) || 0;
    const p = Number(tx.price) || 0;
    const fee = Number(tx.fee) || 0;
    const withholding = Number(tx.withholding) || 0;
    const grossNative = tx.grossAmount ?? (et === 'dividend' || et === 'interest' || et === 'fee' || et === 'withholding' ? (p > 0 && q > 0 ? safeMultiply(q, p) : p) : safeMultiply(q, p));
    const netNative = tx.netAmount ?? (et === 'buy' ? grossNative + fee : Math.max(0, grossNative - fee - withholding));
    const unresolved = unresolvedById.get(tx.id);
    const status: InvestmentEventStatus = unresolved
      ? 'unresolved'
      : tx.status
        ? tx.status
        : day > params.today
          ? 'future'
          : 'booked';

    rows.push({
      id: tx.id,
      date: day || tx.date,
      settlementDate: tx.settlementDate,
      symbol: normalizeTicker(tx.symbol),
      name: tx.name || tx.symbol,
      eventType: et,
      kindLabel: EVENT_LABELS[et] ?? et,
      quantity: q,
      price: p,
      fee,
      withholding,
      grossNative,
      netNative,
      currency: tx.currency ?? 'EUR',
      accountId: tx.accountId,
      accountName: tx.accountId ? accountNames.get(tx.accountId) : undefined,
      instrumentId: tx.instrumentId,
      linkedTransactionId: tx.linkedTransactionId,
      status,
      unresolvedReason: unresolved?.detail,
      isGrant: et === 'grant',
      trade: tx,
    });
  }

  for (const w of params.warrants) {
    const day = (w.grantDate || '').slice(0, 10);
    const curr = w.grantCurrency ?? currencyOf(w.isin);
    const q = Number(w.quantity) || 0;
    const p = Number(w.grantPrice) || 0;
    const gross = safeMultiply(q, p);
    const status: InvestmentEventStatus = day > params.today ? 'future' : 'booked';
    rows.push({
      id: w.id,
      date: day,
      symbol: normalizeTicker(w.isin),
      name: w.name || w.isin,
      eventType: 'grant',
      kindLabel: 'Grant',
      quantity: q,
      price: p,
      fee: 0,
      withholding: 0,
      grossNative: gross,
      netNative: gross,
      currency: curr,
      accountId: w.accountId,
      accountName: w.accountId ? accountNames.get(w.accountId) : undefined,
      status,
      isGrant: true,
      grant: w,
    });
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export interface ActivityFilter {
  search?: string;
  accountId?: string;
  symbol?: string;
  eventGroup?: ActivityEventGroup;
  status?: InvestmentEventStatus | 'all';
  fromDate?: string;
  toDate?: string;
}

export function filterInvestmentActivity(rows: InvestmentActivityRow[], filter: ActivityFilter): InvestmentActivityRow[] {
  const q = filter.search?.trim().toLowerCase() ?? '';
  return rows.filter(row => {
    if (filter.eventGroup && filter.eventGroup !== 'all') {
      if (filter.eventGroup === 'unresolved') {
        if (row.status !== 'unresolved') return false;
      } else if (eventGroupOf(row.eventType) !== filter.eventGroup) {
        return false;
      }
    }
    if (filter.status && filter.status !== 'all' && row.status !== filter.status) return false;
    if (filter.accountId && filter.accountId !== 'all' && row.accountId !== filter.accountId) return false;
    if (filter.symbol && normalizeTicker(row.symbol) !== normalizeTicker(filter.symbol)) return false;
    if (filter.fromDate && row.date < filter.fromDate) return false;
    if (filter.toDate && row.date > filter.toDate) return false;
    if (q) {
      const hay = `${row.symbol} ${row.name} ${row.kindLabel} ${row.accountName ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function groupInvestmentActivity(
  rows: InvestmentActivityRow[],
  groupBy: 'month' | 'account' | 'instrument' | 'eventType',
): { key: string; label: string; items: InvestmentActivityRow[] }[] {
  const map = new Map<string, { label: string; items: InvestmentActivityRow[] }>();
  for (const row of rows) {
    let key: string;
    let label: string;
    if (groupBy === 'account') {
      key = row.accountId ?? 'unassigned';
      label = row.accountName ?? 'Unassigned account';
    } else if (groupBy === 'instrument') {
      key = row.instrumentId ?? row.symbol;
      label = `${row.name} (${row.symbol})`;
    } else if (groupBy === 'eventType') {
      key = row.eventType;
      label = row.kindLabel;
    } else {
      key = row.date.slice(0, 7);
      label = key;
    }
    const bucket = map.get(key) ?? { label, items: [] };
    bucket.items.push(row);
    map.set(key, bucket);
  }
  return [...map.entries()].map(([key, val]) => ({ key, ...val }));
}

const safeCsvCell = (value: string | number): string => {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const s = String(value ?? '');
  const escaped = /^[\t\r\n]|^\s*[=+@-]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(escaped) ? `"${escaped.replace(/"/g, '""')}"` : escaped;
};

export function exportInvestmentActivityCsv(rows: InvestmentActivityRow[], reportingCurrency: Currency): string {
  const header = [
    'Date',
    'Settlement Date',
    'Type',
    'Status',
    'Symbol',
    'Name',
    'Account',
    'Quantity',
    'Price',
    'Fee',
    'Withholding',
    'Net Amount',
    'Currency',
    `Reporting Currency (${reportingCurrency})`,
    'Linked Transaction ID',
  ].map(safeCsvCell).join(',');

  const body = rows.map(r => [
    r.date,
    r.settlementDate ?? '',
    r.kindLabel,
    r.status,
    r.symbol,
    r.name,
    r.accountName ?? '',
    r.quantity,
    round2(r.price),
    round2(r.fee),
    round2(r.withholding),
    round2(r.netNative),
    r.currency,
    reportingCurrency,
    r.linkedTransactionId ?? '',
  ].map(safeCsvCell).join(','));

  return [header, ...body].join('\n') + '\n';
}
