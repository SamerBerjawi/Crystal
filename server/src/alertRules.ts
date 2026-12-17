import { invoiceDateKey, invoiceScheduleRows } from './invoiceSchedule';
import { collectReversedTransactionIds } from './ledgerReversals';
import { closureScanPadding, moveOffClosedDays } from './businessDays';
import { warrantBillMatches } from './warrantBillMatches';
/*
 * Alert rules. Pure functions over a user's data blob: no database, no network, no clock except the one passed in.
 * The scheduler (alerts.ts) runs them for every user, drops what was already sent, and delivers the rest.
 *
 * The blob is untyped JSON here, so every read is defensive: a missing or malformed field skips that item, it never
 * throws. Amounts are only compared in the currency they were recorded in, because the server has no exchange rates.
 */

export type AlertKind = 'consent' | 'budget' | 'duplicate' | 'lowBalance' | 'priceHike' | 'weekly';

export interface AlertRules {
    consent: boolean;
    budget: boolean;
    /** Share of a monthly budget, 0 to 1, that raises the first warning. Passing 100% always raises one more. */
    budgetThreshold: number;
    duplicate: boolean;
    lowBalance: boolean;
    /** Warn when a checking account is projected to drop below this, in the account's own currency. */
    lowBalanceFloor: number;
    lowBalanceDays: number;
    priceHike: boolean;
    /** A short summary of the week that just ended, sent Monday to Wednesday. */
    weekly: boolean;
}

export const DEFAULT_RULES: AlertRules = {
    consent: true,
    budget: true,
    budgetThreshold: 0.8,
    duplicate: true,
    lowBalance: true,
    lowBalanceFloor: 0,
    lowBalanceDays: 7,
    priceHike: true,
    weekly: false,
};

export interface AlertCandidate {
    /** Stable for the same event, so an alert is sent once. */
    key: string;
    kind: AlertKind;
    title: string;
    message: string;
    priority: 'default' | 'high';
}

type Json = Record<string, any>;

const billPaymentLinkIds = (bill: Json): string[] => {
    const more = Array.isArray(bill.linkedTransactionIds) ? bill.linkedTransactionIds : [];
    return [...new Set([bill.linkedTransactionId, ...more].filter((id): id is string => typeof id === 'string' && id.length > 0))];
};


const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso: unknown): Date | null => {
    if (typeof iso !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const num = (v: unknown): number | null => {
    const n = typeof v === 'string' ? parseFloat(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : []);
const money = (amount: number, currency: string) => {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount); } catch { return `${amount.toFixed(2)} ${currency}`; }
};
const labelOf = (tx: Json) => String(tx.merchant || tx.description || 'a payment').trim();

/** Rate of one unit in EUR. Saved preferences first, EUR is 1. Null when unknown. */
const rateIn = (rates: Json, code: string): number | null => {
    if (code === 'EUR') return 1;
    const rate = num(rates[code]);
    return rate && rate > 0 ? rate : null;
};

/** Real spending: not a transfer, a split or combined parent, pending, reversed, or a balance adjustment. */
const isSpend = (tx: Json) =>
    tx.type === 'expense' && !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent && !tx.isBalanceAdjustment && !tx.isMarketAdjustment && !tx.isPending && !tx.isReversed;

/** The bank sessions that end soon. Staged at 14, 7 and 1 days, like the in-app banner. */
const consentAlerts = (data: Json, now: Date): AlertCandidate[] =>
    list(data.enableBankingConnections).flatMap(connection => {
        const ends = typeof connection.sessionExpiresAt === 'string' ? new Date(connection.sessionExpiresAt).getTime() : NaN;
        if (!Number.isFinite(ends) || connection.status === 'disconnected') return [];
        const daysLeft = Math.ceil((ends - now.getTime()) / DAY_MS);
        const stage = daysLeft <= 0 ? 'expired' : daysLeft <= 1 ? 'last-day' : daysLeft <= 7 ? 'week' : daysLeft <= 14 ? 'fortnight' : null;
        if (!stage) return [];
        const bank = String(connection.selectedBank || 'Your bank');
        const message = stage === 'expired' ? `${bank} access has ended. Reconnect to keep syncing.`
            : stage === 'last-day' ? `${bank} access ends within a day. Renew it now to avoid a gap.`
            : `${bank} access ends in ${daysLeft} days. Renew it to keep syncing.`;
        return [{ key: `consent:${connection.id}:${stage}`, kind: 'consent' as const, title: 'Bank connection', message, priority: stage === 'week' || stage === 'fortnight' ? 'default' as const : 'high' as const }];
    });

const descendantNames = (categories: Json[], name: string): Set<string> => {
    const out = new Set<string>([name]);
    const visit = (nodes: Json[]): boolean => nodes.some(node => {
        if (node.name === name) {
            const collect = (n: Json) => { out.add(String(n.name)); list(n.subCategories).forEach(collect); };
            collect(node);
            return true;
        }
        return visit(list(node.subCategories));
    });
    visit(categories);
    return out;
};

/** Monthly budgets that reached the threshold, and again once they are used up. */
const budgetAlerts = (data: Json, now: Date, rules: AlertRules): AlertCandidate[] => {
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const categories = list(data.expenseCategories);
    const transactions = list(data.transactions).filter(tx => isSpend(tx) && typeof tx.date === 'string' && tx.date.startsWith(month));
    const preferences: Json = data.preferences && typeof data.preferences === 'object' ? data.preferences : {};
    const rates: Json = { ...(preferences.conversionRates ?? {}), ...(preferences.manualRates ?? {}) };
    return list(data.budgets).flatMap(budget => {
        const limit = num(budget.amount);
        if (!limit || limit <= 0) return [];
        const currency = String(budget.currency || '');
        const target = currency.toUpperCase();
        const names = descendantNames(categories, String(budget.categoryName));
        const spent = transactions
            .filter(tx => names.has(String(tx.category)))
            .reduce((sum, tx) => {
                const raw = Math.abs(num(tx.amount) ?? 0);
                if (!raw) return sum;
                const from = String(tx.currency || currency).toUpperCase();
                if (from === target) return sum + raw;
                const fromRate = rateIn(rates, from);
                const targetRate = target ? rateIn(rates, target) : null;
                return fromRate && targetRate ? sum + (raw * fromRate) / targetRate : sum;
            }, 0);
        const used = spent / limit;
        const label = String(budget.categoryName);
        const out: AlertCandidate[] = [];
        if (used >= 1) {
            out.push({ key: `budget:${budget.id}:${month}:100`, kind: 'budget', title: 'Budget used up', message: `${label}: ${money(spent, currency)} spent of ${money(limit, currency)} this month.`, priority: 'high' });
        } else if (used >= rules.budgetThreshold) {
            out.push({ key: `budget:${budget.id}:${month}:${Math.round(rules.budgetThreshold * 100)}`, kind: 'budget', title: 'Budget almost used', message: `${label}: ${Math.round(used * 100)}% used, ${money(limit - spent, currency)} left this month.`, priority: 'default' });
        }
        return out;
    });
};

/** The same amount to the same payee on one account within two days, neither tied to a recurring series. */
const duplicateAlerts = (data: Json, now: Date): AlertCandidate[] => {
    const since = isoOf(new Date(now.getTime() - 3 * DAY_MS));
    const recent = list(data.transactions).filter(tx => isSpend(tx) && !tx.recurringSourceId && typeof tx.date === 'string' && tx.date >= since);
    const out: AlertCandidate[] = [];
    const seen = new Set<string>();
    recent.forEach((a, i) => {
        recent.slice(i + 1).forEach(b => {
            const amountA = num(a.amount), amountB = num(b.amount);
            if (amountA === null || amountA !== amountB || a.accountId !== b.accountId || labelOf(a).toLowerCase() !== labelOf(b).toLowerCase()) return;
            const gap = Math.abs((dateOf(a.date)?.getTime() ?? 0) - (dateOf(b.date)?.getTime() ?? 0)) / DAY_MS;
            if (gap > 2) return;
            const key = `dup:${[String(a.id), String(b.id)].sort().join(':')}`;
            if (seen.has(key)) return;
            seen.add(key);
            out.push({ key, kind: 'duplicate', title: 'Possible duplicate charge', message: `${labelOf(a)} charged ${money(Math.abs(amountA), String(a.currency || 'EUR'))} twice (${a.date}${a.date === b.date ? '' : ` and ${b.date}`}).`, priority: 'high' });
        });
    });
    return out;
};

/** Recurring payments whose last real charge is higher than the amount the series expects. */
const priceHikeAlerts = (data: Json, now: Date): AlertCandidate[] => {
    const todayIso = isoOf(now);
    const latest = new Map<string, Json>();
    list(data.transactions).filter(tx => tx.recurringSourceId && isSpend(tx)).forEach(tx => {
        const current = latest.get(String(tx.recurringSourceId));
        if (!current || String(tx.date) > String(current.date)) latest.set(String(tx.recurringSourceId), tx);
    });
    return list(data.recurringTransactions).flatMap(series => {
        if (series.type !== 'expense' || series.pausedAt || series.isSkipped || series.isSynthetic || series.spendingAllowance?.kind === 'allowance') return [];
        if (typeof series.endDate === 'string' && series.endDate.slice(0, 10) < todayIso) return [];
        const charge = latest.get(String(series.id));
        const expected = num(series.amount), charged = charge ? Math.abs(num(charge.amount) ?? 0) : 0;
        if (!charge || !expected || charged - expected < 0.5 || charged < expected * 1.02) return [];
        const currency = String(series.currency || charge.currency || 'EUR');
        return [{ key: `price:${series.id}:${charge.id}`, kind: 'priceHike' as const, title: 'Price went up', message: `${labelOf(series)} charged ${money(charged, currency)}, up from ${money(expected, currency)}.`, priority: 'default' as const }];
    });
};

const clampedDay = (year: number, month: number, day: number) => {
    const last = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, last));
};

const STEP: Record<string, (d: Date, n: number) => Date> = {
    daily: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
    weekly: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n),
    biweekly: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 14 * n),
    monthly: (d, n) => clampedDay(d.getFullYear(), d.getMonth() + n, d.getDate()),
    yearly: (d, n) => clampedDay(d.getFullYear() + n, d.getMonth(), d.getDate()),
};

/** Dates a series falls due in (from, to], starting at its next due date. */
export const occurrencesBetween = (series: Json, from: Date, to: Date): Date[] => {
    const step = STEP[String(series.frequency)];
    const first = dateOf(series.nextDueDate);
    if (!step || !first) return [];
    const interval = Math.max(1, num(series.frequencyInterval) ?? 1);
    const end = dateOf(series.endDate);
    const out: Date[] = [];
    for (let i = 0; i < 400; i++) {
        const day = step(first, i * interval);
        if (day > to || (end && day > end)) break;
        if (day > from) out.push(day);
    }
    return out;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const normLabel = (s: unknown) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const daysApart = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);

const SERVER_SETTLEMENT_CAT_RE = /\b(credit card settlement|credit card payment|card settlement|card payment)\b/i;
const SERVER_NON_SETTLEMENT_CAT_RE = /\b(cash advance|atm|withdrawal|fee|fees|interest|refund|cashback|reward|shopping|grocer|dining|travel|purchase|balance transfer)\b/i;
const SERVER_REVERSAL_CUE_RE = /\b(revers|return|bounc|chargeback|failed|undo|cancel|clawback)/i;
const SERVER_FUNDING_TYPES = new Set(['Checking', 'Savings', 'Other Assets']);

const buildServerCardPeriod = (year: number, month: number, startDay: number, dueDay: number) => {
    const start = clampedDay(year, month, startDay);
    const nextStart = clampedDay(year, month + 1, startDay);
    const end = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
    let paymentDue = clampedDay(end.getFullYear(), end.getMonth(), dueDay);
    if (paymentDue <= end) paymentDue = clampedDay(end.getFullYear(), end.getMonth() + 1, dueDay);
    return { start, end, paymentDue, startIso: isoOf(start), endIso: isoOf(end), paymentDueIso: isoOf(paymentDue) };
};

/**
 * Server-side FIFO credit card statement parity for `lowBalanceAlerts` (Follow-up 3):
 * returns unpaid statement dues (remaining > 0.005) settled from checking accounts, honoring
 * closed/open FIFO settlements, reversals, pending exclusion, and reference-date cutoff.
 */
const serverCreditCardDues = (
    card: Json,
    allTxs: Json[],
    accountsById: Map<string, Json>,
    txByTransferId: Map<string, Json[]>,
    today: Date,
    reservedTransfers: Set<string>,
    debtReceiptIds: Set<string>,
): { due: Date; dueIso: string; amount: number; statementKey: string }[] => {
    const startDay = num(card.statementStartDate);
    const dueDay = num(card.paymentDate);
    if (!startDay || !dueDay) return [];
    const cardTxs = allTxs.filter(tx =>
        tx.accountId === card.id && !tx.isSplitParent && !tx.isCombinedParent && !tx.isBalanceAdjustment && !tx.isPending && typeof tx.date === 'string'
    );
    if (cardTxs.length === 0) return [];

    // Find current period (earliest paymentDue >= today) and build consecutive periods back to earliest tx (max 60m).
    const probe = [];
    for (let o = -4; o <= 4; o++) probe.push(buildServerCardPeriod(today.getFullYear(), today.getMonth() + o, startDay, dueDay));
    let curIdx = probe.findIndex(p => p.paymentDue >= today);
    if (curIdx === -1) curIdx = 4;
    const prevPeriod = probe[Math.max(0, curIdx - 1)];
    const futurePeriod = probe[Math.min(probe.length - 1, curIdx + 1)];

    const minLookback = clampedDay(prevPeriod.start.getFullYear(), prevPeriod.start.getMonth() - 60, startDay);
    let earliest = clampedDay(prevPeriod.start.getFullYear(), prevPeriod.start.getMonth() - 6, startDay);
    for (const tx of cardTxs) {
        const d = dateOf(tx.date);
        if (d && d < earliest) earliest = d;
    }
    if (earliest < minLookback) earliest = minLookback;

    const periods = [];
    let y = earliest.getFullYear(), m = earliest.getMonth() - 1, g = 0;
    while (g++ < 120) {
        const p = buildServerCardPeriod(y, m, startDay, dueDay);
        periods.push(p);
        if (p.startIso >= futurePeriod.startIso) break;
        m += 1;
    }

    const spendByIdx = new Array<number>(periods.length).fill(0);
    const settlements: { dateIso: string; amount: number }[] = [];
    const reversals: { dateIso: string; amount: number }[] = [];
    let preWindowNet = 0;
    const windowStartIso = periods[0]?.startIso ?? prevPeriod.startIso;

    const classify = (tx: Json): 'payment' | 'reversal' | null => {
        if (tx.isReversed || tx.isMarketAdjustment || String(tx.transferId || '').startsWith('spare-')) return null;
        const cat = String(tx.category || '').trim().toLowerCase();
        const desc = String(tx.description || '').trim().toLowerCase();
        const explicitSettle = SERVER_SETTLEMENT_CAT_RE.test(cat);
        if (!explicitSettle && SERVER_NON_SETTLEMENT_CAT_RE.test(cat)) return null;
        const hasRev = SERVER_REVERSAL_CUE_RE.test(desc) || SERVER_REVERSAL_CUE_RE.test(cat);
        const amt = num(tx.amount) ?? 0;
        if (tx.transferId) {
            const grp = txByTransferId.get(String(tx.transferId)) ?? [];
            const other = grp.find(o => o.id !== tx.id && o.accountId !== card.id && !o.isPending && !o.isReversed);
            if (other) {
                const otherAcc = accountsById.get(String(other.accountId));
                const validCounter = (card.settlementAccountId && other.accountId === card.settlementAccountId)
                    || (otherAcc ? SERVER_FUNDING_TYPES.has(String(otherAcc.type)) : true);
                if (tx.type === 'income' && amt > 0 && other.type === 'expense') return (explicitSettle || validCounter) ? 'payment' : null;
                if (tx.type === 'expense' && amt < 0 && other.type === 'income') return (validCounter && (explicitSettle || hasRev)) ? 'reversal' : null;
                return null;
            }
            if (explicitSettle) {
                if (tx.type === 'income' && amt > 0) return 'payment';
                if (tx.type === 'expense' && amt < 0 && hasRev) return 'reversal';
            }
            return null;
        }
        if (explicitSettle) {
            if (tx.type === 'income' && amt > 0) return 'payment';
            if (tx.type === 'expense' && amt < 0 && hasRev) return 'reversal';
        }
        return null;
    };

    for (const tx of cardTxs) {
        const dIso = String(tx.date).slice(0, 10);
        const amt = num(tx.amount);
        if (amt === null) continue;
        const kind = classify(tx);
        if (kind === 'payment') {
            if (typeof tx.id === 'string') debtReceiptIds.add(tx.id);
            if (tx.transferId) reservedTransfers.add(String(tx.transferId));
            if (dIso < windowStartIso) preWindowNet += amt;
            else settlements.push({ dateIso: dIso, amount: round2(amt) });
            continue;
        }
        if (kind === 'reversal') {
            if (typeof tx.id === 'string') debtReceiptIds.add(tx.id);
            if (tx.transferId) reservedTransfers.add(String(tx.transferId));
            if (dIso < windowStartIso) preWindowNet += amt;
            else reversals.push({ dateIso: dIso, amount: round2(Math.abs(amt)) });
            continue;
        }
        if (tx.isReversed) continue;
        if (dIso < windowStartIso) { preWindowNet += amt; continue; }
        const idx = periods.findIndex(p => dIso >= p.startIso && dIso <= p.endIso);
        if (idx >= 0) spendByIdx[idx] = round2(spendByIdx[idx] + amt);
    }

    settlements.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    reversals.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    const effSettle = settlements.map(s => ({ ...s, remaining: s.amount }));
    for (const rev of reversals) {
        let r = rev.amount;
        for (let i = effSettle.length - 1; i >= 0 && r > 0.005; i--) {
            if (effSettle[i].dateIso > rev.dateIso) continue;
            const take = Math.min(r, effSettle[i].remaining);
            effSettle[i].remaining = round2(effSettle[i].remaining - take);
            r = round2(r - take);
        }
    }

    let openingDebt = preWindowNet < -0.005 ? round2(Math.abs(preWindowNet)) : 0;
    let carryCredit = preWindowNet > 0.005 ? round2(preWindowNet) : 0;
    const remByIdx = spendByIdx.map(b => (b < 0 ? round2(Math.abs(b)) : 0));
    for (let i = 0; i < periods.length; i++) {
        if (spendByIdx[i] > 0.005) carryCredit = round2(carryCredit + spendByIdx[i]);
        else if (remByIdx[i] > 0.005 && carryCredit > 0.005) {
            const app = round2(Math.min(carryCredit, remByIdx[i]));
            remByIdx[i] = round2(remByIdx[i] - app);
            carryCredit = round2(carryCredit - app);
        }
    }

    for (const pmt of effSettle) {
        let avail = pmt.remaining;
        if (avail <= 0.005) continue;
        if (openingDebt > 0.005) {
            const a = round2(Math.min(avail, openingDebt));
            openingDebt = round2(openingDebt - a);
            avail = round2(avail - a);
        }
        for (let i = 0; i < periods.length && avail > 0.005; i++) {
            if (periods[i].endIso >= pmt.dateIso) break;
            if (remByIdx[i] <= 0.005) continue;
            const a = round2(Math.min(avail, remByIdx[i]));
            remByIdx[i] = round2(remByIdx[i] - a);
            avail = round2(avail - a);
        }
        if (avail > 0.005) {
            const openIdx = periods.findIndex(p => pmt.dateIso >= p.startIso && pmt.dateIso <= p.endIso);
            if (openIdx >= 0 && remByIdx[openIdx] > 0.005) {
                const a = round2(Math.min(avail, remByIdx[openIdx]));
                remByIdx[openIdx] = round2(remByIdx[openIdx] - a);
                avail = round2(avail - a);
            }
        }
        for (let i = 0; i < periods.length && avail > 0.005; i++) {
            if (periods[i].startIso <= pmt.dateIso || remByIdx[i] <= 0.005) continue;
            const a = round2(Math.min(avail, remByIdx[i]));
            remByIdx[i] = round2(remByIdx[i] - a);
            avail = round2(avail - a);
        }
    }

    const out: { due: Date; dueIso: string; amount: number; statementKey: string }[] = [];
    for (let i = 0; i < periods.length; i++) {
        if (remByIdx[i] > 0.005) {
            out.push({
                due: periods[i].paymentDue,
                dueIso: periods[i].paymentDueIso,
                amount: remByIdx[i],
                statementKey: `${String(card.id)}:${periods[i].startIso}:${periods[i].endIso}`,
            });
        }
    }
    return out;
};

/**
 * Server-side synthetic loan/lending installment parity for `lowBalanceAlerts` (Follow-up 3):
 * computes unpaid & partial remaining installments honoring overrides and posted partial payments.
 */
const serverLoanInstallments = (
    loan: Json,
    allTxs: Json[],
    loanOverrides: Json,
    today: Date,
    reservedTransfers: Set<string>,
    debtReceiptIds: Set<string>,
): { due: Date; dueIso: string; amount: number; paymentNumber: number }[] => {
    const principalAmount = num(loan.principalAmount);
    const duration = num(loan.duration);
    const interestRate = num(loan.interestRate);
    const startBase = dateOf(loan.loanStartDate);
    if (!principalAmount || !duration || interestRate === null || !startBase) return [];

    const monthlyRate = interestRate / 100 / 12;
    const stdPmt = monthlyRate > 0
        ? (principalAmount * (monthlyRate * Math.pow(1 + monthlyRate, duration))) / (Math.pow(1 + monthlyRate, duration) - 1)
        : (principalAmount / duration);
    const monthlyPayment = num(loan.monthlyPayment);
    const paymentDayOfMonth = num(loan.paymentDayOfMonth);
    const overrides: Record<number, Json> = loanOverrides && typeof loanOverrides === 'object' ? loanOverrides : {};

    const pmtTxs = allTxs.filter(tx =>
        tx.accountId === loan.id &&
        !tx.isBalanceAdjustment && !tx.isSplitParent && !tx.isCombinedParent && !tx.isPending && !tx.isReversed &&
        typeof tx.date === 'string' &&
        ((loan.type === 'Loan' && tx.type === 'income') || (loan.type === 'Lending' && tx.type === 'expense'))
    );
    const prefix = `loan-pmt-${String(loan.id)}-`;
    const byNum = new Map<number, Json[]>();
    const byMonth = new Map<string, Json[]>();
    for (const tx of pmtTxs) {
        let n = num(tx.loanInstallmentNumber);
        if (n === null && typeof tx.recurringSourceId === 'string' && tx.recurringSourceId.startsWith(prefix)) {
            const parsed = parseInt(tx.recurringSourceId.slice(prefix.length), 10);
            if (Number.isInteger(parsed) && parsed > 0) n = parsed;
        }
        if (n !== null && Number.isInteger(n) && n > 0) {
            byNum.set(n, [...(byNum.get(n) ?? []), tx]);
        } else {
            const ym = String(tx.date).slice(0, 7);
            byMonth.set(ym, [...(byMonth.get(ym) ?? []), tx]);
        }
    }

    const deferredCount = Object.values(overrides).filter(o => o?.status === 'Deferred').length;
    const maxOv = Object.keys(overrides).reduce((mx, k) => Math.max(mx, parseInt(k, 10) || 0), 0);
    const maxDur = Math.max(duration + deferredCount, maxOv);
    const consumedMonths = new Set<string>();
    let outstanding = principalAmount;
    const out: { due: Date; dueIso: string; amount: number; paymentNumber: number }[] = [];

    for (let i = 1; i <= maxDur; i++) {
        let schedDate = clampedDay(startBase.getFullYear(), startBase.getMonth() + i, startBase.getDate());
        const ym = isoOf(schedDate).slice(0, 7);
        const expTxs = byNum.get(i) ?? [];
        const legTxs = !consumedMonths.has(ym) ? (byMonth.get(ym) ?? []) : [];
        if (legTxs.length > 0) consumedMonths.add(ym);
        const seen = new Set<string>();
        const periodTxs: Json[] = [];
        for (const t of [...expTxs, ...legTxs]) {
            const tid = String(t.id || '');
            if (!tid || !seen.has(tid)) { if (tid) seen.add(tid); periodTxs.push(t); }
        }
        const hasReal = periodTxs.length > 0;
        if (paymentDayOfMonth && !hasReal && schedDate >= today) {
            schedDate = clampedDay(schedDate.getFullYear(), schedDate.getMonth(), paymentDayOfMonth);
        }
        const ov = overrides[i];
        if (ov?.status !== 'Deferred' && outstanding <= 0.005 && !hasReal && !ov?.totalPayment && !ov?.principal) break;

        const calcInt = outstanding * monthlyRate;
        let schedInt = calcInt;
        let schedPrin = 0;
        let schedTot = 0;
        if (ov?.status === 'Deferred') {
            if (ov.deferralType === 'interest_only') { schedInt = calcInt; schedPrin = 0; schedTot = schedInt; }
            else { schedInt = 0; schedPrin = 0; schedTot = 0; }
        } else {
            const basePmt = num(ov?.totalPayment) ?? monthlyPayment ?? stdPmt;
            if (num(ov?.principal) !== null && num(ov?.interest) !== null) {
                schedPrin = num(ov.principal)!; schedInt = num(ov.interest)!; schedTot = schedPrin + schedInt;
            } else if (i === maxDur || outstanding < basePmt - schedInt) {
                schedPrin = outstanding; schedTot = schedPrin + schedInt;
            } else {
                schedTot = basePmt; schedPrin = schedTot - schedInt;
            }
            const extra = num(ov?.extraPrincipal) ?? 0;
            if (extra > 0) {
                const cap = Math.min(extra, Math.max(0, outstanding - schedPrin));
                schedPrin += cap; schedTot = schedPrin + schedInt;
            }
        }

        let actTot = 0, actPrin = 0, actInt = 0;
        let remIntBudget = schedInt;
        for (const p of periodTxs) {
            if (typeof p.id === 'string') debtReceiptIds.add(p.id);
            if (p.transferId) reservedTransfers.add(String(p.transferId));
            const pp = num(p.principalAmount), pi = num(p.interestAmount);
            if (pp !== null || pi !== null) {
                const pv = Math.max(0, pp ?? 0), iv = Math.max(0, pi ?? 0);
                actPrin += pv; actInt += iv; actTot += pv + iv;
                remIntBudget = Math.max(0, remIntBudget - iv);
            } else {
                const raw = Math.abs(num(p.amount) ?? 0);
                const iv = Math.min(raw, remIntBudget);
                const pv = Math.max(0, raw - iv);
                actPrin += pv; actInt += iv; actTot += raw;
                remIntBudget = Math.max(0, remIntBudget - iv);
            }
        }

        if (hasReal && actTot >= schedTot - 0.01) {
            outstanding -= actPrin;
        } else if (hasReal && actTot > 0.005) {
            const remTot = round2(Math.max(0, schedTot - actTot));
            const remInt = Math.max(0, Math.min(remTot, schedInt - actInt));
            const remPrin = Math.max(0, remTot - remInt);
            outstanding -= (actPrin + remPrin);
            if (remTot > 0.005) out.push({ due: schedDate, dueIso: isoOf(schedDate), amount: remTot, paymentNumber: i });
        } else {
            outstanding -= schedPrin;
            if (schedTot > 0.005) out.push({ due: schedDate, dueIso: isoOf(schedDate), amount: round2(schedTot), paymentNumber: i });
        }
    }
    return out;
};

/** Checking accounts that the next few days of scheduled payments would take below the floor. */
const lowBalanceAlerts = (data: Json, now: Date, rules: AlertRules): AlertCandidate[] => {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayIso = isoOf(today);
    const horizon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + rules.lowBalanceDays);
    const horizonIso = isoOf(horizon);
    const searchFrom = new Date(today.getTime() - 60 * DAY_MS);
    const accounts = list(data.accounts);
    const accountsById = new Map(accounts.map(a => [String(a.id || ''), a]));
    const series = list(data.recurringTransactions).filter(s => !s.pausedAt && !s.isSkipped && !s.isSynthetic);
    const overrideMap = new Map<string, Json>();
    const overrideAccountsBySeries = new Map<string, Set<string>>();
    list(data.recurringTransactionOverrides).forEach(ov => {
        if (ov.recurringTransactionId && typeof ov.originalDate === 'string') {
            const sourceId = String(ov.recurringTransactionId);
            overrideMap.set(`${sourceId}:${ov.originalDate.slice(0, 10)}`, ov);
            if (typeof ov.accountId === 'string') {
                const accountIds = overrideAccountsBySeries.get(sourceId) ?? new Set<string>();
                accountIds.add(ov.accountId);
                overrideAccountsBySeries.set(sourceId, accountIds);
            }
        }
    });
    const loanPaymentOverrides: Json = data.loanPaymentOverrides && typeof data.loanPaymentOverrides === 'object' ? data.loanPaymentOverrides : {};

    // Merge saved open bills with derived open warrant tax instalments, stripping stale warrant-linked rows.
    const warrants = list(data.warrants);
    const fallbackTaxAccountId = String(
        accounts.find(a => a.isPrimary && a.status !== 'closed')?.id
        || accounts.find(a => a.type === 'Checking' && a.status !== 'closed')?.id
        || accounts.find(a => a.status !== 'closed')?.id
        || accounts[0]?.id
        || ''
    );
    const mainCurrency = String(data.preferences?.currency || 'EUR').trim().split(/[\s(]/)[0] || 'EUR';
    const storedBills = list(data.billsAndPayments);
    const matches = warrantBillMatches(storedBills, warrants, mainCurrency, fallbackTaxAccountId);
    const savedBills = storedBills.filter(b => !matches.get(b)?.term &&
        (b.status === 'unpaid' || !b.status || b.status === 'partial' || (b.status === 'paid' && billPaymentLinkIds(b).length > 0)));
    const derivedWarrantBills: Json[] = warrants.flatMap(w =>
        list(w.taxPayments)
            .filter(tp => (tp.status === 'pending' || tp.status === 'partial' || tp.status === undefined || (tp.status === 'paid' && billPaymentLinkIds(tp).length > 0)) && (num(tp.amount) ?? 0) > 0 && typeof tp.dueDate === 'string')
            .flatMap(tp => {
                const full = Math.abs(num(tp.amount) ?? 0);
                const hasLink = billPaymentLinkIds(tp).length > 0;
                const paid = !hasLink && tp.status === 'partial' ? Math.abs(num(tp.paidAmount) ?? 0) : 0;
                const amount = Math.max(0, full - paid);
                if (amount <= 0.005) return [];
                const accountId = String(tp.accountId || w.taxAccountId || fallbackTaxAccountId);
                const currency = String(tp.currency || accounts.find(a => a.id === accountId)?.currency || mainCurrency);
                return [{
                    id: `warrant-tax-${String(w.id)}-${String(tp.id)}`,
                    accountId,
                    type: 'payment',
                    dueDate: tp.dueDate,
                    amount: -amount,
                    currency,
                    status: tp.status === 'partial' ? 'partial' : tp.status === 'paid' ? 'paid' : 'unpaid',
                    linkedTransactionId: tp.linkedTransactionId,
                    linkedTransactionIds: tp.linkedTransactionIds,
                    description: `${String(w.name || w.isin || 'Warrant')} tax instalment`,
                }];
            })
    );
    const bills = [...savedBills, ...derivedWarrantBills];
    const billClaims = new Set([...storedBills, ...derivedWarrantBills].flatMap(billPaymentLinkIds));
    const invoices = list(data.invoices).filter(invoice => typeof invoice.id === 'string');
    const invoiceById = new Map(invoices.map(invoice => [String(invoice.id), invoice]));
    const invoiceClaims = new Map<string, Set<string>>();
    for (const invoice of invoiceById.values()) {
        const ids = list(invoice.paymentTerms).flatMap(billPaymentLinkIds);
        if (typeof invoice.linkedTransactionId === 'string') ids.push(invoice.linkedTransactionId);
        for (const id of ids) {
            const owners = invoiceClaims.get(id) ?? new Set<string>();
            owners.add(String(invoice.id));
            invoiceClaims.set(id, owners);
        }
    }

    // Identify split parents & booked non-pending transactions for canonical balance adjustment and reconciliation.
    const allTxs = list(data.transactions);
    const splitParents = new Set(allTxs.filter(t => t.isSplitParent && t.id).map(t => String(t.id)));
    const isRestated = (tx: Json) => Boolean(tx.isPending) || Boolean(tx.isCombinedParent) || (Boolean(tx.parentTransactionId) && splitParents.has(String(tx.parentTransactionId)));
    const activeTxs = allTxs.filter(tx => !tx.isPending && !tx.isReversed && !tx.isBalanceAdjustment && !tx.isMarketAdjustment && !tx.isSplitParent && !tx.isCombinedParent && typeof tx.date === 'string');
    const txById = new Map(activeTxs.map(t => [String(t.id || ''), t]));
    const txByTransferId = new Map<string, Json[]>();
    for (const tx of activeTxs) {
        if (!tx.transferId) continue;
        const tid = String(tx.transferId);
        txByTransferId.set(tid, [...(txByTransferId.get(tid) ?? []), tx]);
    }

    const debtReceiptIds = new Set<string>();
    const debtByAccount = new Map<string, { moves: { due: Date; delta: number }[]; reservedTransfers: Set<string> }>();
    for (const owner of accounts) {
        const isCard = owner.type === 'Credit Card';
        if (!isCard && owner.type !== 'Loan' && owner.type !== 'Lending') continue;
        const fundingId = isCard ? owner.settlementAccountId : owner.linkedAccountId;
        const funding = typeof fundingId === 'string' ? accountsById.get(fundingId) : undefined;
        const fundingCurrency = String(funding?.currency || 'EUR');
        const projectsCash = funding?.type === 'Checking' && funding.status !== 'closed'
            && String(owner.currency || fundingCurrency) === fundingCurrency;
        if (!projectsCash && !invoiceById.size) continue;
        const debt = (projectsCash && debtByAccount.get(String(fundingId)))
            || { moves: [], reservedTransfers: new Set<string>() };
        const dues = isCard
            ? serverCreditCardDues(owner, allTxs, accountsById, txByTransferId, today, debt.reservedTransfers, debtReceiptIds)
            : serverLoanInstallments(owner, allTxs, loanPaymentOverrides[String(owner.id)], today, debt.reservedTransfers, debtReceiptIds);
        if (!projectsCash) continue;
        for (const due of dues) debt.moves.push({ due: due.due, delta: owner.type === 'Lending' ? due.amount : -due.amount });
        debtByAccount.set(String(fundingId), debt);
    }

    const invoiceMoves: { accountId?: string; date: string; amount: number }[] = [];
    if (invoiceById.size) {
        const ledgerRows = allTxs.flatMap<Json & { id: string; accountId: string; date: string; currency: string; amount: number }>(tx => {
            const amount = num(tx.amount);
            if (amount === null || typeof tx.id !== 'string' || typeof tx.accountId !== 'string'
                || typeof tx.date !== 'string' || typeof tx.currency !== 'string') return [];
            return [{ ...tx, id: tx.id, accountId: tx.accountId, date: tx.date, currency: tx.currency, amount }];
        });
        const reversed = collectReversedTransactionIds(ledgerRows);
        const paymentsByInvoice = new Map<string, typeof ledgerRows>();
        for (const tx of ledgerRows) {
            const owners = invoiceClaims.get(tx.id);
            const owner = tx.linkedInvoiceId ?? (owners?.size === 1 ? owners.values().next().value : undefined);
            if (typeof owner !== 'string' || billClaims.has(tx.id) || tx.recurringSourceId || tx.transferId
                || debtReceiptIds.has(tx.id) || reversed.has(tx.id) || isRestated(tx) || tx.currency !== invoiceById.get(owner)?.currency) continue;
            const payments = paymentsByInvoice.get(owner) ?? [];
            payments.push(tx);
            paymentsByInvoice.set(owner, payments);
        }
        for (const [id, invoice] of invoiceById) {
            if (typeof invoice.currency !== 'string' || typeof invoice.total !== 'number') continue;
            const eligible = new Set(accounts.filter(a => a.status !== 'closed' && a.currency === invoice.currency
                && (a.type === 'Checking' || a.type === 'Savings')).map(a => String(a.id)));
            const payments = paymentsByInvoice.get(id) ?? [];
            const rows = invoiceScheduleRows({ ...invoice, id, type: invoice.type, status: invoice.status,
                total: invoice.total, currency: invoice.currency }, payments, eligible,
                sourceId => overrideMap.get(`${sourceId}:${invoiceDateKey}`),
                { round2, safeAdd: (a, b) => a + b, safeSubtract: (a, b) => a - b });
            for (const row of rows) {
                if (!row.datedCash || row.amount <= 0.005 || row.override?.suppressed || row.override?.isSkipped || row.override?.manualResolution) continue;
                invoiceMoves.push({ accountId: row.accountId, date: row.date, amount: row.amount });
            }
        }
    }

    return accounts.flatMap(account => {
        const storedBalance = num(account.balance);
        if (account.type !== 'Checking' || account.status === 'closed' || storedBalance === null) return [];
        const currency = String(account.currency || 'EUR');
        const moves: { day: Date; delta: number }[] = [];

        // Back out confirmed future-dated ledger entries from stored balance, and project those inside (today, horizon].
        let balance = storedBalance;
        allTxs.forEach(tx => {
            if (tx.accountId !== account.id || isRestated(tx) || typeof tx.date !== 'string') return;
            const dIso = tx.date.slice(0, 10);
            if (dIso <= todayIso) return;
            const amt = num(tx.amount);
            if (amt === null) return;
            balance -= amt;
            if (dIso <= horizonIso) {
                const d = dateOf(dIso);
                if (d) {
                    moves.push({ day: d, delta: amt });
                }
            }
        });

        const windowStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
        const addDue = (due: Date, delta: number) => {
            if (due >= windowStart && due <= horizon) moves.push({ day: due < today ? today : due, delta });
        };
        const debt = debtByAccount.get(String(account.id));
        for (const move of debt?.moves ?? []) addDue(move.due, move.delta);

        const candidateTxs = activeTxs.filter(tx => {
            if (tx.accountId !== account.id || debt?.reservedTransfers.has(String(tx.transferId))) return false;
            const id = String(tx.id);
            return billClaims.has(id) || Boolean(tx.recurringSourceId) || !(tx.linkedInvoiceId || invoiceClaims.has(id));
        });
        const remainingTxBudget = new Map<string, number>();
        for (const tx of candidateTxs) remainingTxBudget.set(String(tx.id), Math.abs(num(tx.amount) ?? 0));

        const consumeMatch = (
            occ: { sourceId?: string; origIso?: string; due: Date; amount: number; sign: 1 | -1; label: string; isTransfer?: boolean; toAccountId?: string; linkedTxIds?: string[] },
        ): number => {
            let remaining = occ.amount;
            // 1. Explicit bill payment links, in their saved order.
            if (occ.linkedTxIds?.length) {
                for (const id of occ.linkedTxIds) {
                    const lt = txById.get(id);
                    const avail = remainingTxBudget.get(id) ?? 0;
                    const ltAmt = num(lt?.amount) ?? 0;
                    const sameDir = occ.sign > 0 ? ltAmt > 0 : ltAmt < 0;
                    if (!lt || lt.accountId !== account.id || String(lt.currency || currency) !== currency || !sameDir || avail <= 0.005) continue;
                    const take = round2(Math.min(avail, remaining));
                    remainingTxBudget.set(id, round2(avail - take));
                    remaining = round2(Math.max(0, remaining - take));
                    if (remaining <= 0.005) break;
                }
                return remaining;
            }
            // 2. Explicit recurringSourceId + occurrence date / window
            if (occ.sourceId) {
                const explicit = candidateTxs.find(tx => {
                    if (String(tx.recurringSourceId || '') !== occ.sourceId) return false;
                    if ((remainingTxBudget.get(String(tx.id)) ?? 0) <= 0.005) return false;
                    if (tx.recurringOccurrenceDate && occ.origIso) return String(tx.recurringOccurrenceDate).slice(0, 10) === occ.origIso;
                    const td = dateOf(tx.date);
                    return !!td && Math.abs(daysApart(occ.due, td)) <= 4;
                });
                if (explicit) {
                    const avail = remainingTxBudget.get(String(explicit.id)) ?? 0;
                    const take = round2(Math.min(avail, remaining));
                    remainingTxBudget.set(String(explicit.id), round2(avail - take));
                    return round2(Math.max(0, remaining - take));
                }
            }
            // 3. Transfer match (matching account pair & window)
            if (occ.isTransfer && occ.toAccountId) {
                for (const tx of candidateTxs) {
                    if (remaining <= 0.005) break;
                    if (!tx.transferId || String(tx.transferId).startsWith('spare-')) continue;
                    const avail = remainingTxBudget.get(String(tx.id)) ?? 0;
                    if (avail <= 0.005) continue;
                    const amt = num(tx.amount) ?? 0;
                    if ((occ.sign > 0 && amt <= 0) || (occ.sign < 0 && amt >= 0)) continue;
                    const grp = txByTransferId.get(String(tx.transferId)) ?? [];
                    const other = grp.find(o => o.id !== tx.id && o.accountId === occ.toAccountId);
                    if (!other) continue;
                    const td = dateOf(tx.date);
                    if (!td || Math.abs(daysApart(occ.due, td)) > 4) continue;
                    const take = round2(Math.min(avail, remaining));
                    remainingTxBudget.set(String(tx.id), round2(avail - take));
                    remaining = round2(Math.max(0, remaining - take));
                }
                return remaining;
            }
            // 4. Heuristic unlinked match (same account, sign, currency, label similarity, ±10% amount, ±4 days)
            if (occ.label) {
                const tol = Math.max(2, remaining * 0.1);
                const match = candidateTxs.find(tx => {
                    if (tx.transferId || tx.recurringSourceId) return false;
                    if ((remainingTxBudget.get(String(tx.id)) ?? 0) <= 0.005) return false;
                    if (String(tx.currency || currency) !== currency) return false;
                    const amt = num(tx.amount) ?? 0;
                    if ((occ.sign > 0 && amt <= 0) || (occ.sign < 0 && amt >= 0)) return false;
                    if (Math.abs(Math.abs(amt) - remaining) > tol) return false;
                    const txLbl = normLabel(tx.merchant || tx.description);
                    if (!txLbl || (txLbl !== occ.label && !txLbl.includes(occ.label) && !occ.label.includes(txLbl))) return false;
                    const td = dateOf(tx.date);
                    return !!td && Math.abs(daysApart(occ.due, td)) <= 4;
                });
                if (match) {
                    remainingTxBudget.set(String(match.id), 0);
                    return 0;
                }
            }
            return remaining;
        };

        // 1. Recurring transactions (with overrides & reconciliation)
        series.forEach(s => {
            const allocs: { accountId?: unknown; amount?: unknown }[] = Array.isArray(s.spendingAllowance?.accountAllocations) ? s.spendingAllowance.accountAllocations : [];
            const allocForAccount = allocs.find(a => String(a.accountId) === String(account.id));
            if (s.accountId !== account.id && !(s.type === 'transfer' && s.toAccountId === account.id)
                && !allocForAccount && !overrideAccountsBySeries.get(String(s.id))?.has(String(account.id))) return;
            const amount = num(s.amount);
            if (amount === null || String(s.currency || currency) !== currency) return;
            const closedDates: string[] = Array.isArray(s.nonBusinessDates) ? s.nonBusinessDates.filter((date: unknown) => typeof date === 'string') : [];
            const padding = closureScanPadding(closedDates);
            const addDays = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
            occurrencesBetween(s, addDays(searchFrom, -padding), addDays(horizon, padding)).forEach(origDay => {
                const origIso = isoOf(origDay);
                const ov = s.id ? overrideMap.get(`${String(s.id)}:${origIso}`) : undefined;
                if (ov?.isSkipped || ov?.suppressed || ov?.manualResolution || ov?.closedPeriod) return;
                const fromId = ov?.accountId || (allocForAccount ? account.id : s.accountId);
                const sign: 1 | -1 | 0 = s.type === 'income' && fromId === account.id ? 1
                    : (s.type === 'expense' || s.type === 'transfer') && fromId === account.id ? -1
                    : s.type === 'transfer' && s.toAccountId === account.id ? 1 : 0;
                if (sign === 0) return;
                const effectiveDay = ov?.date ? dateOf(ov.date) : padding
                    ? dateOf(moveOffClosedDays(origIso, String(s.weekendAdjustment), closedDates)) : origDay;
                if (!effectiveDay || effectiveDay < windowStart || effectiveDay > horizon) return;
                const ovAmt = ov ? num(ov.amount) : null;
                const allocAmt = !ov?.accountId && allocForAccount ? num(allocForAccount.amount) : null;
                const mag = ovAmt !== null
                    ? (allocForAccount && !ov?.accountId && Math.abs(amount) > 0 && allocAmt !== null
                        ? round2(Math.abs(ovAmt) * (Math.abs(allocAmt) / Math.abs(amount)))
                        : Math.abs(ovAmt))
                    : (allocAmt !== null ? Math.abs(allocAmt) : Math.abs(amount));
                const rem = consumeMatch({
                    sourceId: s.id ? String(s.id) : undefined,
                    origIso,
                    due: effectiveDay,
                    amount: mag,
                    sign,
                    label: normLabel(s.merchant || s.description),
                    isTransfer: s.type === 'transfer',
                    toAccountId: s.type === 'transfer' ? String(fromId === account.id ? s.toAccountId : fromId) : undefined,
                });
                if (rem > 0.005) addDue(effectiveDay, sign * rem);
            });
        });

        // 2. Open bills & warrant tax instalments (with explicit-link validation & partial reconciliation)
        bills.forEach(b => {
            if (String(b.currency || currency) !== currency) return;
            const override = overrideMap.get(`${String(b.id)}:${String(b.dueDate ?? '').slice(0, 10)}`);
            if (override?.isSkipped || override?.suppressed || override?.manualResolution) return;
            const fromId = override?.accountId || b.accountId;
            if (fromId !== account.id && !(b.type === 'transfer' && b.toAccountId === account.id)) return;
            const due = dateOf(override?.date || b.dueDate);
            const rawMag = Math.abs(num(b.amount) ?? 0);
            const linkedTxIds = billPaymentLinkIds(b);
            const remainingSource = !linkedTxIds.length && b.status === 'partial' && num(b.paidAmount)
                ? Math.max(0, rawMag - Math.abs(num(b.paidAmount) ?? 0))
                : rawMag;
            const overrideAmount = num(override?.amount);
            const mag = overrideAmount === null ? remainingSource : Math.abs(overrideAmount);
            if (!due || due < windowStart || due > horizon || remainingSource <= 0.005 || mag <= 0.005) return;
            const sign: 1 | -1 = b.type === 'deposit' || (b.type === 'transfer' && b.toAccountId === account.id) ? 1 : -1;
            const rem = consumeMatch({
                due,
                amount: mag,
                sign,
                label: normLabel(b.merchant || b.description),
                isTransfer: b.type === 'transfer',
                toAccountId: b.type === 'transfer' ? String(fromId === account.id ? b.toAccountId : fromId) : undefined,
                linkedTxIds,
            });
            if (rem > 0.005) addDue(due, sign * rem);
        });

        for (const invoice of invoiceMoves) {
            if (invoice.accountId !== account.id) continue;
            const date = dateOf(invoice.date);
            if (date) addDue(date, invoice.amount);
        }

        moves.sort((a, b) => a.day.getTime() - b.day.getTime());
        let running = balance;
        for (const move of moves) {
            running = round2(running + move.delta);
            if (running < rules.lowBalanceFloor) {
                return [{
                    key: `low:${account.id}:${isoOf(move.day)}`,
                    kind: 'lowBalance' as const,
                    title: 'Low balance ahead',
                    message: `${account.name} is projected to reach ${money(running, currency)} on ${isoOf(move.day)}, below ${money(rules.lowBalanceFloor, currency)}.`,
                    priority: 'high' as const,
                }];
            }
        }
        return [];
    });
};

const shortDay = (d: Date) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(d);

/**
 * A short recap of the Monday-to-Sunday week that just ended, offered Monday to Wednesday and once per week.
 * Spending and income are converted to the main currency with the rates saved in preferences. Amounts that cannot
 * be converted are left out.
 */
export const weeklyRecapAlerts = (data: Json, rules: AlertRules, now: Date): AlertCandidate[] => {
    const weekday = now.getDay(); // 0 Sunday
    if (weekday < 1 || weekday > 3) return [];
    const preferences: Json = data.preferences && typeof data.preferences === 'object' ? data.preferences : {};
    const main = String(preferences.currency || 'EUR').toUpperCase();
    const rates: Json = { ...(preferences.conversionRates ?? {}), ...(preferences.manualRates ?? {}) };
    const toMain = (amount: number, currency: unknown) => {
        const from = String(currency || main).toUpperCase();
        if (from === main) return amount;
        const a = rateIn(rates, from), b = rateIn(rates, main);
        return a && b ? (amount * a) / b : 0;
    };

    const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((weekday + 6) % 7));
    const start = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const prevStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7);
    const [from, to, prevFrom] = [isoOf(start), isoOf(end), isoOf(prevStart)];

    const real = list(data.transactions).filter(tx => !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent && !tx.isBalanceAdjustment && !tx.isMarketAdjustment && typeof tx.date === 'string');
    const inRange = (tx: Json, a: string, b: string) => { const day = String(tx.date).slice(0, 10); return day >= a && day <= b; };
    const sum = (type: string, a: string, b: string) => real.filter(tx => tx.type === type && inRange(tx, a, b)).reduce((t, tx) => t + Math.abs(toMain(num(tx.amount) ?? 0, tx.currency)), 0);

    const week = real.filter(tx => inRange(tx, from, to));
    if (week.length === 0) return [];
    const spent = sum('expense', from, to), earned = sum('income', from, to), before = sum('expense', prevFrom, isoOf(new Date(start.getTime() - DAY_MS)));

    const byCategory = new Map<string, number>();
    week.filter(tx => tx.type === 'expense').forEach(tx => byCategory.set(String(tx.category || 'Uncategorized'), (byCategory.get(String(tx.category || 'Uncategorized')) ?? 0) + Math.abs(toMain(num(tx.amount) ?? 0, tx.currency))));
    const top = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

    const lines = [`Spent ${money(spent, main)}${before > 0 ? ` (${spent >= before ? '+' : '-'}${Math.round(Math.abs(spent - before) / before * 100)}% on the week before)` : ''}, earned ${money(earned, main)}.`];
    if (top.length) lines.push(`Most went to ${top.map(([name, total]) => `${name} ${money(total, main)}`).join(', ')}.`);

    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const horizon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    const bills = list(data.recurringTransactions).filter(s => s.type === 'expense' && !s.pausedAt && !s.isSkipped && !s.isSynthetic)
        .flatMap(s => occurrencesBetween(s, new Date(today.getTime() - DAY_MS), horizon).map(() => Math.abs(toMain(num(s.amount) ?? 0, s.currency))));
    if (bills.length) lines.push(`${bills.length} bill${bills.length === 1 ? '' : 's'} due in the next 7 days, ${money(bills.reduce((a, b) => a + b, 0), main)}.`);
    const high = budgetAlerts(data, now, rules).length;
    if (high) lines.push(`${high} budget${high === 1 ? ' is' : 's are'} running high this month.`);

    return [{ key: `weekly:${from}`, kind: 'weekly', title: `Your week, ${shortDay(start)} to ${shortDay(end)}`, message: lines.join(' '), priority: 'default' }];
};

export const evaluateAlerts = (data: Json, rules: AlertRules, now: Date): AlertCandidate[] => [
    ...(rules.consent ? consentAlerts(data, now) : []),
    ...(rules.budget ? budgetAlerts(data, now, rules) : []),
    ...(rules.duplicate ? duplicateAlerts(data, now) : []),
    ...(rules.lowBalance ? lowBalanceAlerts(data, now, rules) : []),
    ...(rules.priceHike ? priceHikeAlerts(data, now) : []),
    ...(rules.weekly ? weeklyRecapAlerts(data, rules, now) : []),
];
