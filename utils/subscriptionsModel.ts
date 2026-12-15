import type { Account, Currency, Membership, RecurrenceFrequency, RecurringTransaction, RecurringTransactionOverride, Transaction } from '../types';
import { advanceRecurrenceDate, convertCurrency, parseLocalDate, round2, safeAdd, toLocalISOString } from '../utils';
import { collectReversedTransactionIds, collectSplitParentIds, isRestatedForBalance } from './balanceEngine';
import { addDays, buildOccurrences, isOpen, iso, monthlyEquivalent, type Converter, type Occurrence } from './scheduleModel';
import { isSpendingAllowance } from './spendingAllowances';

/*
 * Subscriptions model: spotting subscriptions in your transactions, and the figures on the page.
 * Pure, and tested in tests/unit/subscriptionsModel.test.ts.
 */

const calendarDayIndex = (dateStr: string): number => {
  const d = parseLocalDate(dateStr.slice(0, 10));
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
};

export interface DetectedSubscription {
  key: string; // Identity-scoped candidate key (prevents one service dismissal from hiding sibling services)
  merchant: string;
  amount: number;
  frequency: RecurrenceFrequency;
  frequencyInterval?: number;
  confidence: 'high' | 'medium';
  averageDay: number;
  lastDate: string;
  occurrences: number;
  accountId: string;
  accountChangedFrom?: string;
  currency: Currency;
}

export const normalizeString = (str: string) => {
    if (!str) return '';
    // 1. Lowercase
    let clean = str.toLowerCase();
    
    // 2. Remove common transaction prefixes/gateway noise
    clean = clean.replace(/^(paypal\s*\*|stripe\s*\*|sq\s*\*|apple\s+bill\s*|google\s*\*|amzn\s*\*|amazon\s*\*|g\.co\/helppay#?)/g, '');
    
    // 3. Remove card numbers and ending details (e.g. *1234, x1234, ending in 1234)
    clean = clean.replace(/(ending\s+in\s+\d+|[\s*-]*[x*]+\d{2,4}\b)/g, '');
    
    // 4. Remove transaction reference codes and dates (e.g. #12345, 12-34, 20240401)
    clean = clean.replace(/(#[a-z0-9_-]+|\b\d{4}-\d{2}-\d{2}\b|\b\d{2}\/\d{2}\/\d{4}\b|\b\d{8,}\b)/g, '');
    
    // 5. Remove common corporate suffixes at the end of words or strings
    clean = clean.replace(/\b(inc|llc|ltd|corp|gmbh|co|com|net|org|srl|sas|se|nl|de|fr|uk|holding|holdings|services|group|pay|payment|bill|billing|subscription|member|membership)\b/g, '');
    
    // 6. Keep only a-z and 0-9 to normalize
    clean = clean.replace(/[^a-z0-9]/g, '');
    
    return clean.trim();
};

interface DetectedCadence {
  frequency: RecurrenceFrequency;
  frequencyInterval: number;
  expectedCycleDays: number;
  timingToleranceDays: number;
}

const calculateFrequency = (intervals: number[]): DetectedCadence | null => {
  if (intervals.length === 0) return null;

  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  const variance = intervals.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / intervals.length;
  const stdDev = Math.sqrt(variance);

  if (avg >= 0.8 && avg <= 1.5 && stdDev <= 0.5) {
    return { frequency: 'daily', frequencyInterval: 1, expectedCycleDays: 1, timingToleranceDays: 0.5 };
  }
  if (avg >= 5.5 && avg <= 8.5 && stdDev <= 2.5) {
    return { frequency: 'weekly', frequencyInterval: 1, expectedCycleDays: 7, timingToleranceDays: 1.0 };
  }
  if (avg >= 12 && avg <= 16 && stdDev <= 3.5) {
    return { frequency: 'biweekly', frequencyInterval: 1, expectedCycleDays: 14, timingToleranceDays: 2.0 };
  }
  if (avg >= 25 && avg <= 35 && stdDev <= 6.0) {
    return { frequency: 'monthly', frequencyInterval: 1, expectedCycleDays: 30, timingToleranceDays: 3.0 };
  }
  if (avg >= 56 && avg <= 66 && stdDev <= 6.0) {
    return { frequency: 'monthly', frequencyInterval: 2, expectedCycleDays: 60, timingToleranceDays: 5.0 };
  }
  if (avg >= 84 && avg <= 97 && stdDev <= 9.0) {
    return { frequency: 'monthly', frequencyInterval: 3, expectedCycleDays: 91, timingToleranceDays: 7.0 };
  }
  if (avg >= 175 && avg <= 190 && stdDev <= 12.0) {
    return { frequency: 'monthly', frequencyInterval: 6, expectedCycleDays: 182, timingToleranceDays: 10.0 };
  }
  if (avg >= 350 && avg <= 380 && stdDev <= 15.0) {
    return { frequency: 'yearly', frequencyInterval: 1, expectedCycleDays: 365, timingToleranceDays: 12.0 };
  }
  return null;
};

const serviceBaseKey = (tx: Pick<Transaction, 'merchant' | 'description'>): string => {
  const raw = (tx.merchant || tx.description || '').trim();
  const stripped = normalizeString(raw);
  // Keep merchant discriminator when stripping gateway/bill prefixes leaves too short a token (e.g. "APPLE BILL TV" -> "applebilltv").
  if (stripped.length >= 3 && !/^apple\s+bill\s+\S{1,4}$/i.test(raw)) return stripped;
  const compact = raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
  if (compact.length >= 3) return compact;
  return (tx.description || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
};

/** Splits a merchant bucket into distinct price/currency/cadence clusters so sibling plans are never merged (PLN-18 / A58). */
const splitMerchantClusters = (txs: Transaction[]): Transaction[][] => {
  const byCurrency = new Map<string, Transaction[]>();
  for (const tx of txs) {
    const c = tx.currency || 'EUR';
    byCurrency.set(c, [...(byCurrency.get(c) ?? []), tx]);
  }
  const clusters: Transaction[][] = [];
  for (const group of byCurrency.values()) {
    const sorted = [...group].sort((a, b) => Math.abs(a.amount) - Math.abs(b.amount));
    let bucket: Transaction[] = [];
    let anchor = 0;
    for (const tx of sorted) {
      const mag = Math.abs(tx.amount);
      if (!bucket.length) {
        bucket = [tx];
        anchor = mag;
      } else if (anchor > 0 && Math.abs(mag - anchor) / anchor <= 0.25) {
        bucket.push(tx);
      } else {
        clusters.push(bucket);
        bucket = [tx];
        anchor = mag;
      }
    }
    if (bucket.length) clusters.push(bucket);
  }
  return clusters;
};

/** Finds repeating settled payments that aren't tracked or ignored yet (SUB-02, P4-06, A58-A60). */
export const detectSubscriptions = (transactions: Transaction[], recurring: RecurringTransaction[], ignored: string[], today: Date): DetectedSubscription[] => {
  const todayStr = iso(today);
  const splitParents = collectSplitParentIds(transactions);
  const reversed = collectReversedTransactionIds(transactions);
  const settledExpenses = transactions.filter(t =>
    t.type === 'expense'
    && t.date.slice(0, 10) <= todayStr
    && !t.isPending
    && !t.isReversed
    && !reversed.has(t.id)
    && !t.transferId
    && !t.isBalanceAdjustment
    && !t.isMarketAdjustment
    && !isRestatedForBalance(t, splitParents)
  );

  const groups = new Map<string, Transaction[]>();
  for (const tx of settledExpenses) {
    const base = serviceBaseKey(tx);
    if (base.length < 3) continue;
    groups.set(base, [...(groups.get(base) ?? []), tx]);
  }

  const candidates: DetectedSubscription[] = [];

  for (const [baseKey, merchantTxs] of groups) {
    const subClusters = splitMerchantClusters(merchantTxs);
    const hasSiblings = subClusters.length > 1;

    for (const rawCluster of subClusters) {
      if (rawCluster.length < 2) continue;

      const groupTxs = [...rawCluster].sort((a, b) => a.date.localeCompare(b.date));
      const intervals: number[] = [];
      for (let i = 1; i < groupTxs.length; i++) {
        intervals.push(calendarDayIndex(groupTxs[i].date) - calendarDayIndex(groupTxs[i - 1].date));
      }

      const detectedCadence = calculateFrequency(intervals);
      if (!detectedCadence) continue;

      const { frequency, frequencyInterval, expectedCycleDays, timingToleranceDays } = detectedCadence;
      const lastTx = groupTxs[groupTxs.length - 1];
      const targetCurrency = (lastTx.currency || 'EUR') as Currency;
      const amounts = groupTxs.map(t => {
        const raw = Math.abs(t.amount);
        return t.currency && t.currency !== targetCurrency ? convertCurrency(raw, t.currency, targetCurrency) : raw;
      });
      const avgAmount = amounts.reduce((sum, a) => sum + a, 0) / amounts.length;
      const minAmount = Math.min(...amounts);
      const maxAmount = Math.max(...amounts);
      const amountVariance = amounts.reduce((sum, a) => sum + Math.pow(a - avgAmount, 2), 0) / amounts.length;
      const amountStdDev = Math.sqrt(amountVariance);

      const isAmountAcceptable = amountStdDev <= avgAmount * 0.20 || ((maxAmount - minAmount) / (avgAmount || 1) <= 0.25);
      if (!isAmountAcceptable && groupTxs.length > 2) continue;

      const daysSinceLast = calendarDayIndex(todayStr) - calendarDayIndex(lastTx.date);
      const maxDaysSinceLast = Math.max(7, Math.round(expectedCycleDays * 2.5));
      if (daysSinceLast > maxDaysSinceLast) continue;

      const candidateKey = hasSiblings
        ? `${baseKey}:${targetCurrency}:${round2(avgAmount)}:${frequency}x${frequencyInterval}`
        : baseKey;
      const isTracked = recurring.some(rt => {
        const rtBase = serviceBaseKey(rt);
        const nameMatch = rtBase === baseKey || (!hasSiblings && (rtBase.includes(baseKey) || baseKey.includes(rtBase)));
        if (!nameMatch) return false;
        if (!hasSiblings) return true;
        const rtAmt = Math.abs(rt.amount);
        return (rt.currency || 'EUR') === targetCurrency && rtAmt > 0 && Math.abs(rtAmt - avgAmount) / rtAmt <= 0.25;
      });
      const isDismissed = ignored.includes(candidateKey) || (!hasSiblings && ignored.includes(baseKey));
      if (isTracked || isDismissed) continue;

      const isAmountConsistent = amountStdDev <= avgAmount * 0.06;
      const hasManyOccurrences = groupTxs.length >= 3;
      const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const intervalVariance = intervals.reduce((a, b) => a + Math.pow(b - avgInterval, 2), 0) / intervals.length;
      const intervalStdDev = Math.sqrt(intervalVariance);
      const isTimingConsistent = intervalStdDev <= timingToleranceDays;
      const confidence = isAmountConsistent && hasManyOccurrences && isTimingConsistent ? 'high' : 'medium';

      const distinctAccounts = [...new Set(groupTxs.map(t => t.accountId).filter(Boolean))];
      const accountChangedFrom = distinctAccounts.length > 1 && distinctAccounts[distinctAccounts.length - 1] === lastTx.accountId
        ? distinctAccounts[distinctAccounts.length - 2]
        : undefined;

      candidates.push({
        key: candidateKey,
        merchant: lastTx.merchant || lastTx.description,
        amount: round2(Math.abs(lastTx.amount)),
        frequency,
        ...(frequencyInterval > 1 ? { frequencyInterval } : {}),
        confidence,
        averageDay: parseLocalDate(lastTx.date).getDate(),
        lastDate: lastTx.date,
        occurrences: groupTxs.length,
        accountId: lastTx.accountId,
        ...(accountChangedFrom ? { accountChangedFrom } : {}),
        currency: lastTx.currency || 'EUR',
      });
    }
  }

  return candidates;
};

/** A found subscription as a draft series, due next on or after today. */
export const seriesFromDetected = (candidate: DetectedSubscription, today: Date): Omit<RecurringTransaction, 'id'> => {
  const interval = candidate.frequencyInterval ?? 1;
  const anchor = parseLocalDate(candidate.lastDate).getDate();
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let next = advanceRecurrenceDate(parseLocalDate(candidate.lastDate), candidate.frequency, interval, anchor);
  for (let i = 0; next < midnight && i < 36; i++) next = advanceRecurrenceDate(next, candidate.frequency, interval, anchor);
  return {
    accountId: candidate.accountId,
    description: candidate.merchant,
    merchant: candidate.merchant,
    amount: candidate.amount,
    type: 'expense',
    category: 'Subscriptions',
    currency: candidate.currency || 'EUR',
    frequency: candidate.frequency,
    frequencyInterval: interval,
    startDate: candidate.lastDate,
    nextDueDate: toLocalISOString(next),
    weekendAdjustment: 'after',
  };
};

const NON_SERVICE_CATEGORIES = new Set(['housing', 'rent', 'mortgage', 'loan', 'loans', 'taxes', 'tax', 'alimony']);

/** A recurring payment that is a service you could cancel, as opposed to rent, a loan or tax. The Subscriptions page's "Services only". */
export const isDigitalOrService = (item: Pick<RecurringTransaction, 'category'>) => {
  const cat = (item.category || '').trim().toLowerCase();
  if (!cat) return true;
  if (cat.includes('subscription') || cat.includes('streaming') || cat.includes('software') || cat.includes('membership')) return true;
  return !NON_SERVICE_CATEGORIES.has(cat);
};

export type ServiceStatus = 'active' | 'paused' | 'cancelled';

export const serviceStatus = (rt: Pick<RecurringTransaction, 'pausedAt' | 'endDate'>, today: Date): ServiceStatus => {
  if (rt.pausedAt) return 'paused';
  return rt.endDate && rt.endDate < iso(today) ? 'cancelled' : 'active';
};

/** Recurring payments you've added yourself (excluding spending allowances), soonest first. */
export const services = (recurring: RecurringTransaction[]) => recurring
  .filter(rt => rt.type === 'expense' && !rt.isSynthetic && !isSpendingAllowance(rt))
  .sort((a, b) => (a.nextDueDate < b.nextDueDate ? -1 : 1));

export const pauseService = (rt: RecurringTransaction, today: Date): RecurringTransaction => ({ ...rt, pausedAt: iso(today) });

/** Back on: the next payment is the first date from today, never one missed while it was paused. */
export const resumeService = (rt: RecurringTransaction, today: Date): RecurringTransaction => {
  const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
  const todayStr = iso(today);
  let next = parseLocalDate(rt.nextDueDate);
  for (let guard = 0; iso(next) < todayStr && guard < 5000; guard++) next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
  return { ...rt, pausedAt: undefined, endDate: undefined, nextDueDate: iso(next) };
};

export const cancelService = (rt: RecurringTransaction, today: Date): RecurringTransaction => ({ ...rt, endDate: iso(addDays(today, -1)) });

/**
 * Ends future renewals on a prepaid or contracted subscription while preserving paid access end date
 * without inventing an immediate refund or current-period savings (P4-07, A62).
 */
export const cancelServiceAtPeriodEnd = (
  rt: RecurringTransaction,
  today: Date,
  options: { accessEndsOn?: string; endDate?: string; prepaidNonRefundable?: boolean; cancellationDeadline?: string } = {},
): RecurringTransaction => {
  const todayStr = iso(today);
  const renewalBefore = rt.nextDueDate && rt.nextDueDate > todayStr
    ? iso(addDays(parseLocalDate(rt.nextDueDate), -1))
    : iso(addDays(today, -1));
  const accessEndsOn = options.accessEndsOn || rt.subscriptionDetails?.accessEndsOn || (rt.nextDueDate > todayStr ? rt.nextDueDate : undefined);
  return {
    ...rt,
    endDate: options.endDate ?? renewalBefore,
    subscriptionDetails: {
      ...(rt.subscriptionDetails ?? {}),
      ...(accessEndsOn ? { accessEndsOn } : {}),
      ...(options.cancellationDeadline ? { cancellationDeadline: options.cancellationDeadline } : {}),
      prepaidNonRefundable: options.prepaidNonRefundable ?? rt.subscriptionDetails?.prepaidNonRefundable ?? true,
    },
  };
};

export interface SubscriptionCashProjection {
  monthlyEquivalent: number;
  annualizedEquivalent: number;
  charges30d: number;
  charges90d: number;
  charges365d: number;
  count: number;
}

export const subscriptionCashProjection = (
  active: RecurringTransaction[],
  today: Date,
  convert: Converter,
  options: RenewalOptions = {},
): SubscriptionCashProjection => {
  const monthlyEquivalentTotal = round2(active.reduce((sum, rt) => safeAdd(sum, convert(monthlyEquivalent(rt), rt.currency)), 0));
  const r30 = renewals(active, today, convert, 30, options).reduce((s, r) => safeAdd(s, r.amount), 0);
  const r90 = renewals(active, today, convert, 90, options).reduce((s, r) => safeAdd(s, r.amount), 0);
  const r365 = renewals(active, today, convert, 365, options).reduce((s, r) => safeAdd(s, r.amount), 0);
  return {
    monthlyEquivalent: monthlyEquivalentTotal,
    annualizedEquivalent: round2(monthlyEquivalentTotal * 12),
    charges30d: round2(r30),
    charges90d: round2(r90),
    charges365d: round2(r365),
    count: active.length,
  };
};

export interface SubscriptionAccountScopeRow {
  accountId: string;
  accountName: string;
  currency: Currency;
  serviceCount: number;
  monthlyEquivalent: number;
  charges30d: number;
  charges365d: number;
}

export const subscriptionAccountSummary = (
  active: RecurringTransaction[],
  accounts: Account[],
  today: Date,
  convert: Converter,
  options: RenewalOptions = {},
): SubscriptionAccountScopeRow[] => {
  const accMap = new Map(accounts.map(a => [a.id, a]));
  const byAcc = new Map<string, RecurringTransaction[]>();
  for (const rt of active) {
    const id = rt.accountId || 'unassigned';
    byAcc.set(id, [...(byAcc.get(id) ?? []), rt]);
  }
  return [...byAcc.entries()].map(([accountId, items]) => {
    const proj = subscriptionCashProjection(items, today, convert, options);
    const acc = accMap.get(accountId);
    return {
      accountId,
      accountName: acc?.name ?? 'Unassigned',
      currency: acc?.currency ?? 'EUR',
      serviceCount: items.length,
      monthlyEquivalent: proj.monthlyEquivalent,
      charges30d: proj.charges30d,
      charges365d: proj.charges365d,
    };
  }).sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);
};

export type SubscriptionScenarioAction =
  | { serviceId: string; kind: 'cancel'; prepaidNonRefundable?: boolean }
  | { serviceId: string; kind: 'pause' }
  | { serviceId: string; kind: 'downgrade'; newAmount: number }
  | { serviceId: string; kind: 'frequency'; frequency: RecurrenceFrequency; frequencyInterval?: number; newAmount?: number };

export interface SubscriptionScenarioComparison {
  before: SubscriptionCashProjection;
  after: SubscriptionCashProjection;
  datedCashSaved30d: number;
  datedCashSaved90d: number;
  datedCashSaved365d: number;
  monthlyEquivalentDelta: number;
  prepaidNoticeCount: number;
}

/**
 * Pure isolated scenario comparison (cancel / pause / downgrade / frequency) respecting
 * prepaid access and dated renewal timing (P4-08, A62). Never mutates series or external state.
 */
export const simulateSubscriptionScenario = (
  active: RecurringTransaction[],
  today: Date,
  convert: Converter,
  actions: readonly SubscriptionScenarioAction[],
  options: RenewalOptions = {},
): SubscriptionScenarioComparison => {
  const before = subscriptionCashProjection(active, today, convert, options);
  const actionMap = new Map(actions.map(a => [a.serviceId, a]));
  let prepaidNoticeCount = 0;

  const modified: RecurringTransaction[] = [];
  for (const rt of active) {
    const action = actionMap.get(rt.id);
    if (!action) {
      modified.push(rt);
      continue;
    }
    if (action.kind === 'pause') {
      continue;
    }
    if (action.kind === 'cancel') {
      const isPrepaid = action.prepaidNonRefundable ?? !!rt.subscriptionDetails?.prepaidNonRefundable;
      if (isPrepaid || rt.frequency === 'yearly') prepaidNoticeCount += 1;
      const cancelled = cancelServiceAtPeriodEnd(rt, today, { prepaidNonRefundable: isPrepaid });
      modified.push(cancelled);
      continue;
    }
    if (action.kind === 'downgrade') {
      modified.push({ ...rt, amount: round2(Math.max(0, action.newAmount)) });
      continue;
    }
    if (action.kind === 'frequency') {
      modified.push({
        ...rt,
        frequency: action.frequency,
        frequencyInterval: action.frequencyInterval ?? 1,
        ...(action.newAmount !== undefined ? { amount: round2(Math.max(0, action.newAmount)) } : {}),
      });
    }
  }

  const after = subscriptionCashProjection(modified, today, convert, options);
  return {
    before,
    after,
    datedCashSaved30d: round2(before.charges30d - after.charges30d),
    datedCashSaved90d: round2(before.charges90d - after.charges90d),
    datedCashSaved365d: round2(before.charges365d - after.charges365d),
    monthlyEquivalentDelta: round2(after.monthlyEquivalent - before.monthlyEquivalent),
    prepaidNoticeCount,
  };
};

export interface ServiceTotals { monthly: number; yearly: number; count: number; dueSoon: number; renewing: number; renewingCount: number }

export interface Renewal { service: RecurringTransaction; date: string; amount: number; /** The engine's occurrence, for the shared event sheet (P2-02). */ occurrence?: Occurrence }

export interface RenewalOptions {
  transactions?: Transaction[];
  overrides?: RecurringTransactionOverride[];
  accounts?: Account[];
}

/**
 * Every open upcoming renewal in the next `days` days, soonest first (D-028, AUD-006).
 * Derived from the canonical occurrence & reconciliation engine so already-paid cycles,
 * skipped overrides, and overridden amounts/dates are accurately reflected.
 */
export const renewals = (
  active: RecurringTransaction[],
  today: Date,
  convert: Converter,
  days = 30,
  options: RenewalOptions = {},
): Renewal[] => {
  const to = addDays(today, days);
  const byId = new Map(active.map(rt => [rt.id, rt]));
  const occurrences = buildOccurrences({
    recurring: active,
    overrides: options.overrides ?? [],
    bills: [],
    accounts: options.accounts ?? [],
    transactions: options.transactions ?? [],
    from: today,
    to,
    today,
    overdueDays: 0,
    includeSynthetic: false,
  });

  const todayStr = iso(today);
  const endStr = iso(to);
  return occurrences
    .filter(o => isOpen(o) && o.date >= todayStr && o.date <= endStr)
    .map(o => ({
      service: o.series ?? byId.get(o.sourceId)!,
      date: o.date,
      amount: convert(o.amount, o.currency),
      occurrence: o,
    }))
    .filter(item => !!item.service)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.service.id.localeCompare(b.service.id)));
};

export const serviceTotals = (
  active: RecurringTransaction[],
  today: Date,
  convert: Converter,
  options: RenewalOptions = {},
): ServiceTotals => {
  const monthly = round2(active.reduce((sum, rt) => safeAdd(sum, convert(monthlyEquivalent(rt), rt.currency)), 0));
  const soon = iso(addDays(today, 7));
  const coming = renewals(active, today, convert, 30, options);
  const dueSoonIds = new Set(coming.filter(item => item.date <= soon).map(item => item.service.id));
  return {
    monthly,
    yearly: round2(monthly * 12),
    count: active.length,
    dueSoon: dueSoonIds.size,
    renewing: round2(coming.reduce((sum, item) => safeAdd(sum, item.amount), 0)),
    renewingCount: coming.length,
  };
};

/** What paused services would cost each month. */
export const savedByPausing = (paused: RecurringTransaction[], convert: Converter) =>
  round2(paused.reduce((sum, rt) => safeAdd(sum, convert(monthlyEquivalent(rt), rt.currency)), 0));

/** Cards that run out within `days` days (including today). */
export const expiringCards = (cards: Membership[], today: Date, days = 30) => {
  const from = iso(today);
  const to = iso(addDays(today, days));
  return cards.filter(card => !!card.expiryDate && card.expiryDate.slice(0, 10) >= from && card.expiryDate.slice(0, 10) <= to);
};

export interface SubscriptionPriceChange {
  key: string;
  service: RecurringTransaction;
  previousAmount: number;
  newAmount: number;
  date: string;
}

/**
 * Determines whether a transaction matches an active recurring subscription by comparing full detail.
 * Prevents false positives where unrelated transactions sharing only a parent merchant name
 * (e.g. general banking fees from KBC vs. a specific "Complimentary Pension Plan" or mortgage)
 * would otherwise be flagged as price changes.
 */
export const matchesSubscriptionDetail = (rt: RecurringTransaction, tx: Transaction): boolean => {
  // 1. Explicit link is definitive
  if (tx.recurringSourceId === rt.id) return true;

  // 2. Account mismatch check: if both specify an account, they must match
  if (rt.accountId && tx.accountId && rt.accountId !== tx.accountId) return false;

  // 3. Date check: transaction cannot precede the subscription start date
  if (rt.startDate && tx.date < rt.startDate) return false;

  // 4. Category compatibility check (if both specify specific categories)
  if (rt.category && tx.category) {
    const c1 = rt.category.trim().toLowerCase();
    const c2 = tx.category.trim().toLowerCase();
    const isGeneric = (c: string) =>
      c === 'uncategorised' || c === 'other' || c === 'general' || c === 'subscriptions';
    if (!isGeneric(c1) && !isGeneric(c2) && c1 !== c2 && !c1.includes(c2) && !c2.includes(c1)) {
      return false;
    }
  }

  const rtMerchant = normalizeString(rt.merchant || '');
  const rtDesc = normalizeString(rt.description || '');
  const txMerchant = normalizeString(tx.merchant || '');
  const txDesc = normalizeString(tx.description || '');
  const txRaw = `${tx.merchant || ''} ${tx.description || ''}`.toLowerCase();

  // Case A: Subscription has a distinct description different from merchant
  // (e.g. merchant: "KBC", description: "Complimentary Pension Plan" or "Mortgage")
  if (rtDesc && rtMerchant && rtDesc !== rtMerchant) {
    const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'monthly', 'recurring', 'plan', 'payment']);
    const descTokens = (rt.description || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !STOPWORDS.has(w));

    const exactNormDescMatch = txDesc === rtDesc || txDesc.includes(rtDesc) || normalizeString(txRaw).includes(rtDesc);
    const tokensMatch = descTokens.length > 0 && descTokens.some(token => txRaw.includes(token));

    if (!exactNormDescMatch && !tokensMatch) {
      return false;
    }

    // Also verify merchant consistency if transaction specifies one
    if (txMerchant && rtMerchant && !txMerchant.includes(rtMerchant) && !rtMerchant.includes(txMerchant)) {
      return false;
    }

    return true;
  }

  // Case B: Subscription description is identical to merchant or one is missing (e.g. "Netflix")
  const primaryKey = rtMerchant || rtDesc;
  if (!primaryKey || primaryKey.length < 3) return false;

  if (txMerchant === primaryKey || txDesc === primaryKey) return true;

  // Check word boundary match in raw transaction detail
  const rawKey = (rt.merchant || rt.description || '').toLowerCase().trim();
  if (rawKey.length >= 3) {
    const cleanKey = rawKey.replace(/[^a-z0-9]/g, '');
    if (cleanKey.length >= 3 && txRaw.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).includes(cleanKey)) {
      return true;
    }
  }

  return normalizeString(txRaw) === primaryKey;
};

/** Detects active recurring services whose latest matching transaction differs in price (converted to the service's currency). */
export const priceChanges = (
  active: RecurringTransaction[],
  transactions: Transaction[],
  dismissedKeys: string[] = [],
  today: Date = new Date(),
): SubscriptionPriceChange[] => {
  const todayIso = iso(today);
  const reversed = collectReversedTransactionIds(transactions);
  const splitParents = collectSplitParentIds(transactions);
  const changes: SubscriptionPriceChange[] = [];
  for (const rt of active) {
    const expected = round2(Math.abs(rt.amount));
    if (expected <= 0) continue;

    const matching = transactions
      .filter(
        tx =>
          tx.type === 'expense' &&
          tx.date.slice(0, 10) <= todayIso &&
          !tx.isPending &&
          !tx.isReversed &&
          !reversed.has(tx.id) &&
          !tx.transferId &&
          !tx.isBalanceAdjustment &&
          !tx.isMarketAdjustment &&
          !isRestatedForBalance(tx, splitParents)
      )
      .filter(tx => matchesSubscriptionDetail(rt, tx))
      .sort((a, b) => b.date.localeCompare(a.date));

    const latest = matching[0];
    if (!latest) continue;

    const rtCurrency = (rt.currency || 'EUR') as Currency;
    const latestInRtCurrency = round2(
      latest.currency && latest.currency !== rtCurrency
        ? convertCurrency(Math.abs(latest.amount), latest.currency, rtCurrency)
        : Math.abs(latest.amount)
    );

    const diff = Math.abs(latestInRtCurrency - expected);

    // Plausible subscription price change bounds:
    // An unlinked match must fall within 0.5x to 2.0x of expected amount to prevent
    // small incidental fees or large unrelated purchases from triggering false price alerts.
    const isExplicitlyLinked = latest.recurringSourceId === rt.id;
    if (!isExplicitlyLinked) {
      if (latestInRtCurrency < expected * 0.5 || latestInRtCurrency > expected * 2.0) {
        continue;
      }
    }

    if (diff >= 0.5 && diff / expected >= 0.03 && diff / expected <= 1.0) {
      const key = `${rt.id}:${latest.id}:${latestInRtCurrency}`;
      if (!dismissedKeys.includes(key)) {
        changes.push({
          key,
          service: rt,
          previousAmount: expected,
          newAmount: latestInRtCurrency,
          date: latest.date,
        });
      }
    }
  }
  return changes;
};

/**
 * Gives each label on a timeline a lane so none overlap. Positions are sorted, in the same units as the width. A label
 * with no free lane gets null and shows as a dot alone, which keeps its own name and date.
 */
export const assignLabelLanes = (positions: number[], labelWidth: number, laneCount: number): (number | null)[] => {
  const laneEnds: number[] = Array(laneCount).fill(-Infinity);
  return positions.map(position => {
    const lane = laneEnds.findIndex(end => position - labelWidth / 2 >= end);
    if (lane === -1) return null;
    laneEnds[lane] = position + labelWidth / 2;
    return lane;
  });
};

