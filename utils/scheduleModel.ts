import invoiceSchedule from '../server/src/invoiceSchedule';
import businessDays from '../server/src/businessDays';
import { v4 as uuidv4 } from 'uuid';
import { collectReversedTransactionIds, collectSplitParentIds, isRestatedForBalance } from './balanceEngine';
import { invoiceCashAccounts, invoicePaymentIds } from './invoicesModel';
import Big from 'big.js';
import type {
  ScheduledPayment,
  Account, BillPayment, Category, Currency, Invoice, LoanPaymentOverrides, PaymentTerm, RecurrenceFrequency, RecurringTransaction,
  RecurringTransactionOverride, ScheduledIncomeDetails, ScheduledItem, Transaction, WeekendAdjustment,
} from '../types';
import {
  adjustDateForWeekend, advanceRecurrenceDate, collectAllocatedLoanTransactions, convertCurrency, generateSyntheticCreditCardPayments, generateSyntheticCardFees,
  generateSyntheticLoanPayments, generateSyntheticPropertyTransactions, normalizeCurrency, parseLocalDate, round2, safeAdd, safeRound, safeSubtract, toLocalISOString,
} from '../utils';
import { currencyDigits } from './currencies';
import { collectCreditCardAllocations } from './creditCardModel';
import { ASSET_TYPES } from '../constants';
import { overrideConflicts, type SourceValues } from './occurrenceOverrides';

/*
 * Schedule model. One occurrence engine for recurring
 * items, one-time bills and the payments that come from accounts (loan installments, card settlements, property
 * costs): dated occurrences, which of them are already paid, and the figures the Schedule page shows. Pure, so it is
 * unit tested (tests/unit/scheduleModel.test.ts).
 */

export type OccurrenceSource = 'recurring' | 'bill' | 'loan' | 'card' | 'property';
export type OccurrenceStatus = 'overdue' | 'today' | 'upcoming' | 'paid' | 'skipped';
/** What an occurrence does to your money: comes in, goes out, or moves between your own accounts (S-01). */
export type Flow = 'in' | 'out' | 'move';

export interface Occurrence {
  /** `sourceId|originalDate`: stable across overrides. */
  key: string;
  source: OccurrenceSource;
  invoiceId?: string;
  goalId?: string;
  invoiceTermId?: string;
  sourceId: string;
  /** The date the series puts it on (before weekend rule and overrides): the key of an override. */
  originalDate: string;
  /** The date it actually lands on. */
  date: string;
  /** Positive, in `currency`. The sign comes from `flow`. */
  amount: number;
  currency: Currency;
  flow: Flow;
  type: RecurringTransaction['type'] | BillPayment['type'];
  description: string;
  merchant?: string;
  category?: string;
  accountId?: string;
  toAccountId?: string;
  status: OccurrenceStatus;
  isOverride: boolean;
  /** Payments that come from an account (loan, card, property): changed on that account, not here. */
  isReadOnly: boolean;
  matchedTransactionId?: string;
  reopeningReason?: BillPayment['reopeningReason'];
  /** Amount already allocated by a partial settlement transaction (when remaining > 0). */
  allocatedAmount?: number;
  /** Original full occurrence amount before partial allocation reduction. */
  originalAmount?: number;
  /** For synthetic loan/lending installments: principal and interest breakdown in `currency`. */
  principalAmount?: number;
  interestAmount?: number;
  loanInstallmentNumber?: number;
  series?: RecurringTransaction;
  bill?: BillPayment;
  /** Planning 3.0 override state (P1-03): the stored override, the source values beside it, and conflicts. */
  override?: RecurringTransactionOverride;
  sourceValues?: SourceValues;
  conflicts?: ('amount' | 'date' | 'accountId')[];
  /** Excluded from the forecast by the user; never regenerated as open. */
  suppressed?: boolean;
  /** Resolved by hand without ledger evidence: closed, but no cash moved. */
  manualResolution?: boolean;
}

export interface OccurrenceInput {
  recurring: RecurringTransaction[];
  overrides: RecurringTransactionOverride[];
  bills: BillPayment[];
  invoices?: Invoice[];
  categories?: Category[];
  includeUndatedReceivables?: boolean;
  includeDistantCommitments?: boolean;
  accounts: Account[];
  transactions: Transaction[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  /** Inclusive range of dates to list. */
  from: Date;
  to: Date;
  today: Date;
  /**
   * Recurring occurrences older than this many days that were never paid are left out. Bank-synced payments are
   * not always linked to their series, so an unlimited look-back would list every month since the series began.
   * Unpaid one-time bills are always listed (they have Expire).
   */
  overdueDays?: number;
  /** Payments from accounts (loans, cards, property). Default true. */
  includeSynthetic?: boolean;
  /** Forecast can include confirmed later settlements without moving the calendar reference date. */
  settlementThrough?: string;
}

export const iso = (d: Date) => toLocalISOString(d);

/** Series that count: paused ones are left out of totals, forecasts and reminders (D-093). */
export const liveSeries = <T extends { pausedAt?: string }>(series: T[]) => series.filter(rt => !rt.pausedAt);
const dayMs = 24 * 60 * 60 * 1000;
const daysBetween = (a: string, b: string) => Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / dayMs);
export const addDays = (d: Date, n: number) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };

export const sourceOfSeries = (rt: Pick<RecurringTransaction, 'id' | 'isSynthetic'>): OccurrenceSource => {
  if (!rt.isSynthetic) return 'recurring';
  if (rt.id.startsWith('loan-pmt-')) return 'loan';
  if (rt.id.startsWith('cc-pmt-') || rt.id.startsWith('cc-fee-')) return 'card';
  if (rt.id.startsWith('prop-')) return 'property';
  return 'recurring';
};

/** The account a payment from an account belongs to (the loan, the card, the property). */
export const owningAccountId = (rt: RecurringTransaction): string | undefined => {
  const source = sourceOfSeries(rt);
  if (source === 'loan') return rt.id.replace(/^loan-pmt-/, '').replace(/-\d+$/, '');
  if (source === 'card') return rt.id.startsWith('cc-fee-') ? rt.accountId : rt.toAccountId;
  if (source === 'property') return rt.id.replace(/^prop-[a-z]+-/, '');
  return undefined;
};

const isAssetAccount = (a?: Account) => !!a && ASSET_TYPES.includes(a.type);

/**
 * In, out or a move (S-01). A transfer between two of your assets moves money; into a card, a loan or an account
 * outside Crystal it goes out; from outside (or from a loan) into an asset it comes in.
 */
export const classifyFlow = (
  type: Occurrence['type'], accountId: string | undefined, toAccountId: string | undefined, accountsById: Map<string, Account>,
): Flow => {
  if (type === 'income' || type === 'deposit') return 'in';
  if (type === 'expense' || type === 'payment') return 'out';
  const from = accountId ? accountsById.get(accountId) : undefined;
  const to = toAccountId ? accountsById.get(toAccountId) : undefined;
  const fromAsset = isAssetAccount(from);
  const toAsset = isAssetAccount(to);
  if (fromAsset && toAsset) return 'move';
  if (fromAsset) return 'out';
  if (toAsset) return 'in';
  return 'move';
};

/** Signed amount of an occurrence for totals: + in, − out, 0 for a move. */
export const netOf = (o: Pick<Occurrence, 'flow' | 'amount'>) => (o.flow === 'in' ? o.amount : o.flow === 'out' ? -o.amount : 0);

/** Days between two occurrences of a series, roughly (for the matching window). */
export const periodDays = (frequency: RecurrenceFrequency, interval = 1): number => {
  const step = Math.max(1, interval || 1);
  switch (frequency) {
    case 'daily': return step;
    case 'weekly': return 7 * step;
    case 'biweekly': return 14 * step;
    case 'yearly': return 365 * step;
    default: return 30 * step;
  }
};

/** Monthly cost of a series (N2): what it adds up to in an average month. */
export const monthlyEquivalent = (rt: Pick<RecurringTransaction, 'amount' | 'frequency' | 'frequencyInterval'>): number => {
  const step = Math.max(1, rt.frequencyInterval || 1);
  const perYear = rt.frequency === 'daily' ? 365 : rt.frequency === 'weekly' ? 52 : rt.frequency === 'biweekly' ? 26 : rt.frequency === 'yearly' ? 1 : 12;
  return round2((Math.abs(rt.amount) * perYear) / 12 / step);
};

interface RawOccurrence { originalDate: string; date: string; amount: number; baseAmount: number; description: string; isOverride: boolean; isSkipped: boolean; override?: RecurringTransactionOverride; scheduledDate: string }

/** Returns the effective unsigned amount for a series occurrence on `occurrenceDate` (A61 effective-dated price changes). */
export const effectiveSeriesAmountForDate = (
  rt: Pick<RecurringTransaction, 'amount' | 'subscriptionDetails'>,
  occurrenceDate: string,
): number => {
  const history = rt.subscriptionDetails?.priceHistory;
  if (!history?.length) return round2(Math.abs(rt.amount));
  let matchedDate = '';
  let matchedAmount: number | undefined;
  for (const rev of history) {
    if (rev.effectiveDate <= occurrenceDate && rev.effectiveDate >= matchedDate) {
      matchedDate = rev.effectiveDate;
      matchedAmount = round2(Math.abs(rev.amount));
    }
  }
  return matchedAmount !== undefined ? matchedAmount : round2(Math.abs(rt.amount));
};

/** Every occurrence of one series between `fromStr` and `toStr` by effective date, skipped ones included. */
const expandSeries = (rt: RecurringTransaction, fromStr: string, toStr: string, overrides: Map<string, RecurringTransactionOverride>): RawOccurrence[] => {
  const result: RawOccurrence[] = [];
  const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  const endStr = rt.endDate || null;
  let next = parseLocalDate(rt.nextDueDate);
  // An override can move an occurrence up to a week either way, so scan a little wider than the range.
  const padding = businessDays.closureScanPadding(rt.nonBusinessDates) || 7;
  const scanFrom = iso(addDays(parseLocalDate(fromStr), -padding));
  let guard = 0;
  while (iso(next) < scanFrom && guard++ < 20000) next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
  const scanTo = iso(addDays(parseLocalDate(toStr), padding));
  guard = 0;
  while (guard++ < 20000) {
    const raw = iso(next);
    if (raw > scanTo || (endStr && raw > endStr)) break;
    const override = overrides.get(`${rt.id}|${raw}`);
    const scheduledDate = adjustDateForWeekend(raw, rt.weekendAdjustment, rt.nonBusinessDates);
    const date = override?.date || scheduledDate;
    const baseAmount = effectiveSeriesAmountForDate(rt, raw);
    if (date >= fromStr && date <= toStr) {
      result.push({
        originalDate: raw,
        date,
        amount: override?.amount !== undefined ? Math.abs(override.amount) : baseAmount,
        baseAmount,
        description: override?.description || rt.description,
        isOverride: !!override,
        isSkipped: !!override?.isSkipped,
        override,
        scheduledDate,
      });
    }
    next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
  }
  return result;
};

/** Propose by occurrence order. The editor must obtain a separate decision for each row. */
export function proposeSeriesOverrideRemaps(
  prior: RecurringTransaction, splitDate: string, successor: RecurringTransaction, overrides: RecurringTransactionOverride[],
) {
  const relevant = overrides.filter(override => override.recurringTransactionId === prior.id && override.originalDate >= splitDate)
    .sort((a, b) => a.originalDate.localeCompare(b.originalDate));
  if (!relevant.length) return [];
  const first = (series: RecurringTransaction, date: string) =>
    iso(addDays(parseLocalDate(date), -(businessDays.closureScanPadding(series.nonBusinessDates) || 7)));
  const last = relevant[relevant.length - 1].originalDate;
  const lastOriginal = iso(addDays(parseLocalDate(last), businessDays.closureScanPadding(prior.nonBusinessDates) || 7));
  const originalDates = expandSeries(prior, first(prior, splitDate), lastOriginal, new Map());
  const indexes = new Map(originalDates.filter(row => row.originalDate >= splitDate).map((row, index) => [row.originalDate, index]));
  const successorStart = prior.id === successor.id && splitDate > successor.nextDueDate ? splitDate : successor.nextDueDate;
  const nextDates = expandSeries(successor, first(successor, successorStart),
    iso(addDays(parseLocalDate(successorStart), 1827)), new Map()).filter(row => row.originalDate >= successorStart);
  return relevant.map(override => {
    const index = indexes.get(override.originalDate);
    const target = index === undefined || override.manualResolution || (override.amount !== undefined && prior.currency !== successor.currency)
      ? undefined : nextDates[index];
    return { override, target };
  });
}

/** Show only affected overrides, and never replace another override at a proposed date. */
export function proposeInPlaceOverrideRemaps(
  prior: RecurringTransaction, draft: RecurringTransaction, fromDate: string, overrides: RecurringTransactionOverride[],
) {
  const shape = (series: RecurringTransaction) => [series.startDate, series.nextDueDate, series.frequency,
    series.frequencyInterval || 1, series.dueDateOfMonth, series.weekendAdjustment, series.nonBusinessDates, series.currency];
  if (JSON.stringify(shape(prior)) === JSON.stringify(shape(draft))) return [];
  const occupied = new Set(overrides.filter(override => override.recurringTransactionId === prior.id)
    .map(override => override.originalDate));
  return proposeSeriesOverrideRemaps(prior, fromDate, draft, overrides).flatMap(row => {
    if (row.target?.originalDate === row.override.originalDate) return [];
    return [{ ...row, target: row.target && !occupied.has(row.target.originalDate) ? row.target : undefined }];
  });
}

export interface MatchableOccurrence {
  key: string;
  source?: OccurrenceSource;
  sourceId: string;
  originalDate: string;
  date: string;
  amount?: number;
  currency?: Currency;
  type?: Occurrence['type'];
  accountId?: string;
  toAccountId?: string;
  merchant?: string;
  description?: string;
  status?: OccurrenceStatus;
  bill?: BillPayment;
}

export interface MatchPaidOptions {
  explicitBillsOnly?: boolean;
  /** Transaction IDs already allocated by authoritative domain engines (e.g. credit card FIFO, loan amortization). */
  preAllocatedTxIds?: ReadonlySet<string>;
  /** Transfer IDs already allocated by authoritative domain engines. */
  preAllocatedTransferIds?: ReadonlySet<string>;
  /**
   * When true, synthetic `cc-pmt-*` and `loan-pmt-*` occurrences are already reconciled by their
   * domain engines against posted transactions and must not be heuristically re-matched against
   * posted transactions (prevents duplicate reconciliation, REVIEW-001 / REVIEW-002).
   */
  domainReconciledSynthetic?: boolean;
  accounts?: Account[];
}

export interface OccurrenceAllocation {
  status: 'paid' | 'partial';
  transactionId: string;
  allocatedAmount: number;
  remainingAmount: number;
}

export interface MatchPaidDetailedResult {
  /** Occurrences fully settled (`remainingAmount <= 0.01`): maps occurrence key -> primary transaction id. */
  paid: Map<string, string>;
  usedTxIds: ReadonlySet<string>;
  /** Full or partial allocations keyed by occurrence key. */
  allocations: Map<string, OccurrenceAllocation>;
  /** Explicit links that failed domain validation (account, currency, direction, classification, reversal, transfer). */
  invalidExplicitLinks: Set<string>;
}

/**
 * Validates whether a candidate Ledger transaction is eligible to satisfy an explicit link to `occ`
 * across all REVIEW-004 invariants: account, currency, direction, classification, transfer identity,
 * reversal status, pending status, and occurrence identity.
 * Returns the effective positive payment amount in `occ.currency`, or `null` when invalid.
 */
export function validateExplicitTransactionLink(
  occ: MatchableOccurrence,
  tx: Transaction,
  txByTransferId: ReadonlyMap<string, Transaction[]>,
  reversedTxIds: ReadonlySet<string>,
  rt?: RecurringTransaction,
): number | null {
  if (
    tx.isPending ||
    tx.isReversed ||
    reversedTxIds.has(tx.id) ||
    tx.isBalanceAdjustment ||
    tx.isMarketAdjustment ||
    tx.isSplitParent ||
    tx.isCombinedParent ||
    tx.amount === 0
  ) {
    return null;
  }

  const effType = occ.type ?? rt?.type ?? 'expense';
  const expectedAccountId = occ.accountId ?? (rt?.accountId && rt.accountId !== 'external' ? rt.accountId : undefined);
  const expectedToAccountId = occ.toAccountId ?? rt?.toAccountId;
  const expectedCurrency = occ.currency ?? rt?.currency;

  if (effType === 'transfer') {
    if (!tx.transferId || tx.transferId.startsWith('spare-')) return null;
    const group = txByTransferId.get(tx.transferId) ?? [tx];
    if (group.some(leg => leg.isPending || leg.isReversed || reversedTxIds.has(leg.id))) return null;
    const fromLeg = group.find(l => l.type === 'expense' && l.amount < 0);
    const toLeg = group.find(l => l.type === 'income' && l.amount > 0);
    if (!fromLeg || !toLeg) return null;
    if (expectedAccountId && fromLeg.accountId !== expectedAccountId) return null;
    if (expectedToAccountId && toLeg.accountId !== expectedToAccountId) return null;

    if (!expectedCurrency || fromLeg.currency === expectedCurrency) return Math.abs(fromLeg.amount);
    if (toLeg.currency === expectedCurrency) return Math.abs(toLeg.amount);
    return round2(convertCurrency(Math.abs(fromLeg.amount), fromLeg.currency, expectedCurrency));
  }

  // Non-transfer obligations must not be satisfied by internal transfer legs.
  if (tx.transferId) return null;

  const expectIncome = effType === 'income' || effType === 'deposit';
  if (expectIncome) {
    if (tx.type !== 'income' || tx.amount <= 0) return null;
  } else {
    if (tx.type !== 'expense' || tx.amount >= 0) return null;
  }

  if (expectedAccountId && tx.accountId !== expectedAccountId) return null;
  if (expectedCurrency && tx.currency && tx.currency !== expectedCurrency) return null;

  return Math.abs(tx.amount);
}

/**
 * Full deterministic reconciliation engine returning both full and partial allocations (REVIEW-001, REVIEW-004).
 *
 * Guarantees:
 * - Transactions/transfers already allocated by authoritative domain engines (credit cards, loans) are never double-allocated.
 * - Explicit links are validated against account, currency, direction, classification, reversal, pending status, transfer identity, and amount.
 * - Partial payments reduce remaining obligations rather than falsely marking the full obligation paid.
 * - Total allocated amount across all explicit and heuristic matches never exceeds a transaction's or transfer's available amount.
 * - Both sides of a transfer can never be allocated independently to unrelated obligations.
 */
/** Every payment linked to a bill: the first link, then any further ones, without repeats (P2-03). */
export const billLinkIds = (bill: Pick<BillPayment, 'linkedTransactionId' | 'linkedTransactionIds'>): string[] =>
  [...new Set([bill.linkedTransactionId, ...(bill.linkedTransactionIds ?? [])].filter((id): id is string => !!id))];

export const matchPaidDetailed = (
  occurrences: MatchableOccurrence[],
  transactions: Transaction[],
  series: Map<string, RecurringTransaction>,
  options: MatchPaidOptions = {},
): MatchPaidDetailedResult => {
  const paid = new Map<string, string>();
  const allocations = new Map<string, OccurrenceAllocation>();
  const invalidExplicitLinks = new Set<string>();

  const usedTxIds = new Set<string>(options.preAllocatedTxIds ?? []);
  const usedTransferIds = new Set<string>(options.preAllocatedTransferIds ?? []);

  const activeOccurrences = occurrences
    .filter(o => o.status !== 'skipped' && o.status !== 'paid')
    .sort((a, b) => a.originalDate.localeCompare(b.originalDate) || a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  if (activeOccurrences.length === 0 || transactions.length === 0) {
    return { paid, allocations, invalidExplicitLinks, usedTxIds };
  }

  const sortedTxs = [...transactions]
    .filter(tx => !tx.isPending && !tx.isReversed)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (sortedTxs.length === 0) return { paid, allocations, invalidExplicitLinks, usedTxIds };

  const reversedTxIds = collectReversedTransactionIds(transactions);
  const txById = new Map(sortedTxs.map(t => [t.id, t]));
  const txByTransferId = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (!tx.transferId) continue;
    const list = txByTransferId.get(tx.transferId);
    if (list) list.push(tx);
    else txByTransferId.set(tx.transferId, [tx]);
  }

  // A transfer is one payment. Its recorded legs quote the same whole payment
  // in different currencies, so share a fraction rather than subtracting unlike units.
  const remainingFraction = new Map<string, Big>();
  const paymentKey = (tx: Transaction) => tx.transferId ? `transfer:${tx.transferId}` : `tx:${tx.id}`;
  const reserved = (tx: Transaction) => options.preAllocatedTxIds?.has(tx.id) ||
    (tx.transferId && (options.preAllocatedTransferIds?.has(tx.transferId) ||
      txByTransferId.get(tx.transferId)?.some(leg => options.preAllocatedTxIds?.has(leg.id))));

  // Track remaining unpaid amount per occurrence.
  const occExpectedAmount = (o: MatchableOccurrence): number => {
    const rt = series.get(o.sourceId);
    return round2(Math.abs(o.amount !== undefined ? o.amount : (rt?.amount ?? 0)));
  };
  const occRemaining = new Map<string, number>(activeOccurrences.map(o => [o.key, occExpectedAmount(o)]));

  const isTxConsumed = (tx: Transaction) => usedTxIds.has(tx.id) ||
    !!(tx.transferId && usedTransferIds.has(tx.transferId)) || !!reserved(tx);

  const applyAllocation = (
    o: MatchableOccurrence,
    tx: Transaction,
    effectiveTxAmount: number,
    allowPartial: boolean,
  ): boolean => {
    const remOcc = occRemaining.get(o.key) ?? 0;
    if (remOcc <= 0.005) return false;
    const key = paymentKey(tx);
    const fraction = remainingFraction.get(key) ?? new Big(1);
    const availBudget = Number(fraction.times(effectiveTxAmount).toFixed(2));
    if (availBudget <= 0.005) return false;

    const alloc = round2(Math.min(availBudget, remOcc));
    const nextRemOcc = round2(Math.max(0, safeSubtract(remOcc, alloc)));
    if (!allowPartial && nextRemOcc > 0) {
      return false;
    }

    remainingFraction.set(key, alloc >= availBudget ? new Big(0) : fraction.minus(new Big(alloc).div(effectiveTxAmount)));
    usedTxIds.add(tx.id);
    if (tx.transferId) usedTransferIds.add(tx.transferId);

    occRemaining.set(o.key, nextRemOcc);
    const prevAlloc = allocations.get(o.key);
    const totalAllocated = round2(safeAdd(prevAlloc?.allocatedAmount ?? 0, alloc));
    const status: 'paid' | 'partial' = nextRemOcc === 0 ? 'paid' : 'partial';
    allocations.set(o.key, {
      status,
      transactionId: tx.id,
      allocatedAmount: totalAllocated,
      remainingAmount: status === 'paid' ? 0 : nextRemOcc,
    });
    if (status === 'paid') {
      paid.set(o.key, tx.id);
    }
    return true;
  };

  const isDomainReconciledSynthetic = (o: MatchableOccurrence): boolean =>
    !!options.domainReconciledSynthetic && (
      o.sourceId.startsWith('cc-pmt-') ||
      o.sourceId.startsWith('loan-pmt-')
    );

  // Pass 0: Explicit bill -> transaction link (`bill.linkedTransactionId`), fully validated (REVIEW-004).
  for (const o of activeOccurrences) {
    if (paid.has(o.key) || !o.bill) continue;
    // Each linked payment adds to the same allocation, so €40 then €60 settles a €100 bill.
    for (const id of billLinkIds(o.bill)) {
      const linked = txById.get(id);
      if (!linked || reserved(linked) || remainingFraction.get(paymentKey(linked))?.eq(0)) {
        invalidExplicitLinks.add(o.key);
        continue;
      }
      const effectiveAmt = validateExplicitTransactionLink(o, linked, txByTransferId, reversedTxIds);
      if (effectiveAmt === null) {
        invalidExplicitLinks.add(o.key);
        continue;
      }
      applyAllocation(o, linked, effectiveAmt, true);
    }
  }

  if (options.explicitBillsOnly) return { paid, allocations, invalidExplicitLinks, usedTxIds };

  // Group recurring-linked transactions and occurrences by series.
  const bySeries = new Map<string, Transaction[]>();
  for (const tx of sortedTxs) {
    if (!tx.recurringSourceId || isTxConsumed(tx)) continue;
    const list = bySeries.get(tx.recurringSourceId) ?? [];
    list.push(tx);
    bySeries.set(tx.recurringSourceId, list);
  }
  const occBySeries = new Map<string, MatchableOccurrence[]>();
  for (const o of activeOccurrences) {
    if (paid.has(o.key) || isDomainReconciledSynthetic(o)) continue;
    const list = occBySeries.get(o.sourceId) ?? [];
    list.push(o);
    occBySeries.set(o.sourceId, list);
  }

  // Pass 1 & 2: Explicit `recurringSourceId` links (named occurrence date first, then nearest date), validated.
  for (const [seriesId, txs] of bySeries) {
    const occs = occBySeries.get(seriesId);
    if (!occs?.length) continue;
    const rt = series.get(seriesId);
    const windowDays = Math.min(4.5, (rt ? periodDays(rt.frequency, rt.frequencyInterval) : 30) / 2);

    for (const tx of txs) {
      if (isTxConsumed(tx)) continue;
      const named = tx.recurringOccurrenceDate;
      if (!named) continue;
      const occ = occs.find(o => o.originalDate === named && !paid.has(o.key));
      if (!occ) continue;
      const effectiveAmt = validateExplicitTransactionLink(occ, tx, txByTransferId, reversedTxIds, rt);
      if (effectiveAmt === null) {
        invalidExplicitLinks.add(occ.key);
        continue;
      }
      applyAllocation(occ, tx, effectiveAmt, true);
    }

    const pairs: { occ: MatchableOccurrence; tx: Transaction; distance: number; effectiveAmt: number }[] = [];
    for (const tx of txs) {
      if (isTxConsumed(tx) || tx.recurringOccurrenceDate) continue;
      for (const o of occs) {
        if (paid.has(o.key)) continue;
        const effectiveAmt = validateExplicitTransactionLink(o, tx, txByTransferId, reversedTxIds, rt);
        if (effectiveAmt === null) continue;
        const distance = Math.min(Math.abs(daysBetween(o.date, tx.date)), Math.abs(daysBetween(o.originalDate, tx.date)));
        if (distance <= windowDays) pairs.push({ occ: o, tx, distance, effectiveAmt });
      }
    }
    pairs.sort((a, b) => a.distance - b.distance || a.occ.key.localeCompare(b.occ.key) || a.tx.id.localeCompare(b.tx.id));
    for (const p of pairs) {
      if (paid.has(p.occ.key) || isTxConsumed(p.tx)) continue;
      applyAllocation(p.occ, p.tx, p.effectiveAmt, true);
    }
  }

  // Compute tight date bounding box for unlinked matching.
  const remaining = activeOccurrences.filter(o => !paid.has(o.key) && !isDomainReconciledSynthetic(o));
  if (remaining.length === 0) return { paid, allocations, invalidExplicitLinks, usedTxIds };

  let minOccDate = remaining[0].date < remaining[0].originalDate ? remaining[0].date : remaining[0].originalDate;
  let maxOccDate = remaining[0].date > remaining[0].originalDate ? remaining[0].date : remaining[0].originalDate;
  for (const o of remaining) {
    if (o.date < minOccDate) minOccDate = o.date;
    if (o.originalDate < minOccDate) minOccDate = o.originalDate;
    if (o.date > maxOccDate) maxOccDate = o.date;
    if (o.originalDate > maxOccDate) maxOccDate = o.originalDate;
  }
  const minBoundStr = iso(addDays(parseLocalDate(minOccDate), -6));
  const maxBoundStr = iso(addDays(parseLocalDate(maxOccDate), 6));

  // Pass 3: Domain-specific transfer matching for `type === 'transfer'` occurrences.
  interface TransferCandidate {
    transferId: string;
    primaryTx: Transaction;
    fromAccountId: string;
    toAccountId: string;
    date: string;
    incomingDate: string;
    fromAmount: number;
    toAmount: number;
    fromCurrency?: Currency;
    toCurrency?: Currency;
  }
  const transferGroups = new Map<string, Transaction[]>();
  for (const tx of sortedTxs) {
    if (!tx.transferId || tx.isBalanceAdjustment || tx.isMarketAdjustment || tx.isSplitParent || tx.isCombinedParent) continue;
    if (reversedTxIds.has(tx.id) || tx.transferId.startsWith('spare-')) continue;
    const list = transferGroups.get(tx.transferId) ?? [];
    list.push(tx);
    transferGroups.set(tx.transferId, list);
  }
  const transferCandidates: TransferCandidate[] = [];
  for (const [transferId, legs] of transferGroups) {
    if (usedTransferIds.has(transferId) || txByTransferId.get(transferId)?.some(t => t.isPending || reversedTxIds.has(t.id))) continue;
    const fromLeg = legs.find(l => l.type === 'expense' && l.amount < 0);
    const toLeg = legs.find(l => l.type === 'income' && l.amount > 0);
    if (!fromLeg || !toLeg) continue;
    if (isTxConsumed(fromLeg) || isTxConsumed(toLeg)) continue;
    transferCandidates.push({
      transferId,
      primaryTx: fromLeg,
      fromAccountId: fromLeg.accountId,
      toAccountId: toLeg.accountId,
      date: fromLeg.date.slice(0, 10),
      incomingDate: toLeg.date.slice(0, 10),
      fromAmount: Math.abs(fromLeg.amount),
      toAmount: Math.abs(toLeg.amount),
      fromCurrency: fromLeg.currency,
      toCurrency: toLeg.currency,
    });
  }

  if (transferCandidates.length > 0) {
    const transferOccs = remaining.filter(o => {
      const rt = series.get(o.sourceId);
      const effType = o.type ?? rt?.type;
      return effType === 'transfer';
    });

    interface TransferEdge { occ: MatchableOccurrence; cand: TransferCandidate; candAmt: number; distance: number; amountDiff: number; allowPartial: boolean }
    const edges: TransferEdge[] = [];
    for (const o of transferOccs) {
      const rt = series.get(o.sourceId);
      const fromId = o.accountId ?? (rt?.accountId !== 'external' ? rt?.accountId : undefined);
      const toId = o.toAccountId ?? rt?.toAccountId;
      if (!fromId || !toId) continue;
      const expectedAbs = occRemaining.get(o.key) ?? 0;
      if (expectedAbs <= 0.005) continue;
      const expectedCurrency = o.currency ?? rt?.currency;
      const windowDays = rt ? Math.min(4.5, periodDays(rt.frequency, rt.frequencyInterval) / 2) : 4.5;
      const isCardOrLoanSynthetic = o.source === 'card' || o.source === 'loan' || o.sourceId.startsWith('cc-pmt-') || o.sourceId.startsWith('loan-pmt-');
      // Never swallow a partial card/loan transfer as full settlement via loose amount tolerance (REVIEW-001).
      const maxAmountDiff = isCardOrLoanSynthetic
        ? expectedAbs // Allow partial allocation (never full-settle when candAmt < expectedAbs - 0.01)
        : Math.max(2, expectedAbs * 0.1);

      for (const cand of transferCandidates) {
        if (cand.fromAccountId !== fromId || cand.toAccountId !== toId) continue;
        let candAmt: number | null = null;
        if (!expectedCurrency || cand.fromCurrency === expectedCurrency) candAmt = cand.fromAmount;
        else if (cand.toCurrency === expectedCurrency) candAmt = cand.toAmount;
        else if (cand.fromCurrency) candAmt = round2(convertCurrency(cand.fromAmount, cand.fromCurrency, expectedCurrency));
        if (candAmt === null) continue;
        const amountDiff = Math.abs(candAmt - expectedAbs);
        if (!isCardOrLoanSynthetic && amountDiff > maxAmountDiff) continue;
        const settlementDate = cand.toCurrency === expectedCurrency && cand.fromCurrency !== expectedCurrency ? cand.incomingDate : cand.date;
        const distance = Math.min(Math.abs(daysBetween(o.date, settlementDate)), Math.abs(daysBetween(o.originalDate, settlementDate)));
        if (distance <= windowDays) {
          edges.push({ occ: o, cand, candAmt, distance, amountDiff, allowPartial: isCardOrLoanSynthetic });
        }
      }
    }

    // Group edges per occurrence to detect equal-score ambiguity.
    const edgesByOcc = new Map<string, TransferEdge[]>();
    for (const e of edges) {
      const list = edgesByOcc.get(e.occ.key) ?? [];
      list.push(e);
      edgesByOcc.set(e.occ.key, list);
    }
    const ambiguousTransferOccs = new Set<string>();
    for (const [occKey, list] of edgesByOcc) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.distance - b.distance || a.amountDiff - b.amountDiff);
      if (!list[0].allowPartial && list[0].distance === list[1].distance && Math.abs(list[0].amountDiff - list[1].amountDiff) < 0.005) {
        const competingOccs = transferOccs.filter(o => o.date === list[0].cand.date && o.accountId === list[0].cand.fromAccountId && o.toAccountId === list[0].cand.toAccountId);
        if (competingOccs.length <= 1) ambiguousTransferOccs.add(occKey);
      }
    }

    edges.sort((a, b) => a.distance - b.distance || a.amountDiff - b.amountDiff || a.occ.key.localeCompare(b.occ.key) || a.cand.transferId.localeCompare(b.cand.transferId));
    for (const e of edges) {
      if (ambiguousTransferOccs.has(e.occ.key) || paid.has(e.occ.key) || isTxConsumed(e.cand.primaryTx)) continue;
      applyAllocation(e.occ, e.cand.primaryTx, e.candAmt, true);
    }
  }

  // Pass 4: Fallback unlinked matching for non-transfer recurring series AND one-time bills (AUD-001, AUD-002).
  const norm = (s?: string) => (s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  interface PreparedUnlinkedTx {
    tx: Transaction;
    label: string;
    absAmount: number;
    sign: 1 | -1;
  }
  const unlinkedByAccount = new Map<string, PreparedUnlinkedTx[]>();
  const allUnlinkedInWindow: PreparedUnlinkedTx[] = [];
  for (const tx of sortedTxs) {
    if (isTxConsumed(tx) || reversedTxIds.has(tx.id)) continue;
    if (tx.recurringSourceId || tx.transferId || tx.isBalanceAdjustment || tx.isMarketAdjustment || tx.isSplitParent || tx.isCombinedParent) continue;
    const txDate = tx.date.slice(0, 10);
    if (txDate < minBoundStr || txDate > maxBoundStr) continue;
    const label = norm(tx.merchant || tx.description);
    if (!label) continue;
    const item: PreparedUnlinkedTx = {
      tx,
      label,
      absAmount: Math.abs(tx.amount),
      sign: tx.amount >= 0 ? 1 : -1,
    };
    allUnlinkedInWindow.push(item);
    const bucket = unlinkedByAccount.get(tx.accountId);
    if (bucket) bucket.push(item);
    else unlinkedByAccount.set(tx.accountId, [item]);
  }
  if (allUnlinkedInWindow.length === 0) return { paid, allocations, invalidExplicitLinks, usedTxIds };

  interface UnlinkedEdge { occ: MatchableOccurrence; tx: Transaction; distance: number; amountDiff: number; labelExact: boolean }
  const unlinkedEdges: UnlinkedEdge[] = [];
  const remainingNonTransfer = remaining.filter(o => {
    if (paid.has(o.key)) return false;
    // If an occurrence had a partially allocated explicit link, do not blindly full-match an unrelated heuristic tx unless exact remaining amount.
    const rt = series.get(o.sourceId);
    const effType = o.type ?? rt?.type;
    return effType !== 'transfer';
  });

  for (const o of remainingNonTransfer) {
    const rt = series.get(o.sourceId);
    const occLabel = norm(o.merchant || o.description || rt?.merchant || rt?.description);
    if (!occLabel) continue;
    const effAccountId = o.accountId ?? (rt?.accountId && rt.accountId !== 'external' ? rt.accountId : undefined);
    const candidates = effAccountId ? (unlinkedByAccount.get(effAccountId) ?? []) : allUnlinkedInWindow;
    if (candidates.length === 0) continue;

    const effType = o.type ?? rt?.type ?? 'expense';
    const expectedSign: 1 | -1 = (effType === 'income' || effType === 'deposit') ? 1 : -1;
    const expectedAbs = occRemaining.get(o.key) ?? 0;
    const expectedCurrency = o.currency ?? rt?.currency;
    const windowDays = rt ? Math.min(4.5, periodDays(rt.frequency, rt.frequencyInterval) / 2) : 4.5;
    const maxAmountDiff = Math.max(2, expectedAbs * 0.1);

    for (const { tx, label: txLabel, absAmount: txAbs, sign } of candidates) {
      if (sign !== expectedSign) continue;
      if (expectedCurrency && tx.currency && tx.currency !== expectedCurrency) continue;
      const labelExact = txLabel === occLabel;
      if (!labelExact && !txLabel.includes(occLabel) && !occLabel.includes(txLabel)) continue;
      const amountDiff = Math.abs(txAbs - expectedAbs);
      if (amountDiff > maxAmountDiff) continue;
      const distance = Math.min(Math.abs(daysBetween(o.date, tx.date)), Math.abs(daysBetween(o.originalDate, tx.date)));
      if (distance <= windowDays) {
        unlinkedEdges.push({ occ: o, tx, distance, amountDiff, labelExact });
      }
    }
  }

  // Detect ambiguous equal-score candidates for a single occurrence (R14).
  const unlinkedByOcc = new Map<string, UnlinkedEdge[]>();
  for (const e of unlinkedEdges) {
    const list = unlinkedByOcc.get(e.occ.key) ?? [];
    list.push(e);
    unlinkedByOcc.set(e.occ.key, list);
  }
  const ambiguousOccs = new Set<string>();
  const compareEdges = (a: UnlinkedEdge, b: UnlinkedEdge) =>
    a.distance - b.distance ||
    a.amountDiff - b.amountDiff ||
    (a.labelExact === b.labelExact ? 0 : a.labelExact ? -1 : 1) ||
    a.occ.key.localeCompare(b.occ.key) ||
    a.tx.id.localeCompare(b.tx.id);

  for (const [occKey, list] of unlinkedByOcc) {
    if (list.length < 2) continue;
    list.sort(compareEdges);
    const [first, second] = list;
    const tied =
      first.distance === second.distance &&
      Math.abs(first.amountDiff - second.amountDiff) < 0.005 &&
      first.labelExact === second.labelExact;
    if (tied) {
      const occ = remainingNonTransfer.find(o => o.key === occKey);
      const sameAccountSameDateOccs = remainingNonTransfer.filter(o =>
        o.accountId === occ?.accountId && Math.abs(daysBetween(o.date, occ?.date ?? o.date)) <= 4,
      );
      if (sameAccountSameDateOccs.length <= 1) {
        ambiguousOccs.add(occKey);
      }
    }
  }

  unlinkedEdges.sort(compareEdges);
  for (const e of unlinkedEdges) {
    if (ambiguousOccs.has(e.occ.key) || paid.has(e.occ.key) || isTxConsumed(e.tx)) continue;
    applyAllocation(e.occ, e.tx, Math.abs(e.tx.amount), false);
  }

  return { paid, allocations, invalidExplicitLinks, usedTxIds };
};

/**
 * Deterministic reconciliation engine (E-06, FIX-004, REVIEW-001, REVIEW-004).
 * Backward-compatible wrapper returning fully settled occurrence keys -> transaction IDs.
 */
export const matchPaid = (
  occurrences: MatchableOccurrence[],
  transactions: Transaction[],
  series: Map<string, RecurringTransaction>,
  options: MatchPaidOptions = {},
): Map<string, string> => matchPaidDetailed(occurrences, transactions, series, options).paid;

/** A payment past its date is `overdue` only once its grace period (days) has run out; until then it is due `today`. */
const statusFor = (date: string, todayStr: string, graceDays = 0): OccurrenceStatus =>
  (date < todayStr ? (graceDays > 0 && daysBetween(date, todayStr) <= graceDays ? 'today' : 'overdue') : date === todayStr ? 'today' : 'upcoming');

/** The synthetic series (loan installments, card settlements, property costs), generated once for a deterministic reference date. */
export const syntheticSeries = (
  accounts: Account[],
  transactions: Transaction[],
  loanPaymentOverrides: LoanPaymentOverrides = {},
  referenceDate: Date = new Date(),
  settlementThrough = iso(referenceDate),
): RecurringTransaction[] => [
  ...generateSyntheticLoanPayments(accounts, transactions, loanPaymentOverrides, referenceDate, settlementThrough),
  ...generateSyntheticCreditCardPayments(accounts, transactions, referenceDate, settlementThrough),
  ...generateSyntheticCardFees(accounts, referenceDate),
  ...generateSyntheticPropertyTransactions(accounts, referenceDate),
];

export const OVERDUE_DAYS = 7;

/** Every occurrence in the range, plus recurring ones still unpaid from the last `overdueDays` days. */
export const buildOccurrencesWithClaims = (input: OccurrenceInput) => {
  const { recurring, overrides, bills, accounts, transactions, from, to, today, overdueDays = 31, includeSynthetic = true } = input;
  const todayStr = iso(today);
  const settlementThrough = input.settlementThrough ?? todayStr;
  const accountsById = new Map(accounts.map(a => [a.id, a]));
  const overrideMap = new Map(overrides.map(o => [`${o.recurringTransactionId}|${o.originalDate}`, o]));
  const allSeries = [...liveSeries(recurring), ...(includeSynthetic ? syntheticSeries(accounts, transactions, input.loanPaymentOverrides, today, settlementThrough) : [])];
  const seriesById = new Map(allSeries.map(rt => [rt.id, rt]));
  const lookBack = iso(addDays(today, -overdueDays));
  const fromStr = iso(from) < lookBack ? iso(from) : lookBack;
  const toStr = iso(to);
  const rangeFrom = iso(from);

  const out: Occurrence[] = [];
  for (const rt of allSeries) {
    const source = sourceOfSeries(rt);
    // Unpaid historical synthetic credit card statements (REVIEW-005) and partial/overdue synthetic loan installments
    // represent verified outstanding liabilities and must not be silently dropped when older than `fromStr`.
    const effectiveFromStr = (rt.id.startsWith('cc-pmt-') || rt.id.startsWith('loan-pmt-')) && rt.nextDueDate < fromStr
      ? rt.nextDueDate
      : fromStr;
    for (const raw of expandSeries(rt, effectiveFromStr, toStr, overrideMap)) {
      // Before the range only unpaid, past occurrences matter (they are overdue).
      if (raw.date < rangeFrom && raw.date >= todayStr) continue;
      const ov = raw.override;
      const sourceAccount = rt.accountId === 'external' ? undefined : rt.accountId;
      const sourceValues: SourceValues = { amount: raw.baseAmount, date: raw.scheduledDate, accountId: sourceAccount };
      out.push({
        key: `${rt.id}|${raw.originalDate}`,
        source,
        sourceId: rt.id,
        originalDate: raw.originalDate,
        date: raw.date,
        amount: raw.amount,
        currency: rt.currency,
        flow: classifyFlow(rt.type, rt.accountId, rt.toAccountId, accountsById),
        type: rt.type,
        description: raw.description,
        merchant: rt.merchant,
        category: rt.category,
        accountId: ov?.accountId || sourceAccount,
        toAccountId: rt.toAccountId,
        status: raw.isSkipped || ov?.suppressed ? 'skipped' : (ov?.manualResolution || ov?.closedPeriod) ? 'paid' : statusFor(raw.date, todayStr, rt.overdueGraceDays),
        isOverride: raw.isOverride,
        ...(ov ? { override: ov, sourceValues, conflicts: overrideConflicts(ov, sourceValues), suppressed: !!ov.suppressed, manualResolution: !!(ov.manualResolution || ov.closedPeriod) } : {}),
        isReadOnly: source !== 'recurring',
        principalAmount: rt.principalAmount,
        interestAmount: rt.interestAmount,
        loanInstallmentNumber: rt.loanInstallmentNumber,
        series: rt,
      });
    }
  }

  // Only posted, non-pending, non-reversed transactions (`date <= todayStr`) settle actual obligations (FIX-005, Section 2).
  const settlementTransactions = transactions.filter(tx => tx.date.slice(0, 10) <= settlementThrough);

  for (const bill of bills) {
    // Archived statuses never project or reopen from transaction edits.
    if (bill.status === 'expired' || bill.status === 'withheld' || bill.status === 'cancelled' || bill.status === 'waived') continue;
    const isTransactionBacked = billLinkIds(bill).length > 0;

    // For transaction-backed `paid` or `partial` bills, validate against the live Ledger in `matchPaidDetailed`
    // rather than blindly trusting a stale persisted status (REVIEW-004: edited/deleted tx reopens or reduces allocation).
    const startAsPaid = bill.status === 'paid' && !isTransactionBacked;
    if (startAsPaid && (bill.dueDate < rangeFrom || bill.dueDate > toStr)) continue;

    const fullBillAmount = Math.abs(bill.amount);
    const billAmount = !isTransactionBacked && bill.status === 'partial' && bill.paidAmount
      ? round2(Math.max(0, fullBillAmount - bill.paidAmount))
      : fullBillAmount;
    if (billAmount <= 0.005) continue;
    const ov = overrideMap.get(`${bill.id}|${bill.dueDate}`);
    const billDate = ov?.date || bill.dueDate;
    if (!isCommitmentDate(billDate)) continue;
    if (!startAsPaid && billDate > toStr && !input.includeDistantCommitments) continue;
    const sourceValues: SourceValues = { amount: billAmount, date: bill.dueDate, accountId: bill.accountId };

    out.push({
      key: `${bill.id}|${bill.dueDate}`,
      source: 'bill',
      sourceId: bill.id,
      originalDate: bill.dueDate,
      date: billDate,
      amount: ov?.amount !== undefined ? Math.abs(ov.amount) : billAmount,
      currency: bill.currency,
      flow: classifyFlow(bill.type, bill.accountId, bill.toAccountId, accountsById),
      type: bill.type,
      description: bill.description,
      merchant: bill.merchant,
      category: bill.category,
      accountId: ov?.accountId || bill.accountId,
      toAccountId: bill.toAccountId,
      status: startAsPaid || ov?.manualResolution ? 'paid' : ov?.suppressed || ov?.isSkipped ? 'skipped' : statusFor(billDate, todayStr),
      isOverride: !!ov,
      isReadOnly: false,
      bill,
      ...(ov ? { override: ov, sourceValues, conflicts: overrideConflicts(ov, sourceValues), suppressed: !!ov.suppressed, manualResolution: !!ov.manualResolution } : {}),
    });
  }

  // Share allocation ownership with domain-specific credit card and loan reconciliation engines (REVIEW-001, REVIEW-002).
  const preAllocatedTxIds = new Set<string>();
  const preAllocatedTransferIds = new Set<string>();
  if (includeSynthetic) {
    const ccAlloc = collectCreditCardAllocations(accounts, transactions, today, convertCurrency, settlementThrough);
    ccAlloc.allocatedTxIds.forEach(id => preAllocatedTxIds.add(id));
    ccAlloc.allocatedTransferIds.forEach(id => preAllocatedTransferIds.add(id));

    const loanAlloc = collectAllocatedLoanTransactions(accounts, transactions, input.loanPaymentOverrides, today, settlementThrough);
    loanAlloc.allocatedTxIds.forEach(id => preAllocatedTxIds.add(id));
    loanAlloc.allocatedTransferIds.forEach(id => preAllocatedTransferIds.add(id));
  }

  const billClaims = new Set(bills.flatMap(billLinkIds));
  const invoiceClaims = new Map<string, Set<string>>();
  for (const invoice of input.invoices ?? []) {
    for (const id of invoicePaymentIds(invoice)) {
      const owners = invoiceClaims.get(id) ?? new Set<string>();
      owners.add(invoice.id);
      invoiceClaims.set(id, owners);
    }
  }
  const invoiceOwnedIds = settlementTransactions
    .filter(tx => !billClaims.has(tx.id) && !tx.recurringSourceId && (tx.linkedInvoiceId || invoiceClaims.has(tx.id)))
    .map(tx => tx.id);
  const { allocations, usedTxIds } = matchPaidDetailed(out, settlementTransactions, seriesById, {
    preAllocatedTxIds: new Set([...preAllocatedTxIds, ...invoiceOwnedIds]),
    preAllocatedTransferIds,
    domainReconciledSynthetic: includeSynthetic,
    accounts,
  });

  const bookedSeriesLinks = settlementTransactions.filter(tx => !tx.isPending && tx.recurringSourceId && tx.recurringOccurrenceDate);
  const reversed = bookedSeriesLinks.length || input.invoices?.length ? collectReversedTransactionIds(settlementTransactions) : new Set<string>();
  const reversedSeriesKeys = new Set(bookedSeriesLinks.filter(tx => reversed.has(tx.id))
    .map(tx => `${tx.recurringSourceId}|${tx.recurringOccurrenceDate}`));
  const ledgerIds = recurring.some(series => series.deletedReceiptIds)
    ? new Set(transactions.map(tx => tx.id)) : undefined;
  const bookedSeriesById = recurring.some(series => series.reducedReceiptAmounts)
    ? new Map(bookedSeriesLinks.map(tx => [tx.id, tx])) : undefined;
  for (const o of out) {
    const alloc = allocations.get(o.key);
    if (o.source === 'recurring' && isOpen(o) && alloc?.status !== 'paid') {
      const deleted = o.series?.deletedReceiptIds?.[o.originalDate];
      if (deleted && !ledgerIds?.has(deleted)) o.reopeningReason = 'deleted';
      else if (reversedSeriesKeys.has(o.key)) o.reopeningReason = 'reversed';
      else if (Object.entries(o.series?.reducedReceiptAmounts?.[o.originalDate] ?? {}).some(([id, amount]) => {
        const tx = bookedSeriesById?.get(id);
        return tx?.recurringSourceId === o.sourceId && tx.recurringOccurrenceDate === o.originalDate &&
          tx.currency === o.currency && Math.abs(tx.amount) < amount - 0.005;
      })) o.reopeningReason = 'coverage-reduced';
    }
    if (!alloc) continue;
    o.matchedTransactionId = alloc.transactionId;
    if (alloc.status === 'paid') {
      if (o.status !== 'skipped') o.status = 'paid';
      o.allocatedAmount = alloc.allocatedAmount;
    } else if (alloc.status === 'partial') {
      o.originalAmount = o.amount;
      o.allocatedAmount = alloc.allocatedAmount;
      o.amount = alloc.remainingAmount;
    }
  }

  const allClaimedTxIds = new Set(usedTxIds);
  // A late payment still inside its grace period is `today`, not `overdue`, but it must stay listed.
  // Unpaid one-time bills are always listed (unless matched as paid before rangeFrom).
  const kept = out.filter(o => {
    if (o.source === 'bill') {
      return o.status !== 'paid' || o.date >= rangeFrom;
    }
    return o.date >= rangeFrom || o.status === 'overdue' || (o.status === 'today' && o.date < todayStr);
  });

  // An invoice is a single obligation. Its override key survives edits to both document dates.
  const { invoiceDateKey } = invoiceSchedule;
  const invoices = input.invoices ?? [];
  if (invoices.length) {
    const splitParents = collectSplitParentIds(transactions);
    const invoicePayments = new Map<string, Transaction[]>();
    const invoiceById = new Map(invoices.map(invoice => [invoice.id, invoice]));
    for (const tx of settlementTransactions) {
      const owners = invoiceClaims.get(tx.id);
      const ownerId = tx.linkedInvoiceId ?? (owners?.size === 1 ? owners.values().next().value : undefined);
      if (!ownerId || billClaims.has(tx.id) || tx.recurringSourceId || tx.transferId ||
          preAllocatedTxIds.has(tx.id) || reversed.has(tx.id) || isRestatedForBalance(tx, splitParents) ||
          tx.currency !== invoiceById.get(ownerId)?.currency) continue;
      const payments = invoicePayments.get(ownerId) ?? [];
      payments.push(tx);
      invoicePayments.set(ownerId, payments);
    }

    for (const invoice of invoiceById.values()) {
      const eligibleAccounts = new Set(invoiceCashAccounts(accounts, invoice.currency).map(account => account.id));
      for (const row of invoiceSchedule.invoiceScheduleRows(invoice, invoicePayments.get(invoice.id) ?? [], eligibleAccounts,
        sourceId => overrideMap.get(`${sourceId}|${invoiceDateKey}`), { round2, safeAdd, safeSubtract })) {
        const { date, datedCash, amount, accountId, sourceValues, gross, paid, override: ov } = row;
        const key = `${row.sourceId}|${invoiceDateKey}`;
        if (datedCash ? date > toStr && !input.includeDistantCommitments : !input.includeUndatedReceivables) continue;
        const suppressed = !!ov?.suppressed;
        const status = suppressed || ov?.isSkipped ? 'skipped' : amount <= 0.005 || ov?.manualResolution ? 'paid' :
          isCommitmentDate(date) ? statusFor(date, todayStr) : 'upcoming';
        if (status === 'paid' && date < rangeFrom) continue;
        kept.push({
          key, source: 'bill', sourceId: row.sourceId, invoiceId: invoice.id, invoiceTermId: row.termId, originalDate: invoiceDateKey,
          date: datedCash ? date : '', amount, currency: invoice.currency, flow: 'in', type: 'deposit',
          description: [invoice.number, invoice.entityName, row.label].filter(Boolean).join(' · '),
          accountId, status, isReadOnly: true, isOverride: !!ov, sourceValues,
          originalAmount: gross, allocatedAmount: paid,
          matchedTransactionId: row.matchedTransactionId,
          suppressed, manualResolution: ov?.manualResolution, override: ov,
          conflicts: ov ? overrideConflicts(ov, sourceValues) : undefined,
        });
      }
    }
  }

  return { occurrences: kept.sort(compareOccurrences), usedTxIds: allClaimedTxIds };
};

export const buildOccurrences = (input: OccurrenceInput): Occurrence[] => buildOccurrencesWithClaims(input).occurrences;

/** By date, then money in before money out, larger first (as the classic timeline). */
export const compareOccurrences = (a: Occurrence, b: Occurrence) => {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const ai = a.flow === 'in' ? 0 : 1;
  const bi = b.flow === 'in' ? 0 : 1;
  if (ai !== bi) return ai - bi;
  return b.amount - a.amount;
};

/**
 * `nextDueDate` after an occurrence is paid (E-09). It moves past the paid occurrence only when that one was the
 * oldest still open; paying a later one early leaves the earlier ones open (they are matched by the link instead).
 */
export const nextDueAfterPaying = (
  rt: RecurringTransaction,
  paidOriginalDate: string,
  /** Original dates of the series' other occurrences still open (not paid, not skipped). */
  openOriginalDates: string[] = [],
  /** Original dates already paid, which `nextDueDate` should step over. */
  paidOriginalDates: string[] = [],
): string => {
  if (paidOriginalDate < rt.nextDueDate) return rt.nextDueDate;
  if (openOriginalDates.some(d => d >= rt.nextDueDate && d < paidOriginalDate)) return rt.nextDueDate;
  const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  const paid = new Set(paidOriginalDates);
  let next = advanceRecurrenceDate(parseLocalDate(paidOriginalDate), rt.frequency, rt.frequencyInterval, anchorDay);
  let guard = 0;
  while (paid.has(iso(next)) && guard++ < 500) next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
  return iso(next);
};

// ---------------------------------------------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------------------------------------------

export interface ForecastRateBasis { from: Currency; to: Currency; rate: number | null }
export interface Converter {
  (amount: number, currency: Currency): number;
  rateBasis?: (currency: Currency) => ForecastRateBasis | undefined;
}

export const makeConverter = (displayCurrency: Currency, rates?: Record<string, number>): Converter => {
  const convert: Converter = (amount, currency) => convertCurrency(amount, currency, displayCurrency, rates);
  convert.rateBasis = (currency) => {
    const from = normalizeCurrency(currency);
    const to = normalizeCurrency(displayCurrency);
    if (from === to) return undefined;
    const rate = convert(1, currency);
    return { from, to, rate: rate > 0 ? rate : null };
  };
  return convert;
};

/** Counts in totals: not skipped and not already paid. */
export const scheduledIncomeDetails = (o?: Occurrence): ScheduledIncomeDetails | undefined =>
  o?.type === 'income' ? o.series?.incomeDetails : o?.type === 'deposit' ? o.bill?.incomeDetails : undefined;

export const isOpen = (o: Occurrence) => o.status !== 'skipped' && o.status !== 'paid';

export interface Summary {
  in: number; out: number; moves: number; net: number; count: number;
  overdueCount: number; overdueNet: number;
  next?: Occurrence; largestOut?: Occurrence;
}

export const searchArchivedBills = (bills: BillPayment[], query: string, accountName: (id?: string) => string | undefined) => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return bills.filter(bill => {
    const text = [
      bill.description, bill.merchant, bill.status, bill.dueDate, bill.resolvedDate, bill.currency, accountName(bill.accountId),
    ].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
};

const isCommitmentDate = (date: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
};

/** A recorded open payable without a usable date is exposure only. */
export const undatedBillCommitments = (bills: BillPayment[], overrides: RecurringTransactionOverride[]) => {
  const byKey = new Map(overrides.map(override => [[override.recurringTransactionId, override.originalDate].join('|'), override]));
  return bills.flatMap(bill => {
    if (bill.type !== 'payment' || (bill.status !== 'unpaid' && bill.status !== 'partial')) return [];
    const override = byKey.get([bill.id, bill.dueDate].join('|'));
    if (isCommitmentDate(override?.date || bill.dueDate) || override?.isSkipped || override?.suppressed || override?.manualResolution) return [];
    const amount = round2(safeSubtract(Math.abs(bill.amount), bill.status === 'partial' ? bill.paidAmount ?? 0 : 0));
    const effectiveAmount = override?.amount ?? amount;
    if (effectiveAmount <= 0) return [];
    const occurrence: Occurrence = {
      key: `${bill.id}|${bill.dueDate}`, source: 'bill', sourceId: bill.id, originalDate: bill.dueDate, date: '',
      amount: effectiveAmount, currency: bill.currency, flow: 'out', type: 'payment', description: bill.description,
      accountId: override?.accountId || bill.accountId, status: 'upcoming', isReadOnly: false, isOverride: !!override, override, bill,
      sourceValues: { amount, date: '', accountId: bill.accountId },
    };
    return [{ bill, amount: effectiveAmount, occurrence }];
  });
};

export const visibleCommitmentRows = <T extends { occurrence: Occurrence }>(
  entries: T[], query: string, accountName: (id?: string) => string | undefined, limit: number,
) => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? entries.filter(({ occurrence: o }) => {
    const text = [o.description, o.merchant, o.source, o.currency, o.originalDate, o.date, accountName(o.accountId)].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  }) : entries;
  return { rows: hits.slice(0, limit), remaining: Math.max(0, hits.length - limit) };
};

interface CommitmentGroup {
  id: 'older' | 'overdue' | 'upcoming' | 'undated-receivables';
  label: string;
  items: { occurrence: Occurrence; ageDays: number; exposureOnly: boolean }[];
}

/** Use the occurrence engine for an exposure view without widening the cash forecast's overdue window. */
export const buildCommitmentsRegister = (input: Omit<OccurrenceInput, 'from' | 'overdueDays'>): CommitmentGroup[] => {
  const today = iso(input.today);
  const cutoff = iso(addDays(input.today, -OVERDUE_DAYS));
  const first = liveSeries(input.recurring).reduce((date, series) => isCommitmentDate(series.nextDueDate) && series.nextDueDate < date ? series.nextDueDate : date, today);
  const groups: CommitmentGroup[] = [
    { id: 'older', label: `More than ${OVERDUE_DAYS} days past expected date`, items: [] },
    { id: 'overdue', label: 'Recently overdue', items: [] },
    { id: 'upcoming', label: 'Today and upcoming', items: [] },
    { id: 'undated-receivables', label: 'Receivables needing a date or account', items: [] },
  ];
  const olderSeries = new Set<string>();
  for (const occurrence of buildOccurrences({ ...input, from: parseLocalDate(first), overdueDays: OVERDUE_DAYS, includeUndatedReceivables: true, includeDistantCommitments: true })) {
    if (!isOpen(occurrence)) continue;
    if (!isCommitmentDate(occurrence.date)) {
      if (occurrence.invoiceId) groups[3].items.push({ occurrence, ageDays: 0, exposureOnly: true });
      continue;
    }
    const exposureOnly = occurrence.date < cutoff;
    if (exposureOnly && occurrence.source === 'recurring') {
      if (olderSeries.has(occurrence.sourceId)) continue;
      olderSeries.add(occurrence.sourceId);
    }
    const ageDays = Math.max(0, (Date.parse(today) - Date.parse(occurrence.date)) / 86_400_000);
    const group = exposureOnly ? groups[0] : occurrence.status === 'overdue' ? groups[1] : groups[2];
    group.items.push({ occurrence, ageDays, exposureOnly });
  }
  return groups;
};

/** Open overdue occurrences within the active `overdueDays` window (shared by Calendar header, banner, and Upcoming tab). */
export const overdueInWindow = (occurrences: Occurrence[], today: Date, overdueDays = OVERDUE_DAYS): Occurrence[] => {
  const cutoff = iso(addDays(today, -overdueDays));
  return occurrences.filter(o => o.status === 'overdue' && o.date >= cutoff);
};

/**
 * The next `days` days from today, inclusive of today (today … today + days − 1), plus overdue items.
 * When `overdueDays` is provided, overdue counting uses the exact same cutoff as `overdueInWindow()` and `groupUpcoming()`.
 */
export const summarize = (occurrences: Occurrence[], today: Date, convert: Converter, days = 30, overdueDays?: number): Summary => {
  const todayStr = iso(today);
  const endStr = iso(addDays(today, days - 1));
  const overdueCutoff = overdueDays !== undefined ? iso(addDays(today, -overdueDays)) : undefined;
  const s: Summary = { in: 0, out: 0, moves: 0, net: 0, count: 0, overdueCount: 0, overdueNet: 0 };
  let largest = 0;
  for (const o of occurrences) {
    if (!isOpen(o) || o.date > endStr) continue;
    if (o.status === 'overdue' && overdueCutoff && o.date < overdueCutoff) continue;
    const value = convert(o.amount, o.currency);
    if (o.status === 'overdue') { s.overdueCount += 1; s.overdueNet = safeAdd(s.overdueNet, netOf({ flow: o.flow, amount: value })); }
    s.count += 1;
    if (o.flow === 'in') s.in = safeAdd(s.in, value);
    else if (o.flow === 'out') {
      s.out = safeAdd(s.out, value);
      if (value > largest) { largest = value; s.largestOut = o; }
    } else s.moves = safeAdd(s.moves, value);
    if (!s.next && o.date >= todayStr) s.next = o;
  }
  s.net = round2(s.in - s.out);
  return s;
};

export interface DayCommitted { date: string; in: number; out: number; moves: number; net: number; cumulative: number }

/** Per day for the next `days` days (C1). Overdue items count on today: they still have to be paid. */
export const dailyCommitted = (occurrences: Occurrence[], today: Date, convert: Converter, days = 30): DayCommitted[] => {
  const todayStr = iso(today);
  const rows: DayCommitted[] = Array.from({ length: days }, (_, i) => ({ date: iso(addDays(today, i)), in: 0, out: 0, moves: 0, net: 0, cumulative: 0 }));
  const index = new Map(rows.map((r, i) => [r.date, i]));
  for (const o of occurrences) {
    if (!isOpen(o)) continue;
    const i = index.get(o.date < todayStr ? todayStr : o.date);
    if (i === undefined) continue;
    const value = convert(o.amount, o.currency);
    const row = rows[i];
    if (o.flow === 'in') row.in = safeAdd(row.in, value);
    else if (o.flow === 'out') row.out = safeAdd(row.out, value);
    else row.moves = safeAdd(row.moves, value);
  }
  let running = 0;
  for (const r of rows) { r.net = round2(r.in - r.out); running = safeAdd(running, r.net); r.cumulative = running; }
  return rows;
};

export type GroupId = 'overdue' | 'today' | 'next7' | string;
export interface OccurrenceGroup { id: GroupId; label: string; items: Occurrence[]; net: number }

const monthLabel = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/** Overdue, Today, Next 7 days, then one group per month (F1). Skipped items stay in their day, paid ones are left out. Overdue is limited to `overdueDays` (default 7). */
export const groupUpcoming = (occurrences: Occurrence[], today: Date, convert: Converter, overdueDays = 7): OccurrenceGroup[] => {
  const todayStr = iso(today);
  const weekEnd = iso(addDays(today, 7));
  const overdueCutoff = iso(addDays(today, -overdueDays));
  const groups = new Map<string, OccurrenceGroup>();
  const add = (id: string, label: string, o: Occurrence) => {
    const g = groups.get(id) ?? { id, label, items: [], net: 0 };
    g.items.push(o);
    if (o.status !== 'skipped') g.net = safeAdd(g.net, netOf({ flow: o.flow, amount: convert(o.amount, o.currency) }));
    groups.set(id, g);
  };
  for (const o of occurrences) {
    if (o.status === 'paid') continue;
    if (o.status === 'overdue') {
      if (o.date >= overdueCutoff) add('overdue', 'Overdue', o);
    }
    else if (o.date === todayStr) add('today', 'Today', o);
    else if (o.date < todayStr) continue; // skipped in the past
    else if (o.date <= weekEnd) add('next7', 'Next 7 days', o);
    else add(o.date.slice(0, 7), monthLabel(o.date), o);
  }
  const fixed = ['overdue', 'today', 'next7'].map(id => groups.get(id)).filter((g): g is OccurrenceGroup => !!g);
  const months = [...groups.values()].filter(g => !['overdue', 'today', 'next7'].includes(g.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  return [...fixed, ...months];
};

// ---------------------------------------------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------------------------------------------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

/** "Monthly on the 5th", "Every 2 weeks on Friday", "Yearly on 1 Mar". */
export const cadenceLabel = (rt: Pick<RecurringTransaction, 'frequency' | 'frequencyInterval' | 'dueDateOfMonth' | 'startDate' | 'nextDueDate'>): string => {
  const step = Math.max(1, rt.frequencyInterval || 1);
  const anchor = parseLocalDate(rt.nextDueDate || rt.startDate);
  const day = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  switch (rt.frequency) {
    case 'daily': return step === 1 ? 'Every day' : `Every ${step} days`;
    case 'weekly': return `${step === 1 ? 'Weekly' : `Every ${step} weeks`} on ${WEEKDAYS[anchor.getDay()]}`;
    case 'biweekly': return `${step === 1 ? 'Every 2 weeks' : `Every ${step * 2} weeks`} on ${WEEKDAYS[anchor.getDay()]}`;
    case 'yearly': return `${step === 1 ? 'Yearly' : `Every ${step} years`} on ${anchor.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
    default: return `${step === 1 ? 'Monthly' : `Every ${step} months`} on the ${ordinal(day)}`;
  }
};

/** The next `n` dates a series lands on (weekend rule applied), for the composer preview. */
export const nextDates = (rt: Pick<RecurringTransaction, 'frequency' | 'frequencyInterval' | 'dueDateOfMonth' | 'startDate' | 'nextDueDate' | 'endDate' | 'weekendAdjustment' | 'nonBusinessDates'>, from: Date, n = 3): string[] => {
  const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  let next = parseLocalDate(rt.nextDueDate || rt.startDate);
  const fromStr = iso(from);
  const out: string[] = [];
  let guard = 0;
  while (out.length < n && guard++ < 5000) {
    const raw = iso(next);
    if (rt.endDate && raw > rt.endDate) break;
    const date = adjustDateForWeekend(raw, rt.weekendAdjustment, rt.nonBusinessDates);
    if (date >= fromStr) out.push(date);
    next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
  }
  return out;
};

export type SeriesGroupId = 'income' | 'expense' | 'transfer' | 'accounts' | 'ended';
export interface SeriesRow { series: RecurringTransaction; source: OccurrenceSource; monthly: number; next?: string; ended: boolean; flow: Flow }
export interface SeriesGroup { id: SeriesGroupId; label: string; rows: SeriesRow[]; monthlyIn: number; monthlyOut: number }

/**
 * The Series tab (F5): your series by kind, then the payments that come from accounts, grouped one row per account
 * (a loan's installments are one series), then ended series.
 */
export const seriesGroups = (recurring: RecurringTransaction[], synthetic: RecurringTransaction[], accounts: Account[], today: Date, convert: Converter): SeriesGroup[] => {
  const todayStr = iso(today);
  const accountsById = new Map(accounts.map(a => [a.id, a]));
  const groups: Record<SeriesGroupId, SeriesGroup> = {
    income: { id: 'income', label: 'Income', rows: [], monthlyIn: 0, monthlyOut: 0 },
    expense: { id: 'expense', label: 'Spending', rows: [], monthlyIn: 0, monthlyOut: 0 },
    transfer: { id: 'transfer', label: 'Transfers', rows: [], monthlyIn: 0, monthlyOut: 0 },
    accounts: { id: 'accounts', label: 'From your accounts', rows: [], monthlyIn: 0, monthlyOut: 0 },
    ended: { id: 'ended', label: 'Paused or ended', rows: [], monthlyIn: 0, monthlyOut: 0 },
  };
  const tally = (g: SeriesGroup, row: SeriesRow) => {
    const value = convert(row.monthly, row.series.currency);
    if (row.flow === 'in') g.monthlyIn = safeAdd(g.monthlyIn, value);
    else if (row.flow === 'out') g.monthlyOut = safeAdd(g.monthlyOut, value);
  };
  for (const rt of recurring) {
    const ended = !!rt.pausedAt || (!!rt.endDate && rt.endDate < todayStr);
    const next = ended ? undefined : nextDates(rt, today, 1)[0];
    const row: SeriesRow = { series: rt, source: 'recurring', monthly: monthlyEquivalent(rt), next, ended, flow: classifyFlow(rt.type, rt.accountId, rt.toAccountId, accountsById) };
    const g = ended ? groups.ended : groups[rt.type];
    g.rows.push(row);
    if (!ended) tally(g, row);
  }
  // One row per owning account: the next installment, with its amount as the monthly cost.
  const byOwner = new Map<string, RecurringTransaction[]>();
  for (const rt of synthetic) {
    const owner = `${sourceOfSeries(rt)}:${owningAccountId(rt) ?? rt.id}`;
    const list = byOwner.get(owner) ?? [];
    list.push(rt);
    byOwner.set(owner, list);
  }
  for (const list of byOwner.values()) {
    const sorted = [...list].sort((a, b) => (a.nextDueDate < b.nextDueDate ? -1 : 1));
    const first = sorted[0];
    const source = sourceOfSeries(first);
    const monthly = source === 'property' ? monthlyEquivalent(first) : round2(Math.abs(first.amount));
    const row: SeriesRow = { series: first, source, monthly, next: first.nextDueDate, ended: false, flow: classifyFlow(first.type, first.accountId, first.toAccountId, accountsById) };
    groups.accounts.rows.push(row);
    tally(groups.accounts, row);
  }
  for (const g of Object.values(groups)) g.rows.sort((a, b) => ((a.next ?? '9') < (b.next ?? '9') ? -1 : (a.next ?? '9') > (b.next ?? '9') ? 1 : a.series.description.localeCompare(b.series.description)));
  return (['income', 'expense', 'transfer', 'accounts', 'ended'] as SeriesGroupId[]).map(id => groups[id]).filter(g => g.rows.length > 0);
};

export interface CategoryCost { name: string; value: number }

/** Monthly cost of your spending series by category (C2): top `limit`, the rest as "Other". */
export const monthlyCostByCategory = (rows: SeriesRow[], convert: Converter, limit = 6): CategoryCost[] => {
  const totals = new Map<string, number>();
  for (const r of rows) {
    if (r.ended || r.flow !== 'out') continue;
    const name = r.series.category?.trim() || (r.source === 'loan' ? 'Loans' : r.source === 'card' ? 'Cards' : r.source === 'property' ? 'Property' : 'Other');
    totals.set(name, safeAdd(totals.get(name) ?? 0, convert(r.monthly, r.series.currency)));
  }
  const sorted = [...totals.entries()].map(([name, value]) => ({ name, value: round2(value) })).sort((a, b) => b.value - a.value);
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit - 1).reduce((s, c) => safeAdd(s, c.value), 0);
  return [...sorted.slice(0, limit - 1), { name: 'Other', value: round2(rest) }];
};

// ---------------------------------------------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------------------------------------------

export interface CalendarDay { date: string; inMonth: boolean; items: Occurrence[]; in: number; out: number; moves: number; net: number; hasOverdue: boolean }

export interface OccurrenceDates {
  /** The date the source puts it on (series schedule after the weekend rule, or the bill's due date). */
  due: string;
  /** Where the cash is expected: `due` unless a forecast-only override moved it. */
  expected: string;
  /** Booked date of the linked Ledger transaction, if any. */
  paid?: string;
  /** Some of it is settled and the rest is still open. */
  partial: boolean;
}

/** Due, expected and paid dates of one occurrence, kept apart (P2-01). `transactionDate` looks up a linked Ledger row. */
export const occurrenceDates = (o: Occurrence, transactionDate?: (id: string) => string | undefined): OccurrenceDates => ({
  // Without an override `date` is the scheduled date (after the weekend rule); `originalDate` is the raw series date.
  due: businessDays.closureScanPadding(o.series?.nonBusinessDates) ? o.originalDate : o.sourceValues?.date ?? o.date,
  expected: o.date,
  paid: o.matchedTransactionId ? transactionDate?.(o.matchedTransactionId)?.slice(0, 10) : undefined,
  partial: !!o.allocatedAmount && o.status !== 'paid',
});

/** Calendar status layers (P2-01). Open covers overdue, today and upcoming. */
export type StatusLayer = 'all' | 'open' | 'overdue' | 'paid' | 'skipped';
export const inStatusLayer = (o: Occurrence, layer: StatusLayer): boolean =>
  layer === 'all' ? true
    : layer === 'open' ? o.status === 'overdue' || o.status === 'today' || o.status === 'upcoming'
      : o.status === layer;

/** A month grid (six weeks, `weekStartsOn` 1 = Monday) with each day's occurrences and totals. */
export const monthGrid = (year: number, month: number, occurrences: Occurrence[], convert: Converter, weekStartsOn = 1): CalendarDay[] => {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() - weekStartsOn + 7) % 7;
  const start = addDays(first, -offset);
  const byDate = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    if (o.status === 'paid') continue;
    const list = byDate.get(o.date) ?? [];
    list.push(o);
    byDate.set(o.date, list);
  }
  return Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i);
    const date = iso(d);
    const items = byDate.get(date) ?? [];
    let inSum = 0; let outSum = 0; let moves = 0;
    for (const o of items) {
      if (o.status === 'skipped') continue;
      const value = convert(o.amount, o.currency);
      if (o.flow === 'in') inSum = safeAdd(inSum, value);
      else if (o.flow === 'out') outSum = safeAdd(outSum, value);
      else moves = safeAdd(moves, value);
    }
    return { date, inMonth: d.getMonth() === month, items, in: inSum, out: outSum, moves, net: round2(inSum - outSum), hasOverdue: items.some(o => o.status === 'overdue') };
  });
};

// ---------------------------------------------------------------------------------------------------------------
// Bills
// ---------------------------------------------------------------------------------------------------------------

export type BillTab = 'unpaid' | 'paid' | 'expired';

/** Bills for one status chip; unpaid by due date, paid and expired newest first. */
export const billsFor = (bills: BillPayment[], tab: BillTab): BillPayment[] => {
  const list = bills.filter(b => b.status === tab);
  return list.sort((a, b) => (tab === 'unpaid' ? (a.dueDate < b.dueDate ? -1 : 1) : (a.dueDate > b.dueDate ? -1 : 1)));
};

/** Unpaid bills more than `days` days late (F7). */
export const oldUnpaidBills = (bills: BillPayment[], today: Date, days = 7): BillPayment[] => {
  const cutoff = iso(addDays(today, -days));
  return bills.filter(b => b.status === 'unpaid' && b.dueDate < cutoff);
};

// ---------------------------------------------------------------------------------------------------------------
// Search and filters
// ---------------------------------------------------------------------------------------------------------------

export interface ScheduleFilters {
  flows: Flow[];
  sources: OccurrenceSource[];
  accountIds: string[];
  categories: string[];
  showSkipped: boolean;
}

export const emptyFilters = (): ScheduleFilters => ({ flows: [], sources: [], accountIds: [], categories: [], showSkipped: true });

export const filterOccurrences = (occurrences: Occurrence[], f: ScheduleFilters, query: string, accountName: (id?: string) => string): Occurrence[] => {
  const q = query.trim().toLowerCase();
  return occurrences.filter(o => {
    if (f.flows.length && !f.flows.includes(o.flow)) return false;
    if (f.sources.length && !f.sources.includes(o.source)) return false;
    if (f.accountIds.length && !f.accountIds.includes(o.accountId ?? '') && !f.accountIds.includes(o.toAccountId ?? '')) return false;
    if (f.categories.length && !f.categories.includes(o.category ?? '')) return false;
    if (!f.showSkipped && o.status === 'skipped') return false;
    if (!q) return true;
    return [o.description, o.merchant, o.category, accountName(o.accountId), accountName(o.toAccountId)].some(v => v?.toLowerCase().includes(q));
  });
};

export const filterCount = (f: ScheduleFilters) =>
  f.flows.length + f.sources.length + f.accountIds.length + f.categories.length + (f.showSkipped ? 0 : 1);

// ---------------------------------------------------------------------------------------------------------------
// Series edits
// ---------------------------------------------------------------------------------------------------------------

export interface SeriesDraft {
  fixedPaymentDate?: boolean;
  incomeDetails?: ScheduledIncomeDetails;
  kind: 'recurring' | 'bill';
  type: 'income' | 'expense' | 'transfer';
  amount: string;
  currency: Currency;
  description: string;
  merchant: string;
  category: string;
  accountId: string;
  toAccountId: string;
  startDate: string;
  frequency: RecurrenceFrequency;
  frequencyInterval: string;
  dueDateOfMonth: string;
  weekendAdjustment: WeekendAdjustment;
  nonBusinessDates?: string;
  endDate: string;
  autopay: boolean;
  paymentUrl: string;
  notifyDaysBefore: string;
  overdueGraceDays: string;
  trialEndsOn: string;
  subscriptionDetails?: RecurringTransaction['subscriptionDetails'];
}

export const emptySeriesDraft = (accountId: string, currency: Currency, today: Date): SeriesDraft => ({
  kind: 'recurring', type: 'expense', amount: '', currency, description: '', merchant: '', category: '', accountId, toAccountId: '',
  startDate: iso(today), frequency: 'monthly', frequencyInterval: '1', dueDateOfMonth: '', weekendAdjustment: 'on', endDate: '',
  autopay: false, paymentUrl: '', notifyDaysBefore: '', overdueGraceDays: '', trialEndsOn: '',
});

export const draftFromSeries = (rt: RecurringTransaction): SeriesDraft => ({
  incomeDetails: rt.incomeDetails,
  fixedPaymentDate: rt.fixedPaymentDate,
  kind: 'recurring', type: rt.type, amount: String(Math.abs(rt.amount)), currency: rt.currency, description: rt.description,
  merchant: rt.merchant ?? '', category: rt.category ?? '', accountId: rt.accountId, toAccountId: rt.toAccountId ?? '',
  startDate: rt.nextDueDate || rt.startDate, frequency: rt.frequency, frequencyInterval: String(rt.frequencyInterval || 1),
  dueDateOfMonth: rt.dueDateOfMonth ? String(rt.dueDateOfMonth) : '', weekendAdjustment: rt.weekendAdjustment, nonBusinessDates: Array.isArray(rt.nonBusinessDates) ? rt.nonBusinessDates.join('\n') : undefined, endDate: rt.endDate ?? '',
  autopay: !!rt.autopay, paymentUrl: rt.paymentUrl ?? '', notifyDaysBefore: rt.notifyDaysBefore != null ? String(rt.notifyDaysBefore) : '',
  overdueGraceDays: rt.overdueGraceDays != null ? String(rt.overdueGraceDays) : '', trialEndsOn: rt.trialEndsOn ?? '',
  subscriptionDetails: rt.subscriptionDetails,
});

export const draftFromBill = (bill: BillPayment): SeriesDraft => ({
  incomeDetails: bill.incomeDetails,
  fixedPaymentDate: bill.fixedPaymentDate,
  kind: 'bill', type: bill.type === 'deposit' ? 'income' : bill.type === 'transfer' ? 'transfer' : 'expense', amount: String(Math.abs(bill.amount)), currency: bill.currency,
  description: bill.description, merchant: bill.merchant ?? '', category: bill.category ?? '', accountId: bill.accountId ?? '', toAccountId: bill.toAccountId ?? '', startDate: bill.dueDate,
  frequency: 'monthly', frequencyInterval: '1', dueDateOfMonth: '', weekendAdjustment: 'on', endDate: '',
  autopay: false, paymentUrl: '', notifyDaysBefore: '', overdueGraceDays: '', trialEndsOn: '',
});

/**
 * Adds extra principal to one payment. The schedule adds `extraPrincipal` itself, so a payment's own total and principal
 * stay out of it. A deferred payment stops being deferred, and a new amount replaces an earlier one.
 */
export const withExtraPrincipal = (overrides: Record<number, Partial<ScheduledPayment>>, paymentNumber: number, extraPrincipal: number) => {
  const current = overrides[paymentNumber];
  return { ...overrides, [paymentNumber]: { ...(current?.status === 'Deferred' || current?.extraPrincipal ? {} : current), extraPrincipal } };
};

export interface EarlyLoanPaymentItem {
  payment: ScheduledPayment;
  description: string;
  extraPrincipal?: number;
}

/**
 * Builds one transfer pair (expense + income leg) per selected loan installment, all dated on `paymentDate`.
 * Each loan leg carries `loanInstallmentNumber`, `principalAmount`, and `interestAmount` so the amortization
 * schedule settles that exact month even when paid early or out of order.
 */
export const buildLoanPaymentTransfers = (params: {
  account: Account;
  linkedAccount: Account;
  items: EarlyLoanPaymentItem[];
  paymentDate: string;
  makeTransferId?: () => string;
}): (Omit<Transaction, 'id'> & { id?: string })[] => {
  const { account, linkedAccount, items, paymentDate, makeTransferId = () => `xfer-${uuidv4()}` } = params;
  const isLoan = account.type === 'Loan';
  const from = isLoan ? linkedAccount : account;
  const to = isLoan ? account : linkedAccount;
  const legs: (Omit<Transaction, 'id'> & { id?: string })[] = [];

  for (const { payment, description, extraPrincipal = 0 } of items) {
    const isPartial = payment.status === 'Partial' && payment.remainingAmount !== undefined;
    const basePrincipal = isPartial ? (payment.remainingPrincipal ?? payment.principal) : payment.principal;
    const baseInterest = isPartial ? (payment.remainingInterest ?? payment.interest) : payment.interest;
    const baseTotal = isPartial ? payment.remainingAmount! : payment.totalPayment;

    const accDigits = currencyDigits(account.currency);
    const totalAcc = safeRound(Math.max(0, safeAdd(baseTotal, extraPrincipal)), accDigits);
    if (totalAcc <= 0) continue;

    const interestAcc = safeRound(Math.max(0, baseInterest), accDigits);
    const principalAcc = safeRound(Math.max(0, safeAdd(basePrincipal, extraPrincipal)), accDigits);

    const fromAmount = from.currency === account.currency
      ? totalAcc
      : safeRound(convertCurrency(totalAcc, account.currency, from.currency), currencyDigits(from.currency));
    const toAmount = to.currency === account.currency
      ? totalAcc
      : safeRound(convertCurrency(totalAcc, account.currency, to.currency), currencyDigits(to.currency));

    const transferId = makeTransferId();
    const shared = {
      date: paymentDate,
      merchant: 'Internal Transfer',
      category: 'Transfer',
      transferId,
      description,
    };

    const loanFields = {
      principalAmount: principalAcc,
      interestAmount: interestAcc,
      loanInstallmentNumber: payment.paymentNumber,
    };

    legs.push({
      ...shared,
      accountId: from.id,
      amount: -fromAmount,
      type: 'expense',
      currency: from.currency,
      ...(from.id === account.id ? loanFields : {}),
    });
    legs.push({
      ...shared,
      accountId: to.id,
      amount: toAmount,
      type: 'income',
      currency: to.currency,
      ...(to.id === account.id ? loanFields : {}),
    });
  }

  return legs;
};

/** Parses "1.250,50" and "1,250.50" alike (the Budget L-B3 rule). */
export const parseAmountInput = (value: string): number => {
  const v = value.trim().replace(/\s/g, '');
  if (!v) return NaN;
  const lastComma = v.lastIndexOf(',');
  const lastDot = v.lastIndexOf('.');
  let normalized = v;
  if (lastComma > lastDot) normalized = v.replace(/\./g, '').replace(',', '.');
  else normalized = v.replace(/,/g, '');
  return Number(normalized);
};

/**
 * The first date on or after `start` that falls on `day` of the month (clamped to short months). Yearly series keep
 * `start`'s month. A series that starts on the 29th but pays on the 5th first pays on the next 5th.
 */
export const firstDueOnOrAfter = (start: string, day: number | undefined, frequency: RecurrenceFrequency): string => {
  if (!day || (frequency !== 'monthly' && frequency !== 'yearly')) return start;
  const s = parseLocalDate(start);
  const at = (year: number, month: number) => new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()));
  let candidate = at(s.getFullYear(), s.getMonth());
  if (iso(candidate) < start) candidate = frequency === 'yearly' ? at(s.getFullYear() + 1, s.getMonth()) : at(s.getFullYear(), s.getMonth() + 1);
  return iso(candidate);
};

export type SeriesPlan =
  | { ok: true; kind: 'recurring'; series: Omit<RecurringTransaction, 'id'> & { id?: string } }
  | { ok: true; kind: 'bill'; bill: Omit<BillPayment, 'id'> & { id?: string } }
  | { ok: false; error: string };

/** Validates a draft and turns it into what the schedule context saves. */
export const planSeries = (draft: SeriesDraft, existingId?: string, existingBill?: BillPayment): SeriesPlan => {
  const amount = round2(parseAmountInput(draft.amount));
  if (!(amount > 0)) return { ok: false, error: 'Enter an amount' };
  if (!draft.description.trim() && !draft.merchant.trim()) return { ok: false, error: 'Add a name' };
  if (!draft.startDate) return { ok: false, error: 'Choose a date' };
  if (existingBill?.tripId) {
    if (!draft.accountId) return { ok: false, error: 'Choose a funding account for this trip payment' };
    if (!isCommitmentDate(draft.startDate)) return { ok: false, error: 'Choose a valid date' };
    if (draft.kind !== 'bill' || draft.type !== 'expense') return { ok: false, error: 'A trip payment must be a one-time expense' };
  }
  const incomeDetails = draft.type === 'income' && (draft.incomeDetails?.kind || draft.incomeDetails?.conditional)
    ? draft.incomeDetails : undefined;
  const fixedPaymentDate = draft.type === 'expense' && draft.fixedPaymentDate ? true : undefined;
  if (draft.kind === 'bill') {
    if (draft.type === 'transfer') {
      if (!draft.accountId) return { ok: false, error: 'Choose an account to transfer from' };
      if (!draft.toAccountId) return { ok: false, error: 'Choose the account it goes to' };
      if (draft.toAccountId === draft.accountId) return { ok: false, error: 'Choose two different accounts' };
      return {
        ok: true, kind: 'bill',
        bill: {
          ...(existingBill ?? {}),
          id: existingId,
          description: draft.description.trim() || draft.merchant.trim(),
          merchant: draft.merchant.trim() || undefined,
          category: undefined,
          amount: -amount,
          type: 'transfer',
          incomeDetails: undefined,
          fixedPaymentDate: undefined,
          currency: draft.currency,
          dueDate: draft.startDate,
          status: existingBill?.status ?? 'unpaid',
          accountId: draft.accountId,
          toAccountId: draft.toAccountId,
        },
      };
    }
    const deposit = draft.type === 'income';
    return {
      ok: true, kind: 'bill',
      bill: {
        ...(existingBill ?? {}),
        id: existingId,
        description: draft.description.trim() || draft.merchant.trim(),
        merchant: draft.merchant.trim() || undefined,
        category: draft.category || undefined,
        amount: deposit ? amount : -amount,
        type: deposit ? 'deposit' : 'payment',
        incomeDetails,
        fixedPaymentDate,
        currency: draft.currency,
        dueDate: draft.startDate,
        status: existingBill?.status ?? 'unpaid',
        accountId: draft.accountId || undefined,
        toAccountId: undefined,
      },
    };
  }
  if (!draft.accountId) return { ok: false, error: 'Choose an account' };
  if (draft.type === 'transfer') {
    if (!draft.toAccountId) return { ok: false, error: 'Choose the account it goes to' };
    if (draft.toAccountId === draft.accountId) return { ok: false, error: 'Choose two different accounts' };
  }
  if (draft.endDate && draft.endDate < draft.startDate) return { ok: false, error: 'The end date is before the start' };
  const paymentUrl = draft.paymentUrl.trim();
  if (paymentUrl && !/^https?:\/\/\S+$/i.test(paymentUrl)) return { ok: false, error: 'The payment link must start with http:// or https://' };
  const daysField = (value: string, label: string): number | undefined | 'invalid' => {
    if (value.trim() === '') return undefined;
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 60 ? n : 'invalid';
  };
  const notifyDaysBefore = daysField(draft.notifyDaysBefore, 'reminder');
  if (notifyDaysBefore === 'invalid') return { ok: false, error: 'Remind me: enter whole days, 0 to 60' };
  const overdueGraceDays = daysField(draft.overdueGraceDays, 'grace');
  if (overdueGraceDays === 'invalid') return { ok: false, error: 'Grace period: enter whole days, 0 to 60' };
  const interval = Math.max(1, Math.floor(Number(draft.frequencyInterval) || 1));
  const day = Number(draft.dueDateOfMonth);
  const usesDay = draft.frequency === 'monthly' || draft.frequency === 'yearly';
  const closedDates = [...new Set((draft.nonBusinessDates ?? '').split(/[\s,]+/).filter(Boolean))].sort();
  if (closedDates.some(date => !isCommitmentDate(date))) return { ok: false, error: 'Use YYYY-MM-DD for each closed date' };
  return {
    ok: true, kind: 'recurring',
    series: {
      id: existingId,
      accountId: draft.accountId,
      toAccountId: draft.type === 'transfer' ? draft.toAccountId : undefined,
      description: draft.description.trim() || draft.merchant.trim(),
      merchant: draft.merchant.trim() || undefined,
      amount,
      category: draft.type === 'transfer' ? undefined : draft.category || undefined,
      type: draft.type,
      incomeDetails,
      fixedPaymentDate,
      currency: draft.currency,
      frequency: draft.frequency,
      frequencyInterval: interval,
      startDate: draft.startDate,
      nextDueDate: firstDueOnOrAfter(draft.startDate, usesDay && day >= 1 && day <= 31 ? day : undefined, draft.frequency),
      endDate: draft.endDate || undefined,
      dueDateOfMonth: usesDay && day >= 1 && day <= 31 ? day : undefined,
      weekendAdjustment: draft.weekendAdjustment,
      nonBusinessDates: closedDates.length ? closedDates : undefined,
      autopay: draft.autopay || undefined,
      paymentUrl: paymentUrl || undefined,
      notifyDaysBefore,
      overdueGraceDays,
      trialEndsOn: draft.trialEndsOn || undefined,
      subscriptionDetails: draft.subscriptionDetails,
    },
  };
};

/**
 * "This and future" (F13): the old series ends the day before `originalDate`, a new one starts there with the
 * changes. Returns both records.
 */
export const splitSeriesAt = (rt: RecurringTransaction, originalDate: string, changes: Omit<RecurringTransaction, 'id'>) => ({
  ended: { ...rt, endDate: iso(addDays(parseLocalDate(originalDate), -1)) },
  started: { ...changes, deletedReceiptIds: undefined, reducedReceiptAmounts: undefined, startDate: originalDate, nextDueDate: originalDate } as Omit<RecurringTransaction, 'id'>,
});

/** End a series at an occurrence: its last payment is the one before. */
export const endSeriesAt = (rt: RecurringTransaction, originalDate: string): RecurringTransaction => ({ ...rt, endDate: iso(addDays(parseLocalDate(originalDate), -1)) });

/** Payment history of a series (N1): the last `n` linked transactions, newest first, with days late. */
export const paymentHistory = (rt: RecurringTransaction, transactions: Transaction[], n = 6) =>
  transactions
    .filter(t => t.recurringSourceId === rt.id && t.amount !== 0)
    .sort((a, b) => (a.date > b.date ? -1 : 1))
    .slice(0, n)
    .map(t => ({ transaction: t, daysLate: t.recurringOccurrenceDate ? daysBetween(t.recurringOccurrenceDate, t.date) : 0 }));

/** Move the whole series by the same number of days, keeping its day of the month in step. */
export const moveSeries = (rt: RecurringTransaction, originalDate: string, toDate: string): RecurringTransaction => {
  const shift = daysBetween(originalDate, toDate);
  return {
    ...rt,
    nextDueDate: iso(addDays(parseLocalDate(rt.nextDueDate), shift)),
    dueDateOfMonth: rt.dueDateOfMonth || rt.frequency === 'monthly' || rt.frequency === 'yearly' ? parseLocalDate(toDate).getDate() : rt.dueDateOfMonth,
  };
};

/** "This and future": the old series stops before this occurrence, and a new one carries on from the new date. */
export const moveFuture = (rt: RecurringTransaction, originalDate: string, toDate: string) => {
  const { id: _id, ...rest } = rt;
  const { ended, started } = splitSeriesAt(rt, originalDate, rest);
  return {
    ended,
    started: { ...started, startDate: toDate, nextDueDate: toDate, dueDateOfMonth: rt.dueDateOfMonth ? parseLocalDate(toDate).getDate() : rt.dueDateOfMonth },
  };
};

export type HeatKind = 'none' | 'in' | 'out' | 'move' | 'mixed';

/** A day's colour on the heatmap: what kind of money moves. */
export const heatKind = (day: Pick<DayCommitted, 'in' | 'out' | 'moves'>): HeatKind => {
  const kinds = [day.in > 0, day.out > 0, day.moves > 0].filter(Boolean).length;
  if (kinds === 0) return 'none';
  if (kinds > 1) return 'mixed';
  return day.in > 0 ? 'in' : day.out > 0 ? 'out' : 'move';
};

/** The fields the transaction form opens with when you post an occurrence (SCH-11). */
export const postDetails = (o: Occurrence) => {
  const type: 'income' | 'expense' | 'transfer' = o.type === 'deposit' ? 'income' : o.type === 'payment' ? 'expense' : o.type;
  return {
    initialType: type,
    initialFromAccountId: type === 'income' ? undefined : o.accountId,
    initialToAccountId: type === 'income' ? o.accountId : o.toAccountId,
    initialCategory: o.bill ? (type === 'income' ? 'Income' : 'Bills & Utilities') : o.category,
    initialDetails: { date: o.date, amount: round2(o.amount).toFixed(2), description: o.description, merchant: o.merchant ?? '' },
  };
};

/** Where a series' next due date goes once `o` is paid, given what else is open or paid (E-09). */
/**
 * Whether a payment settles what is still open on an occurrence (`o.amount` is the remainder once part paid). Only then
 * does posting or matching move the series on; a part payment leaves the rest open (P2-03).
 */
export const coversOccurrence = (o: Pick<Occurrence, 'amount'>, paid: number) => Math.abs(paid) >= o.amount - 0.01;

export const nextDueAfterPosting = (o: Occurrence, all: Occurrence[]) => {
  const siblings = all.filter(item => item.sourceId === o.sourceId && item.key !== o.key);
  return nextDueAfterPaying(o.series!, o.originalDate, siblings.filter(isOpen).map(item => item.originalDate), siblings.filter(item => item.status === 'paid').map(item => item.originalDate));
};

/** An occurrence in the shape the one-date form takes. */
export const scheduledItemOf = (o: Occurrence, accountName: string): ScheduledItem => ({
  id: o.key,
  isRecurring: o.source === 'recurring',
  date: o.date,
  description: o.description,
  amount: o.flow === 'in' ? o.amount : -o.amount,
  accountName,
  type: o.type,
  originalItem: (o.series ?? o.bill)!,
  isTransfer: o.type === 'transfer',
  isOverride: o.isOverride,
  originalDateForOverride: o.originalDate,
  isSkipped: o.status === 'skipped',
  category: o.category,
  merchant: o.merchant,
  accountId: o.accountId,
});
