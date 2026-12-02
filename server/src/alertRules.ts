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

/** Real spending: not a transfer, a split or combined parent, or a balance adjustment. */
const isSpend = (tx: Json) =>
    tx.type === 'expense' && !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent && !tx.isBalanceAdjustment && !tx.isMarketAdjustment;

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
        if (series.type !== 'expense' || series.pausedAt || series.isSkipped || series.isSynthetic) return [];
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

/** Checking accounts that the next few days of scheduled payments would take below the floor. */
const lowBalanceAlerts = (data: Json, now: Date, rules: AlertRules): AlertCandidate[] => {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayIso = isoOf(today);
    const horizon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + rules.lowBalanceDays);
    const horizonIso = isoOf(horizon);
    const searchFrom = new Date(today.getTime() - 60 * DAY_MS);
    const accounts = list(data.accounts);
    const series = list(data.recurringTransactions).filter(s => !s.pausedAt && !s.isSkipped && !s.isSynthetic);
    const overrideMap = new Map<string, Json>();
    list(data.recurringTransactionOverrides).forEach(ov => {
        if (ov.recurringTransactionId && typeof ov.originalDate === 'string') {
            overrideMap.set(`${String(ov.recurringTransactionId)}:${ov.originalDate.slice(0, 10)}`, ov);
        }
    });

    // Merge saved open bills with derived open warrant tax instalments, stripping stale warrant-linked rows.
    const warrants = list(data.warrants);
    const warrantIds = new Set(warrants.map(w => String(w.id || '')).filter(Boolean));
    const fallbackTaxAccountId = String(
        accounts.find(a => a.isPrimary && a.status !== 'closed')?.id
        || accounts.find(a => a.type === 'Checking' && a.status !== 'closed')?.id
        || accounts.find(a => a.status !== 'closed')?.id
        || accounts[0]?.id
        || ''
    );
    const savedBills = list(data.billsAndPayments).filter(b => {
        if (b.status !== 'unpaid' && b.status !== 'partial') return false;
        const bid = String(b.id || '');
        if (b.warrantId && warrantIds.has(String(b.warrantId))) return false;
        for (const wid of warrantIds) {
            if (bid.startsWith(`bill-tax-${wid}-`) || bid.startsWith(`warrant-tax-${wid}-`)) return false;
        }
        return true;
    });
    const mainCurrency = String(data.preferences?.currency || 'EUR').trim().split(/[\s(]/)[0] || 'EUR';
    const derivedWarrantBills: Json[] = warrants.flatMap(w =>
        list(w.taxPayments)
            .filter(tp => (tp.status === 'pending' || tp.status === 'partial' || tp.status === undefined) && (num(tp.amount) ?? 0) > 0 && typeof tp.dueDate === 'string')
            .flatMap(tp => {
                const full = Math.abs(num(tp.amount) ?? 0);
                const paid = tp.status === 'partial' ? Math.abs(num(tp.paidAmount) ?? 0) : 0;
                const remaining = Math.max(0, full - paid);
                if (remaining <= 0.005) return [];
                return [{
                    id: `warrant-tax-${String(w.id)}-${String(tp.id)}`,
                    accountId: String(tp.accountId || w.taxAccountId || fallbackTaxAccountId),
                    type: 'payment',
                    dueDate: tp.dueDate,
                    amount: -remaining,
                    currency: mainCurrency,
                    status: tp.status === 'partial' ? 'partial' : 'unpaid',
                }];
            })
    );
    const bills = [...savedBills, ...derivedWarrantBills];

    // Identify split parents for canonical as-of-date balance adjustment and future ledger projection.
    const allTxs = list(data.transactions);
    const splitParents = new Set(allTxs.filter(t => t.isSplitParent && t.id).map(t => String(t.id)));
    const isRestated = (tx: Json) => Boolean(tx.isCombinedParent) || (Boolean(tx.parentTransactionId) && splitParents.has(String(tx.parentTransactionId)));

    return accounts.flatMap(account => {
        const storedBalance = num(account.balance);
        if (account.type !== 'Checking' || account.status === 'closed' || storedBalance === null) return [];
        const currency = String(account.currency || 'EUR');
        const moves: { day: Date; delta: number }[] = [];

        // Back out future-dated ledger entries from stored balance, and project those inside (today, horizon].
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
                if (d) moves.push({ day: d, delta: amt });
            }
        });

        series.forEach(s => {
            const amount = num(s.amount);
            if (amount === null || String(s.currency || currency) !== currency) return;
            const sign = s.type === 'income' && s.accountId === account.id ? 1
                : s.type === 'expense' && s.accountId === account.id ? -1
                : s.type === 'transfer' && s.accountId === account.id ? -1
                : s.type === 'transfer' && s.toAccountId === account.id ? 1 : 0;
            if (sign === 0) return;
            occurrencesBetween(s, searchFrom, horizon).forEach(origDay => {
                const ov = s.id ? overrideMap.get(`${String(s.id)}:${isoOf(origDay)}`) : undefined;
                if (ov?.isSkipped) return;
                const effectiveDay = ov?.date ? dateOf(ov.date) : origDay;
                if (!effectiveDay || effectiveDay <= today || effectiveDay > horizon) return;
                const ovAmt = ov ? num(ov.amount) : null;
                const mag = ovAmt !== null ? Math.abs(ovAmt) : amount;
                moves.push({ day: effectiveDay, delta: sign * mag });
            });
        });
        bills.forEach(b => {
            if (String(b.currency || currency) !== currency) return;
            if (b.accountId !== account.id && !(b.type === 'transfer' && b.toAccountId === account.id)) return;
            const due = dateOf(b.dueDate);
            const rawMag = Math.abs(num(b.amount) ?? 0);
            const mag = b.status === 'partial' && !String(b.id || '').startsWith('warrant-tax-') && num(b.paidAmount)
                ? Math.max(0, rawMag - Math.abs(num(b.paidAmount) ?? 0))
                : rawMag;
            if (!due || due <= today || due > horizon || mag <= 0.005) return;
            const delta = b.type === 'deposit' || (b.type === 'transfer' && b.toAccountId === account.id) ? mag : -mag;
            moves.push({ day: due, delta });
        });
        moves.sort((a, b) => a.day.getTime() - b.day.getTime());
        let running = balance;
        for (const move of moves) {
            running += move.delta;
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
