import businessDays from './server/src/businessDays';
import { asOfAccountBalance, collectReversedTransactionIds, isCorrection } from './utils/balanceEngine';


import { currencyDigits, currencySymbol } from './utils/currencies';
import { calculateStatementPeriodsForDate, reconcileCreditCardStatements } from './utils/creditCardModel';
import { Currency, Account, Transaction, Duration, Category, FinancialGoal, RecurringTransaction, BillPayment, ScheduledPayment, RecurringTransactionOverride, LoanPaymentOverrides, WeekendAdjustment, RecurrenceFrequency } from './types';
import { ASSET_TYPES, DEBT_TYPES, LIQUID_ACCOUNT_TYPES } from './constants';
import { v4 as uuidv4 } from 'uuid';
import Big from 'big.js';
import { warnIgnored } from './utils/logging';
import { countsIn, ownedFraction } from './utils/accountScope';

// Setup to avoid scientific notation for typical business figures
Big.NE = -10;
Big.PE = 20;

export function safeAdd(a: number, b: number): number {
    try {
        return Number(new Big(a || 0).plus(new Big(b || 0)).toFixed(8));
    } catch (e) {
        return (a || 0) + (b || 0);
    }
}

export function safeSubtract(a: number, b: number): number {
    try {
        return Number(new Big(a || 0).minus(new Big(b || 0)).toFixed(8));
    } catch (e) {
        return (a || 0) - (b || 0);
    }
}

export function safeMultiply(a: number, b: number): number {
    try {
        return Number(new Big(a || 0).times(new Big(b || 0)).toFixed(8));
    } catch (e) {
        return (a || 0) * (b || 0);
    }
}

export function safeDivide(a: number, b: number): number {
    if (!b) return 0;
    try {
        return Number(new Big(a || 0).div(new Big(b)).toFixed(8));
    } catch (e) {
        return (a || 0) / b;
    }
}

export function safeRound(a: number, decimals: number = 2): number {
    try {
        return Number(new Big(a || 0).round(decimals, 1).toFixed(decimals)); // Round half-up
    } catch (e) {
        return Math.round((a || 0) * Math.pow(10, decimals)) / Math.pow(10, decimals);
    }
}

export function round2(a: number): number {
    return safeRound(a, 2);
}

export function toCents(amount: number): number {
    try {
        return Math.round(Number(new Big(amount || 0).times(100).toFixed(4)));
    } catch (e) {
        return Math.round((amount || 0) * 100);
    }
}

export function fromCents(cents: number): number {
    try {
        return Number(new Big(cents || 0).div(100).toFixed(2));
    } catch (e) {
        return (cents || 0) / 100;
    }
}

export function escapeHtml(str: string): string {
    if (typeof str !== 'string') return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function sanitizeInput(str: string): string {
    if (typeof str !== 'string') return '';
    return escapeHtml(str.trim());
}

export function sanitizeString(str: string): string {
    if (typeof str !== 'string') return '';
    return escapeHtml(str);
}

/** The three-letter code of a currency, for Intl. The app writes some as "EUR (€)", which Intl rejects. */
export const currencyCode = (currency: string): string => currency.match(/^[A-Za-z]{3}/)?.[0].toUpperCase() ?? 'EUR';

let currentNumberLocale = 'en-US';

export const setNumberLocale = (locale?: string): void => {
    if (!locale || locale === 'auto') {
        currentNumberLocale = 'en-US';
        return;
    }
    currentNumberLocale = locale;
};

export const getNumberLocale = (): string => currentNumberLocale;

export function formatCurrency(amount: number, currency: Currency, options?: { showPlusSign?: boolean, compact?: boolean }): string {
    // Handle both "EUR" and "EUR (€)" formats
    const cleanCurrency = normalizeCurrency(currency);
    const digits = currencyDigits(cleanCurrency);

    if (cleanCurrency === 'BTC') {
        return `${amount.toLocaleString(currentNumberLocale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: digits,
        })} BTC`;
    }

    const formatter = new Intl.NumberFormat(currentNumberLocale, {
        minimumFractionDigits: options?.compact ? 0 : digits,
        maximumFractionDigits: options?.compact ? Math.min(digits, 1) : digits,
        notation: options?.compact ? 'compact' : 'standard',
        compactDisplay: 'short'
    });

    let sign = '';
    if (amount < 0) {
        sign = '-';
    } else if (options?.showPlusSign && amount > 0) {
        sign = '+';
    }

    const symbol = currencySymbol(cleanCurrency);
    return `${sign}${symbol}${/[A-Za-z]$/.test(symbol) ? ' ' : ''}${formatter.format(Math.abs(amount))}`;
}

export const normalizeCurrency = (currency?: string | null): Currency => {
    if (!currency) return 'EUR';
    const clean = currency.trim().split(/[\s(]/)[0].toUpperCase();
    return (clean as Currency) || 'EUR';
};

export const currencySign = (currency?: string | null): string => currencySymbol(normalizeCurrency(currency));

/** Value in EUR of one unit. EUR stays the pivot of the table, whatever your main currency is. */
export const CONVERSION_RATES: { [key: string]: number } = {
    'USD': 0.93, 'GBP': 1.18, 'BTC': 65000, 'EUR': 1, 'RON': 0.20
};

let dynamicRates: Record<string, number> = { ...CONVERSION_RATES };

export const updateConversionRates = (rates: Record<string, number>) => {
    dynamicRates = { ...dynamicRates, ...rates };
};

let mainCurrency: Currency = 'EUR';

/** The currency totals appear in. App keeps this in step with preferences. */
export const setMainCurrency = (currency?: string | null) => { mainCurrency = normalizeCurrency(currency); };
export const getMainCurrency = (): Currency => mainCurrency;

const isUsableRate = (rate: unknown): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0;

const rateFor = (activeRates: Record<string, number>, currency: string): number | null => {
    const clean = normalizeCurrency(currency);
    const rate = [activeRates[clean], activeRates[currency], dynamicRates[clean]].find(isUsableRate);
    return rate ?? null;
};

/**
 * The one FX table every figure should use: the built-in defaults, overridden by the
 * rates saved in preferences (fetched live, or set by hand). Pass the result as `rates`.
 */
export const resolveRates = (preferenceRates?: Record<string, number>): Record<string, number> => ({
    ...(CONVERSION_RATES as Record<string, number>),
    ...(preferenceRates || {}),
});

/**
 * An amount in another currency. With no rate for either side it's 0, so the amount stays out of totals rather than
 * counting 1:1 (D-109). The banner from `missingRates` tells you.
 */
export const convertCurrency = (amount: number, from: Currency, to: Currency, rates?: Record<string, number>): number => {
    const activeRates = rates || dynamicRates;
    const cleanFrom = normalizeCurrency(from);
    const cleanTo = normalizeCurrency(to);
    if (cleanFrom === cleanTo) return amount;

    const rateFrom = rateFor(activeRates, cleanFrom);
    const rateTo = rateFor(activeRates, cleanTo);
    if (rateFrom === null || rateTo === null) return 0;
    return safeDivide(safeMultiply(amount, rateFrom), rateTo);
}

export const convertToMain = (amount: number, currency: Currency, rates?: Record<string, number>): number =>
    convertCurrency(amount, currency, mainCurrency, rates);

/** Only for what's defined in EUR, such as challenge thresholds. Everything shown uses convertToMain. */
export const convertToEur = (balance: number, currency: Currency, rates?: Record<string, number>): number =>
    convertCurrency(balance, currency, 'EUR', rates);

/** Rate gaps on either side of the conversions needed for a total. */
export const missingRates = (currencies: (string | null | undefined)[], rates?: Record<string, number>, destination: Currency = mainCurrency): string[] => {
    const activeRates = rates || dynamicRates;
    const inUse = new Set(currencies.filter(Boolean).map(currency => normalizeCurrency(currency)));
    const target = normalizeCurrency(destination);
    inUse.delete(target);
    const missing = [...inUse].filter(code => rateFor(activeRates, code) === null);
    if (inUse.size && rateFor(activeRates, target) === null) missing.push(target);
    return missing.sort();
};

export const getPreferredTimeZone = (fallback?: string): string => {
    // Always prefer the device's local timezone to avoid date shift confusion
    // Fallback logic is kept minimal as resolvedOptions().timeZone is widely supported
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch (e) {
        return fallback || 'local';
    }
};

export const toLocalISOString = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

export const toLocalDateTimeString = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
};

export const toLocalISOYearMonth = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
};

/**
 * Parses a YYYY-MM-DD string into a Date object set to Local Midnight.
 * This ensures that the date component remains stable regardless of the user's timezone
 * when displayed using local formatting functions.
 */
/**
 * Strict counterpart of parseLocalDate: returns null for anything that is not a calendar-valid date
 * ("2026-13-45", "2026-02-30", "abc", non-strings) instead of rolling over or falling back to today.
 * Use it where bad input must be reported (imports, restores, validation).
 */
export const parseLocalDateStrict = (value: unknown): Date | null => {
    if (typeof value !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value.trim());
    if (!m) {
        const d = new Date(value);
        return value.trim() && !isNaN(d.getTime()) && /\d{4}/.test(value) ? d : null;
    }
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return null;
    return new Date(y, mo - 1, d);
};

/** Never throws; empty input means "today" and unparseable input falls back to today. Use parseLocalDateStrict to detect bad input. */
export const parseLocalDate = (dateString: string): Date => {
    if (!dateString) return new Date();

    try {
        // Parse YYYY-MM-DD string directly into a Local Date object (midnight)
        // This ensures that "Today" matches the device's concept of Today, avoiding
        // shift issues (Yesterday/Tomorrow) caused by timezone offsets when using new Date(string).
        const parts = dateString.split('-').map(Number);
        if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
            return new Date(parts[0], parts[1] - 1, parts[2]);
        }

        const d = new Date(dateString);
        if (isNaN(d.getTime())) {
            console.warn(`Invalid date string: ${dateString}`);
            return new Date(); // Fallback to now to prevent crashes
        }
        return d;
    } catch (e) {
        console.error('Error parsing date:', e);
        return new Date();
    }
};

export interface FormatDateOptions {
    format?: string; // 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'DD.MM.YYYY'
    style?: 'numeric' | 'short' | 'medium' | 'long';
    timeZone?: string;
    includeYear?: boolean;
}

/**
 * Centralized date formatter that respects user preference formats ('DD/MM/YYYY', 'MM/DD/YYYY', etc.)
 */
export const formatDate = (
    dateInput: string | Date | null | undefined,
    optionsOrFormat?: string | FormatDateOptions,
    fallbackFormat?: string
): string => {
    if (!dateInput) return '';

    const date = typeof dateInput === 'string' ? parseLocalDate(dateInput) : dateInput;
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';

    const opts: FormatDateOptions = typeof optionsOrFormat === 'string'
        ? { format: optionsOrFormat }
        : (optionsOrFormat || {});

    const desiredFormat = (opts.format || fallbackFormat || 'DD/MM/YYYY').toUpperCase();
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = String(date.getFullYear());
    const shortWeekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    if (desiredFormat === 'EEE, D MMM YYYY') {
        return `${shortWeekdays[date.getDay()]}, ${date.getDate()} ${shortMonths[date.getMonth()]} ${year}`;
    }

    if (opts.style === 'short') {
        const shortMonth = shortMonths[date.getMonth()];
        if (desiredFormat.startsWith('MM')) {
            return `${shortMonth} ${date.getDate()}, ${year}`;
        }
        return `${date.getDate()} ${shortMonth} ${year}`;
    }

    if (opts.style === 'medium' || opts.style === 'long') {
        const monthNames = [
            'January', 'February', 'March', 'April', 'May', 'June',
            'July', 'August', 'September', 'October', 'November', 'December'
        ];
        const fullMonth = monthNames[date.getMonth()];
        if (desiredFormat.startsWith('MM')) {
            return `${fullMonth} ${date.getDate()}, ${year}`;
        }
        return `${date.getDate()} ${fullMonth} ${year}`;
    }

    switch (desiredFormat) {
        case 'MM/DD/YYYY':
            return `${month}/${day}/${year}`;
        case 'YYYY-MM-DD':
            return `${year}-${month}-${day}`;
        case 'DD.MM.YYYY':
            return `${day}.${month}.${year}`;
        case 'DD/MM/YYYY':
        default:
            return `${day}/${month}/${year}`;
    }
};

export const adjustDateForWeekend = (dateStr: string, strategy: WeekendAdjustment, closedDates?: readonly string[]): string => {
    if (Array.isArray(closedDates) && closedDates.length) return businessDays.moveOffClosedDays(dateStr, strategy, closedDates);
    if (strategy === 'on') return dateStr;
    const date = parseLocalDate(dateStr);
    const day = date.getDay(); // 0=Sun, 6=Sat

    if (day === 0) { // Sunday
        if (strategy === 'before') date.setDate(date.getDate() - 2); // Fri
        if (strategy === 'after') date.setDate(date.getDate() + 1); // Mon
    } else if (day === 6) { // Saturday
        if (strategy === 'before') date.setDate(date.getDate() - 1); // Fri
        if (strategy === 'after') date.setDate(date.getDate() + 2); // Mon
    }
    return toLocalISOString(date);
};

export const formatDateKey = (date: Date, timeZone?: string): string => {
    if (!date || isNaN(date.getTime())) return '';
    return toLocalISOString(date);
};

export interface BalanceOptions {
    rates?: Record<string, number>;
    referenceDate?: Date;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const DAY_MS = 24 * 60 * 60 * 1000;

const hasAmortizationSchedule = (acc: Account) =>
    !!(acc.principalAmount && acc.duration && acc.loanStartDate && acc.interestRate !== undefined);

export interface LoanBalanceBreakdown {
    /** Principal not yet repaid as of the reference date. */
    outstandingPrincipal: number;
    /** Interest owed as of the reference date: unpaid past periods plus the current period pro rata. */
    accruedInterest: number;
    /** Scheduled interest that has not accrued yet. Not part of the balance. */
    futureInterest: number;
}

/**
 * What is owed on an amortised loan (or lent on a Lending account) on `referenceDate`.
 * Only payments dated on or before that day count. Returns null without a schedule.
 */
export function computeLoanBalanceBreakdown(
    account: Account,
    accountTransactions: Transaction[],
    overrides: Record<number, Partial<ScheduledPayment>> = {},
    referenceDate: Date = new Date()
): LoanBalanceBreakdown | null {
    if (!hasAmortizationSchedule(account)) return null;
    const asOf = startOfDay(referenceDate);
    const asOfStr = toLocalISOString(asOf);
    const pastTxs = accountTransactions.filter(tx => tx.accountId === account.id && tx.date <= asOfStr);
    const schedule = generateAmortizationSchedule(account, pastTxs, overrides);

    let outstandingPrincipal = 0;
    let accruedInterest = 0;
    let unpaidInterest = 0;
    let currentPeriodCounted = false;
    let previousDate = parseLocalDate(account.loanStartDate!);

    for (const row of schedule) {
        const rowDate = parseLocalDate(row.date);
        if (row.status !== 'Paid') {
            outstandingPrincipal = safeAdd(outstandingPrincipal, row.remainingPrincipal ?? row.principal);
            unpaidInterest = safeAdd(unpaidInterest, row.remainingInterest ?? row.interest);
            if (row.date <= asOfStr) {
                accruedInterest = safeAdd(accruedInterest, row.remainingInterest ?? row.interest);
            } else if (!currentPeriodCounted) {
                currentPeriodCounted = true;
                const periodDays = Math.max(1, Math.round((rowDate.getTime() - previousDate.getTime()) / DAY_MS));
                const elapsedDays = Math.min(periodDays, Math.max(0, Math.round((asOf.getTime() - previousDate.getTime()) / DAY_MS)));
                accruedInterest = safeAdd(accruedInterest, safeDivide(safeMultiply(row.remainingInterest ?? row.interest, elapsedDays), periodDays));
            }
        }
        previousDate = rowDate;
    }

    accruedInterest = safeRound(accruedInterest, 2);
    return {
        outstandingPrincipal: safeRound(outstandingPrincipal, 2),
        accruedInterest,
        futureInterest: safeRound(Math.max(0, safeSubtract(unpaidInterest, accruedInterest)), 2),
    };
}

/**
 * The balance of one account on `referenceDate` (default today), signed, in the account's currency.
 * - Amortised Loan/Lending: outstanding principal + accrued interest (Loan negative).
 * - Loan/Lending with only a total amount: total minus payments made so far.
 * - Leased vehicle: its residual value when set, else 0 (Q5).
 * - Everything else: `account.balance` minus transactions dated after the reference date.
 * Every balance figure on Accounts, Dashboard and the account pages should come from here.
 */
export function resolveAccountBalance(
    account: Account,
    accountTransactions: Transaction[] = [],
    loanPaymentOverrides: LoanPaymentOverrides = {},
    options: BalanceOptions = {}
): number {
    const asOf = startOfDay(options.referenceDate ?? new Date());
    const asOfStr = toLocalISOString(asOf);
    const own = accountTransactions.filter(tx => tx.accountId === account.id);

    // Q5: a leased car is not yours. It counts at its residual value when one is set, else not at all.
    if (account.type === 'Vehicle' && account.ownership === 'Leased') {
        return safeRound(account.residualValue ?? 0, 2);
    }
    // A90: a company car is used, not owned.
    if (account.type === 'Vehicle' && account.ownership === 'Company') return 0;

    if (account.type === 'Loan' || account.type === 'Lending') {
        const breakdown = computeLoanBalanceBreakdown(account, own, loanPaymentOverrides[account.id] || {}, asOf);
        if (breakdown) {
            const owed = safeAdd(breakdown.outstandingPrincipal, breakdown.accruedInterest);
            return account.type === 'Loan' ? -owed : owed;
        }
        if (account.totalAmount) {
            const isLending = account.type === 'Lending';
            const totalPaid = own
                .filter(tx => tx.date <= asOfStr && !tx.isBalanceAdjustment && tx.type === (isLending ? 'expense' : 'income'))
                .reduce((s, tx) => {
                    const split = safeAdd(tx.principalAmount || 0, tx.interestAmount || 0);
                    const paid = split > 0 ? split : Math.abs(convertCurrency(tx.amount, tx.currency || account.currency, account.currency, options.rates));
                    return safeAdd(s, paid);
                }, 0);
            const outstanding = Math.max(0, safeSubtract(account.totalAmount, totalPaid));
            return isLending ? outstanding : -outstanding;
        }
    }

    return asOfAccountBalance(account, own, asOfStr, options.rates);
}

/**
 * The debt a liability balance represents, in the same currency as `value`. A card in credit
 * gives negative debt. A loan without schedule or total is owed whatever sign it was entered with.
 */
export function debtFromBalance(account: Account, value: number): number {
    if (account.type === 'Loan' && !hasAmortizationSchedule(account) && !account.totalAmount) return Math.abs(value);
    return -value;
}

/**
 * How a signed native balance counts toward the balance sheet, in your main currency.
 * Assets count signed (an overdrawn account lowers assets); debts count as `-balance`
 * (a card in credit lowers debt). So assets − debt always equals the sum of balances.
 */
export function classifyAccountBalanceMain(
    account: Account,
    nativeBalance: number,
    rates?: Record<string, number>
): { asset: number; debt: number } {
    const mainAmount = convertToMain(nativeBalance, account.currency, rates);
    if (DEBT_TYPES.includes(account.type)) return { asset: 0, debt: debtFromBalance(account, mainAmount) };
    if (ASSET_TYPES.includes(account.type)) return { asset: mainAmount, debt: 0 };
    return { asset: 0, debt: 0 };
}

/** @deprecated Use classifyAccountBalanceMain. Returns balance in mainCurrency, not EUR. */
export const classifyAccountBalanceEur = classifyAccountBalanceMain;

export function calculateAccountTotals(
    accounts: Account[],
    transactions: Transaction[] = [],
    loanPaymentOverrides: LoanPaymentOverrides = {},
    options: BalanceOptions = {}
) {
    const analyticsAccounts = accounts.filter(acc => countsIn(acc, 'netWorth'));
    const txsByAccount = new Map<string, Transaction[]>();
    for (const tx of transactions) {
        const list = txsByAccount.get(tx.accountId);
        if (list) list.push(tx);
        else txsByAccount.set(tx.accountId, [tx]);
    }

    let totalAssets = 0;
    let totalDebt = 0;
    let creditCardDebt = 0;

    analyticsAccounts.forEach(acc => {
        // AT-402: only your share of a shared account counts in net worth.
        const native = resolveAccountBalance(acc, txsByAccount.get(acc.id) || [], loanPaymentOverrides, options) * ownedFraction(acc);
        const { asset, debt } = classifyAccountBalanceMain(acc, native, options.rates);
        totalAssets = safeAdd(totalAssets, asset);
        totalDebt = safeAdd(totalDebt, debt);
        if (acc.type === 'Credit Card') creditCardDebt = safeAdd(creditCardDebt, debt);
    });

    const netWorth = safeSubtract(totalAssets, totalDebt);

    return {
        totalAssets: safeRound(totalAssets, 2),
        totalDebt: safeRound(totalDebt, 2),
        netWorth: safeRound(netWorth, 2),
        creditCardDebt: safeRound(creditCardDebt, 2)
    };
}

export function getDateRange(duration: Duration, allTransactions: Transaction[] = []): { start: Date, end: Date } {
    const now = new Date();
    // Construct range using Local Time to match device timezone
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

    switch (duration) {
        case 'TODAY':
            break;
        case 'WTD':
            const dayOfWeek = start.getDay(); // Sunday - 0, Monday - 1, ...
            const diff = start.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1); // adjust when week starts on Monday
            start.setDate(diff);
            break;
        case 'MTD':
            start.setDate(1);
            break;
        case '30D':
            start.setDate(start.getDate() - 29);
            break;
        case '60D':
            start.setDate(start.getDate() - 59);
            break;
        case '90D':
            start.setDate(start.getDate() - 89);
            break;
        case '6M':
            start.setMonth(start.getMonth() - 6);
            break;
        case 'YTD':
            start.setMonth(0, 1);
            break;
        case '1Y':
            start.setFullYear(start.getFullYear() - 1);
            break;
        case 'ALL':
            if (allTransactions.length > 0) {
                const firstDateString = allTransactions.reduce((earliest, tx) => {
                    return tx.date < earliest ? tx.date : earliest;
                }, allTransactions[0].date);
                const parsedFirst = parseLocalDate(firstDateString);
                if (!isNaN(parsedFirst.getTime())) {
                    start.setTime(parsedFirst.getTime());
                }
            }
            break;
    }
    return { start, end };
}

export function fuzzySearch(needle: string, haystack: string): boolean {
    if (!needle) return true;
    if (!haystack) return false;

    const h = haystack.toLowerCase();
    const n = needle.toLowerCase();

    let needleIndex = 0;
    for (let i = 0; i < h.length; i++) {
        if (h[i] === n[needleIndex]) {
            needleIndex++;
        }
        if (needleIndex === n.length) {
            return true;
        }
    }
    return false;
}

export const flattenCategories = (categories: Category[], parentId?: string): Omit<Category, 'subCategories'>[] => {
    let flatList: Omit<Category, 'subCategories'>[] = [];
    for (const cat of categories) {
        const { subCategories, ...rest } = cat;
        flatList.push({ ...rest, parentId });
        if (subCategories && subCategories.length > 0) {
            flatList = [...flatList, ...flattenCategories(subCategories, cat.id)];
        }
    }
    return flatList;
};

export const arrayToCSV = (data: any[]): string => {
    if (data.length === 0) return '';
    // Every row's columns, not just the first row's, so no field is dropped.
    const headers = [...new Set(data.flatMap(row => Object.keys(row)))];
    const csvRows = [];
    csvRows.push(headers.join(','));

    for (const row of data) {
        const values = headers.map(header => {
            const val = row[header];
            const value = typeof val === 'object' && val !== null ? JSON.stringify(val) : (val ?? '');
            const escaped = ('' + value).replace(/"/g, '""');
            return `"${escaped}"`;
        });
        csvRows.push(values.join(','));
    }
    return csvRows.join('\n');
};

export const downloadCSV = (csvString: string, filename: string) => {
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', filename);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
};

export function calculateStatementPeriods(statementStartDay: number, paymentDueDay: number, referenceDate: Date = new Date()) {
    const periods = calculateStatementPeriodsForDate(statementStartDay, paymentDueDay, referenceDate);
    return {
        previous: { start: periods.previous.start, end: periods.previous.end, paymentDue: periods.previous.paymentDue },
        current: { start: periods.current.start, end: periods.current.end, paymentDue: periods.current.paymentDue },
        future: { start: periods.future.start, end: periods.future.end, paymentDue: periods.future.paymentDue },
    };
}

export function getCreditCardStatementDetails(
    creditCardAccount: Account,
    statementStart: Date,
    statementEnd: Date,
    allTransactions: Transaction[],
    referenceDate?: Date
): { statementBalance: number; amountPaid: number } {
    if (creditCardAccount.type !== 'Credit Card') {
        return { statementBalance: 0, amountPaid: 0 };
    }

    // When the requested range matches a canonical statement cycle for this card, use the
    // chronological FIFO statement reconciliation engine so post-closing settlements, partial
    // payments, overpayments, and reversals are allocated accurately (FIX-004).
    if (typeof creditCardAccount.statementStartDate === 'number' && typeof creditCardAccount.paymentDate === 'number') {
        const startIso = toLocalISOString(statementStart);
        const endIso = toLocalISOString(statementEnd);
        const refDate = referenceDate ?? statementEnd;
        const reconciled = reconcileCreditCardStatements(creditCardAccount, allTransactions, refDate, convertCurrency);
        const matched = reconciled?.statements.find(s => s.startIso === startIso && s.endIso === endIso);
        if (matched) {
            return {
                statementBalance: matched.statementBalance,
                amountPaid: safeRound(safeAdd(matched.amountPaid, matched.creditApplied), 2),
            };
        }
    }

    const transactionsInPeriod = allTransactions.filter(tx => {
        if (tx.accountId !== creditCardAccount.id) return false;
        if (tx.isSplitParent || tx.isCombinedParent || isCorrection(tx)) return false;
        const txDate = parseLocalDate(tx.date);
        return txDate >= statementStart && txDate <= statementEnd;
    });

    let statementBalance = 0;
    let amountPaid = 0;

    for (const tx of transactionsInPeriod) {
        if (tx.transferId) {
            const counterpart = allTransactions.find(
                t => t.transferId === tx.transferId && t.id !== tx.id
            );

            if (counterpart && counterpart.accountId !== creditCardAccount.id) {
                if (tx.type === 'income') {
                    amountPaid = safeAdd(amountPaid, tx.amount);
                }
                continue;
            }
        }

        statementBalance = safeAdd(statementBalance, tx.amount);
    }

    return { 
        statementBalance: safeRound(statementBalance, 2), 
        amountPaid: safeRound(amountPaid, 2) 
    };
}


export function generateSyntheticLoanPayments(
    accounts: Account[],
    transactions: Transaction[],
    loanPaymentOverrides: LoanPaymentOverrides = {},
    referenceDate: Date = new Date(),
    settlementThrough = toLocalISOString(referenceDate)
): RecurringTransaction[] {
    const syntheticPayments: RecurringTransaction[] = [];

    const loanAccounts = accounts.filter(
        (acc) =>
            (acc.type === 'Loan' || acc.type === 'Lending') &&
            acc.monthlyPayment &&
            acc.monthlyPayment > 0 &&
            acc.linkedAccountId
    );

    for (const account of loanAccounts) {
        const schedule = generateAmortizationSchedule(account, transactions, loanPaymentOverrides[account.id] || {}, referenceDate, settlementThrough);
        const isLending = account.type === 'Lending';

        schedule.forEach(payment => {
            if (payment.status === 'Paid') return;
            const dueAmount = payment.status === 'Partial'
                ? (payment.remainingAmount ?? 0)
                : payment.totalPayment;
            if (dueAmount <= 0.005) return;

            const duePrincipal = payment.status === 'Partial'
                ? (payment.remainingPrincipal ?? 0)
                : payment.principal;
            const dueInterest = payment.status === 'Partial'
                ? (payment.remainingInterest ?? 0)
                : payment.interest;

            syntheticPayments.push({
                id: `loan-pmt-${account.id}-${payment.paymentNumber}`,
                accountId: isLending ? account.id : account.linkedAccountId!,
                toAccountId: isLending ? account.linkedAccountId! : account.id,
                description: `${isLending ? 'Lending Repayment' : 'Loan Payment'} #${payment.paymentNumber}: ${account.name}${payment.status === 'Partial' ? ' (Remaining)' : ''}`,
                amount: safeRound(dueAmount, 2),
                principalAmount: safeRound(duePrincipal, 2),
                interestAmount: safeRound(dueInterest, 2),
                loanInstallmentNumber: payment.paymentNumber,
                type: 'transfer',
                currency: account.currency,
                frequency: 'monthly',
                startDate: payment.date,
                nextDueDate: payment.date,
                endDate: payment.date,
                dueDateOfMonth: parseLocalDate(payment.date).getDate(),
                weekendAdjustment: 'after',
                isSynthetic: true,
            });
        });
    }
    return syntheticPayments;
}

/**
 * Collects all transaction IDs and transfer IDs already allocated into loan/lending amortization
 * schedules so general occurrence reconciliation shares allocation ownership and never double-matches
 * partial loan payments against remaining synthetic loan obligations (REVIEW-002).
 */
export function collectAllocatedLoanTransactions(
    accounts: Account[],
    transactions: Transaction[],
    loanPaymentOverrides: LoanPaymentOverrides = {},
    referenceDate: Date = new Date(),
    settlementThrough = toLocalISOString(referenceDate)
): { allocatedTxIds: Set<string>; allocatedTransferIds: Set<string> } {
    const allocatedTxIds = new Set<string>();
    const allocatedTransferIds = new Set<string>();
    const txById = new Map(transactions.map(tx => [tx.id, tx]));
    const txByTransferId = new Map<string, Transaction[]>();
    for (const tx of transactions) {
        if (!tx.transferId) continue;
        const list = txByTransferId.get(tx.transferId);
        if (list) list.push(tx);
        else txByTransferId.set(tx.transferId, [tx]);
    }

    for (const account of accounts) {
        if ((account.type !== 'Loan' && account.type !== 'Lending') || !account.principalAmount || !account.duration || !account.loanStartDate || account.interestRate === undefined) {
            continue;
        }
        const schedule = generateAmortizationSchedule(account, transactions, loanPaymentOverrides[account.id] || {}, referenceDate, settlementThrough);
        for (const row of schedule) {
            const ids = row.transactionIds ?? (row.transactionId ? [row.transactionId] : []);
            for (const id of ids) {
                allocatedTxIds.add(id);
                const tx = txById.get(id);
                if (tx?.transferId) {
                    allocatedTransferIds.add(tx.transferId);
                    const group = txByTransferId.get(tx.transferId);
                    if (group) group.forEach(leg => allocatedTxIds.add(leg.id));
                }
            }
        }
    }
    return { allocatedTxIds, allocatedTransferIds };
}

export function generateSyntheticCreditCardPayments(
    accounts: Account[],
    allTransactions: Transaction[],
    referenceDate: Date = new Date(),
    settlementThrough = toLocalISOString(referenceDate)
): RecurringTransaction[] {
    const syntheticPayments: RecurringTransaction[] = [];
    const configuredCreditCards = accounts.filter(
        (acc) =>
            acc.type === 'Credit Card' &&
            typeof acc.statementStartDate === 'number' &&
            typeof acc.paymentDate === 'number' &&
            acc.settlementAccountId
    );

    const todayLocal = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

    for (const account of configuredCreditCards) {
        const reconciled = reconcileCreditCardStatements(account, allTransactions, todayLocal, convertCurrency, accounts, settlementThrough);
        if (!reconciled) continue;

        const seenIds = new Set<string>();

        // 0. Carry-forward opening debt predating the lookback window, if still unpaid after FIFO.
        if (reconciled.openingDebt > 0.005 && reconciled.statements.length > 0) {
            const earliestDue = reconciled.statements[0].paymentDueIso;
            const id = `cc-pmt-${account.id}-opening-${earliestDue}`;
            seenIds.add(id);
            syntheticPayments.push({
                id,
                accountId: account.settlementAccountId!,
                toAccountId: account.id,
                description: `Payment for ${account.name} (Prior Statement Arrears)`,
                amount: reconciled.openingDebt,
                type: 'transfer',
                currency: account.currency,
                frequency: 'monthly',
                startDate: earliestDue,
                endDate: earliestDue,
                nextDueDate: earliestDue,
                weekendAdjustment: 'after',
                isSynthetic: true,
                statementId: `${account.id}:opening`,
            });
        }

        // 1. Emit EVERY statement with an unpaid balance up through `future` — including older
        // historical unpaid statements (REVIEW-005), previous, current, and next statements.
        for (const stmt of reconciled.statements) {
            if (stmt.paymentDueIso > reconciled.future.paymentDueIso) continue;
            if (stmt.remainingDue <= 0.005) continue;
            const dueDateStr = stmt.paymentDueIso;
            const id = `cc-pmt-${account.id}-${dueDateStr}`;
            if (seenIds.has(id)) continue;
            seenIds.add(id);

            let label: string;
            if (stmt.statementId === reconciled.current.statementId) {
                label = 'Current Statement';
            } else if (stmt.statementId === reconciled.future.statementId) {
                label = 'Next Statement';
            } else if (stmt.statementId === reconciled.previous.statementId) {
                label = `Statement ending ${stmt.end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
            } else {
                label = `Past Statement ending ${stmt.end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
            }

            syntheticPayments.push({
                id,
                accountId: account.settlementAccountId!,
                toAccountId: account.id,
                description: `Payment for ${account.name} (${label})`,
                amount: stmt.remainingDue,
                type: 'transfer',
                currency: account.currency,
                frequency: 'monthly',
                startDate: dueDateStr,
                endDate: dueDateStr,
                nextDueDate: dueDateStr,
                weekendAdjustment: 'after',
                isSynthetic: true,
                statementId: stmt.statementId,
            });
        }
    }
    return syntheticPayments;
}

/**
 * The yearly fee of each open credit card as a forecast item: an expense on the card itself on the fee date's
 * anniversary (`annualFeeDate`, else the opening date). Cards with no fee or no date produce nothing.
 */
export function generateSyntheticCardFees(accounts: Account[], today: Date = new Date()): RecurringTransaction[] {
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const items: RecurringTransaction[] = [];
    accounts.forEach(card => {
        const anchor = card.annualFeeDate || card.openingDate;
        if (card.type !== 'Credit Card' || card.status === 'closed' || !card.annualFee || card.annualFee <= 0 || !anchor) return;
        const base = parseLocalDate(anchor);
        if (isNaN(base.getTime())) return;
        // The next anniversary on or after today (Feb 29 falls back to Feb 28 in other years).
        const onYear = (year: number) => new Date(year, base.getMonth(), Math.min(base.getDate(), new Date(year, base.getMonth() + 1, 0).getDate()));
        let next = onYear(todayStart.getFullYear());
        if (next < todayStart) next = onYear(todayStart.getFullYear() + 1);
        const nextDue = toLocalISOString(next);
        items.push({
            id: `cc-fee-${card.id}`,
            accountId: card.id,
            description: `Annual fee: ${card.name}`,
            amount: card.annualFee,
            type: 'expense',
            category: 'Fees',
            currency: card.currency,
            frequency: 'yearly',
            startDate: nextDue,
            nextDueDate: nextDue,
            dueDateOfMonth: next.getDate(),
            weekendAdjustment: 'on',
            isSynthetic: true,
        });
    });
    return items;
}

export function generateSyntheticPropertyTransactions(accounts: Account[], referenceDate: Date = new Date()): RecurringTransaction[] {
    const syntheticItems: RecurringTransaction[] = [];
    // D-AT-09: only properties not yet converted to ordinary recurring items (utils/propertySeries.ts).
    const properties = accounts.filter(acc => acc.type === 'Property' && !acc.propertySeriesConvertedOn);
    const today = toLocalISOString(referenceDate);

    properties.forEach(property => {
        // 1. Property Taxes (Annual)
        if (property.propertyTaxAmount && property.propertyTaxDate) {
            const taxDate = parseLocalDate(property.propertyTaxDate);
            syntheticItems.push({
                id: `prop-tax-${property.id}`,
                accountId: 'external', // Implicitly external if not linked, or handled during forecasting mapping if account is missing
                description: `Property Tax: ${property.name}`,
                amount: property.propertyTaxAmount,
                type: 'expense',
                category: 'Housing',
                currency: property.currency,
                frequency: 'yearly',
                startDate: property.propertyTaxDate,
                nextDueDate: property.propertyTaxDate,
                dueDateOfMonth: taxDate.getDate(),
                weekendAdjustment: 'before',
                isSynthetic: true,
            });
        }

        // 2. Home Insurance
        if (property.insuranceAmount && property.insuranceFrequency && property.insurancePaymentDate) {
            const insDate = parseLocalDate(property.insurancePaymentDate);
            syntheticItems.push({
                id: `prop-ins-${property.id}`,
                accountId: 'external',
                description: `Home Insurance: ${property.name} (${property.insuranceProvider || 'Provider'})`,
                amount: property.insuranceAmount,
                type: 'expense',
                category: 'Housing',
                currency: property.currency,
                frequency: property.insuranceFrequency,
                startDate: property.insurancePaymentDate,
                nextDueDate: property.insurancePaymentDate,
                dueDateOfMonth: insDate.getDate(),
                weekendAdjustment: 'before',
                isSynthetic: true,
            });
        }

        // 3. HOA Fees
        if (property.hoaFeeAmount && property.hoaFeeFrequency) {
            syntheticItems.push({
                id: `prop-hoa-${property.id}`,
                accountId: 'external',
                description: `HOA/Syndic Fees: ${property.name}`,
                amount: property.hoaFeeAmount,
                type: 'expense',
                category: 'Housing',
                currency: property.currency,
                frequency: property.hoaFeeFrequency,
                startDate: today, // Assume starts now if not specified
                nextDueDate: today,
                dueDateOfMonth: referenceDate.getDate(),
                weekendAdjustment: 'before',
                isSynthetic: true,
            });
        }

        // 4. Rental Income
        if (property.isRental && property.rentalIncomeAmount && property.rentalIncomeFrequency) {
            syntheticItems.push({
                id: `prop-rent-${property.id}`,
                accountId: property.linkedAccountId || property.id, // Deposit into linked account or property itself (tracking value)
                description: `Rental Income: ${property.name}`,
                amount: property.rentalIncomeAmount,
                type: 'income',
                category: 'Income',
                currency: property.currency,
                frequency: property.rentalIncomeFrequency,
                startDate: today,
                nextDueDate: today,
                dueDateOfMonth: 1, // Default to 1st of month
                weekendAdjustment: 'after',
                isSynthetic: true,
            });
        }
    });

    return syntheticItems;
}

/**
 * The next occurrence of a recurring item. Handles every `RecurrenceFrequency` (biweekly
 * included) and clamps month-ends: the 31st becomes the 28th/29th in February, then the 31st again.
 * `dayOfMonth` is the anchor day for monthly/yearly items (defaults to `date`'s day).
 */
export function advanceRecurrenceDate(
    date: Date,
    frequency: RecurrenceFrequency,
    interval: number = 1,
    dayOfMonth?: number
): Date {
    const step = Math.max(1, interval || 1);
    const d = new Date(date);
    const clampToMonth = (year: number, month: number) => {
        const day = dayOfMonth ?? date.getDate();
        const lastDay = new Date(year, month + 1, 0).getDate();
        return new Date(year, month, Math.min(day, lastDay));
    };
    switch (frequency) {
        case 'daily':
            d.setDate(d.getDate() + step);
            return d;
        case 'weekly':
            d.setDate(d.getDate() + 7 * step);
            return d;
        case 'biweekly':
            d.setDate(d.getDate() + 14 * step);
            return d;
        case 'yearly':
            return clampToMonth(d.getFullYear() + step, d.getMonth());
        case 'monthly':
        default:
            // Unknown frequencies advance monthly so callers' loops always terminate.
            return clampToMonth(d.getFullYear(), d.getMonth() + step);
    }
}

/**
 * Occurrences of one recurring item between `from` and `to` (inclusive, by effective date),
 * with weekend adjustment, end date and per-occurrence overrides applied. Skipped
 * occurrences are left out. Amounts are positive, in `rt.currency`.
 */
export function expandRecurringOccurrences(
    rt: RecurringTransaction,
    from: Date,
    to: Date,
    overrides: RecurringTransactionOverride[] = []
): { originalDate: string; date: string; amount: number; description: string }[] {
    const fromStr = toLocalISOString(from);
    const toStr = toLocalISOString(to);
    const endStr = rt.endDate || null;
    const anchorDay = rt.dueDateOfMonth || parseLocalDate(rt.startDate || rt.nextDueDate).getDate();
    const overrideByDate = new Map(
        overrides.filter(o => o.recurringTransactionId === rt.id).map(o => [o.originalDate, o])
    );
    const result: { originalDate: string; date: string; amount: number; description: string }[] = [];

    let next = parseLocalDate(rt.nextDueDate);
    // Look a week back so an occurrence moved forward by a weekend rule is still found.
    const scanStart = new Date(from);
    const closurePadding = businessDays.closureScanPadding(rt.nonBusinessDates);
    scanStart.setDate(scanStart.getDate() - (closurePadding || 7));
    const scanEnd = parseLocalDate(toStr);
    scanEnd.setDate(scanEnd.getDate() + closurePadding);
    const scanEndIso = toLocalISOString(scanEnd);
    let guard = 0;
    while (next < scanStart && guard++ < 10000) {
        next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
    }
    guard = 0;
    while (guard++ < 10000) {
        const rawStr = toLocalISOString(next);
        if (rawStr > scanEndIso || (endStr && rawStr > endStr)) break;
        const override = overrideByDate.get(rawStr);
        const date = override?.date || adjustDateForWeekend(rawStr, rt.weekendAdjustment, rt.nonBusinessDates);
        if (!override?.isSkipped && date >= fromStr && date <= toStr) {
            result.push({
                originalDate: rawStr,
                date,
                amount: Math.abs(override?.amount ?? rt.amount),
                description: override?.description || rt.description,
            });
        }
        next = advanceRecurrenceDate(next, rt.frequency, rt.frequencyInterval, anchorDay);
    }
    return result;
}


/**
 * Adds `months` calendar months to `base`, clamping to the target month's last day so
 * month-end anchors (e.g. Jan 31) land on Feb 28/29 and restore to Mar 31 instead of overflowing.
 */
export function addMonthsClamped(base: Date, months: number, anchorDay?: number): Date {
    const targetDay = anchorDay ?? base.getDate();
    const totalMonths = base.getFullYear() * 12 + base.getMonth() + months;
    const year = Math.floor(totalMonths / 12);
    const month = ((totalMonths % 12) + 12) % 12;
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(targetDay, lastDay));
}

export function generateAmortizationSchedule(
    account: Account,
    transactions: Transaction[],
    overrides: Record<number, Partial<ScheduledPayment>> = {},
    referenceDate: Date = new Date(),
    settlementThrough = toLocalISOString(referenceDate)
): ScheduledPayment[] {
    const { principalAmount, interestRate, duration, loanStartDate, monthlyPayment, paymentDayOfMonth, interestAmount } = account;

    if (!principalAmount || !duration || !loanStartDate || interestRate === undefined) {
        return [];
    }

    const solveMonthlyRateFromTotalInterest = (principal: number, months: number, totalInterest: number) => {
        if (totalInterest <= 0) {
            return 0;
        }

        const totalInterestForRate = (rate: number) => {
            if (rate === 0) {
                return 0;
            }
            const payment = (principal * (rate * Math.pow(1 + rate, months))) / (Math.pow(1 + rate, months) - 1);
            return (payment * months) - principal;
        };

        let low = 0;
        let high = 1;
        while (totalInterestForRate(high) < totalInterest && high < 10) {
            high *= 2;
        }

        for (let i = 0; i < 60; i++) {
            const mid = (low + high) / 2;
            if (totalInterestForRate(mid) >= totalInterest) {
                high = mid;
            } else {
                low = mid;
            }
        }

        return high;
    };

    const targetTotalInterest = interestAmount;
    const monthlyInterestRate = typeof targetTotalInterest === 'number'
        ? solveMonthlyRateFromTotalInterest(principalAmount, duration, targetTotalInterest)
        : (interestRate || 0) / 100 / 12;

    const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

    // Only booked, non-pending, non-reversed transactions on or before referenceDate settle actual installments.
    // Future-dated transactions must NOT settle current actual obligations prematurely (Section 2).
    const accountHistory = transactions.filter(tx => tx.accountId === account.id && tx.date.slice(0, 10) <= settlementThrough);
    const reversed = collectReversedTransactionIds(accountHistory);
    const paymentTransactions = accountHistory.filter(tx =>
        !tx.isBalanceAdjustment && !tx.isMarketAdjustment && !tx.isSplitParent && !tx.isCombinedParent &&
        !tx.isPending && !reversed.has(tx.id) &&
        ((account.type === 'Loan' && tx.type === 'income') || (account.type === 'Lending' && tx.type === 'expense'))
    ).sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime() || a.id.localeCompare(b.id));

    const explicitInstallmentPrefix = `loan-pmt-${account.id}-`;
    const explicitByInstallment = new Map<number, Transaction[]>();
    const legacyByMonth = new Map<string, Transaction[]>();

    paymentTransactions.forEach(p => {
        let explicitNum = p.loanInstallmentNumber;
        if (explicitNum === undefined && p.recurringSourceId?.startsWith(explicitInstallmentPrefix)) {
            const parsed = parseInt(p.recurringSourceId.slice(explicitInstallmentPrefix.length), 10);
            if (Number.isInteger(parsed) && parsed > 0) explicitNum = parsed;
        }
        if (explicitNum !== undefined && Number.isInteger(explicitNum) && explicitNum > 0) {
            const list = explicitByInstallment.get(explicitNum) ?? [];
            list.push(p);
            explicitByInstallment.set(explicitNum, list);
        } else {
            const monthYear = toLocalISOYearMonth(parseLocalDate(p.date));
            const list = legacyByMonth.get(monthYear) ?? [];
            list.push(p);
            legacyByMonth.set(monthYear, list);
        }
    });

    const consumedLegacyMonths = new Set<string>();
    const schedule: ScheduledPayment[] = [];
    const roundToTwo = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
    let roundedPrincipalTotal = 0;
    let roundedInterestTotal = 0;
    let outstandingBalance = principalAmount; // Use full precision
    const startBase = parseLocalDate(loanStartDate);

    // Calculate with full precision, without intermediate rounding
    const standardAmortizedPayment = monthlyInterestRate > 0
        ? (principalAmount * (monthlyInterestRate * Math.pow(1 + monthlyInterestRate, duration))) / (Math.pow(1 + monthlyInterestRate, duration) - 1)
        : (principalAmount / duration);

    // Calculate extended duration if any payments are deferred or overridden past standard duration
    const deferredCount = Object.values(overrides).filter(o => o?.status === 'Deferred').length;
    const maxOverrideIndex = Object.keys(overrides).reduce((max, key) => Math.max(max, parseInt(key, 10) || 0), 0);
    const maxDuration = Math.max(duration + deferredCount, maxOverrideIndex);

    for (let i = 1; i <= maxDuration; i++) {
        let scheduledDate = addMonthsClamped(startBase, i);
        const monthYearKey = toLocalISOYearMonth(scheduledDate);

        // Merge BOTH explicit installment-linked transactions AND legacy month-grouped transactions
        // so neither group is silently dropped when mixed in the same period (REVIEW-002).
        const explicitTxs = explicitByInstallment.get(i) ?? [];
        const legacyTxs = !consumedLegacyMonths.has(monthYearKey) ? (legacyByMonth.get(monthYearKey) ?? []) : [];
        if (legacyTxs.length > 0) consumedLegacyMonths.add(monthYearKey);

        const seenPeriodTxIds = new Set<string>();
        const periodTxs: Transaction[] = [];
        for (const tx of [...explicitTxs, ...legacyTxs]) {
            if (!seenPeriodTxIds.has(tx.id)) {
                seenPeriodTxIds.add(tx.id);
                periodTxs.push(tx);
            }
        }
        const hasRealPayments = periodTxs.length > 0;

        if (paymentDayOfMonth && !hasRealPayments && scheduledDate >= today) {
            const year = scheduledDate.getFullYear();
            const month = scheduledDate.getMonth();
            const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
            scheduledDate = new Date(year, month, Math.min(paymentDayOfMonth, lastDayOfMonth));
        }
        const dateStr = toLocalISOString(scheduledDate);

        const override = overrides[i];
        const hasExplicitBreakdown = override?.principal !== undefined || override?.interest !== undefined;
        const calculatedInterest = outstandingBalance * monthlyInterestRate;

        // Early termination when loan is already paid off and no payment/override remains.
        if (
            override?.status !== 'Deferred' &&
            outstandingBalance <= 0.005 &&
            !hasRealPayments &&
            !override?.totalPayment &&
            !override?.principal
        ) {
            const hasExtraPrincipal = Object.values(overrides).some(o => (o?.extraPrincipal ?? 0) > 0);
            if (i > duration || hasExtraPrincipal) {
                break;
            }
            schedule.push({
                paymentNumber: i,
                date: dateStr,
                totalPayment: 0,
                principal: 0,
                interest: 0,
                outstandingBalance: 0,
                status: scheduledDate < today ? 'Overdue' : 'Upcoming',
                deferralType: override?.deferralType,
                extraPrincipal: override?.extraPrincipal,
            });
            continue;
        }

        // Step 1: Compute the authoritative SCHEDULED installment obligation (including overrides & extraPrincipal).
        let scheduledTotal: number;
        let scheduledPrincipal: number;
        let scheduledInterest: number;
        let isFinalScheduledPayment = false;

        if (override?.status === 'Deferred') {
            if (override.deferralType === 'interest_only') {
                scheduledInterest = calculatedInterest;
                scheduledPrincipal = 0;
                scheduledTotal = scheduledInterest;
            } else {
                scheduledInterest = 0;
                scheduledPrincipal = 0;
                scheduledTotal = 0;
            }
        } else {
            scheduledInterest = calculatedInterest;

            let basePayment = standardAmortizedPayment;
            if (override?.totalPayment) {
                basePayment = override.totalPayment;
            } else if (typeof targetTotalInterest !== 'number' && monthlyPayment) {
                basePayment = monthlyPayment;
            }

            if (hasExplicitBreakdown) {
                if (override?.principal !== undefined && override?.interest !== undefined) {
                    scheduledPrincipal = override.principal;
                    scheduledInterest = override.interest;
                    scheduledTotal = scheduledPrincipal + scheduledInterest;
                } else if (override?.totalPayment !== undefined && override?.principal !== undefined) {
                    scheduledTotal = override.totalPayment;
                    scheduledPrincipal = override.principal;
                    scheduledInterest = scheduledTotal - scheduledPrincipal;
                } else if (override?.totalPayment !== undefined && override?.interest !== undefined) {
                    scheduledTotal = override.totalPayment;
                    scheduledInterest = override.interest;
                    scheduledPrincipal = scheduledTotal - scheduledInterest;
                } else if (override?.principal !== undefined) {
                    scheduledPrincipal = override.principal;
                    scheduledTotal = scheduledPrincipal + scheduledInterest;
                } else if (override?.interest !== undefined) {
                    scheduledInterest = override.interest;
                    scheduledTotal = basePayment;
                    scheduledPrincipal = scheduledTotal - scheduledInterest;
                } else {
                    scheduledTotal = basePayment;
                    scheduledPrincipal = scheduledTotal - scheduledInterest;
                }
            } else if (i === maxDuration || outstandingBalance < (basePayment - scheduledInterest)) {
                scheduledPrincipal = outstandingBalance;
                scheduledTotal = scheduledPrincipal + scheduledInterest;
                isFinalScheduledPayment = true;
            } else {
                scheduledTotal = basePayment;
                scheduledPrincipal = scheduledTotal - scheduledInterest;
            }

            if (override?.extraPrincipal && override.extraPrincipal > 0) {
                const extra = Math.min(override.extraPrincipal, Math.max(0, outstandingBalance - scheduledPrincipal));
                scheduledPrincipal += extra;
                scheduledTotal = scheduledPrincipal + scheduledInterest;
                if (outstandingBalance - scheduledPrincipal <= 0.005) {
                    isFinalScheduledPayment = true;
                }
            }
        }

        // Step 2: Aggregate actual recorded payments (preserving explicit P/I breakdowns and never double-counting extraPrincipal).
        let actualPrincipal = 0;
        let actualInterest = 0;
        let actualTotal = 0;
        if (hasRealPayments) {
            let remainingInterestBudget = scheduledInterest;
            for (const p of periodTxs) {
                const txCurrency = p.currency || account.currency;
                const toAccCurrency = (val: number) => txCurrency === account.currency ? val : convertCurrency(val, txCurrency, account.currency);
                const hasTxBreakdown = p.principalAmount !== undefined || p.interestAmount !== undefined;
                if (hasTxBreakdown) {
                    const pPart = p.principalAmount !== undefined ? Math.max(0, toAccCurrency(p.principalAmount)) : 0;
                    const iPart = p.interestAmount !== undefined ? Math.max(0, toAccCurrency(p.interestAmount)) : 0;
                    actualPrincipal = safeAdd(actualPrincipal, pPart);
                    actualInterest = safeAdd(actualInterest, iPart);
                    actualTotal = safeAdd(actualTotal, safeAdd(pPart, iPart));
                    remainingInterestBudget = Math.max(0, safeSubtract(remainingInterestBudget, iPart));
                } else {
                    const raw = Math.abs(toAccCurrency(p.amount));
                    const iPart = Math.min(raw, remainingInterestBudget);
                    const pPart = Math.max(0, safeSubtract(raw, iPart));
                    actualPrincipal = safeAdd(actualPrincipal, pPart);
                    actualInterest = safeAdd(actualInterest, iPart);
                    actualTotal = safeAdd(actualTotal, raw);
                    remainingInterestBudget = Math.max(0, safeSubtract(remainingInterestBudget, iPart));
                }
            }
        }

        // Step 3: Determine installment status, remaining obligation, and amortization balance progression.
        let totalPayment: number;
        let principal: number;
        let interest: number;
        let status: ScheduledPayment['status'];
        let paidAmount: number | undefined;
        let remainingAmount: number | undefined;
        let remainingPrincipal: number | undefined;
        let remainingInterest: number | undefined;
        let principalForBalance: number;
        const transactionId = hasRealPayments ? periodTxs[periodTxs.length - 1].id : undefined;
        const transactionIds = hasRealPayments ? periodTxs.map(t => t.id) : undefined;

        const FULL_SETTLEMENT_EPS = 0.01;

        if (override?.status === 'Deferred') {
            if (override.deferralType === 'interest_only') {
                if (hasRealPayments && actualTotal >= scheduledTotal - FULL_SETTLEMENT_EPS) {
                    status = 'Paid';
                    principal = actualPrincipal;
                    interest = actualInterest;
                    totalPayment = actualTotal;
                    paidAmount = roundToTwo(actualTotal);
                    remainingAmount = 0;
                    remainingPrincipal = 0;
                    remainingInterest = 0;
                    principalForBalance = actualPrincipal;
                } else if (hasRealPayments && actualTotal > 0.005) {
                    status = 'Partial';
                    principal = scheduledPrincipal;
                    interest = scheduledInterest;
                    totalPayment = scheduledTotal;
                    paidAmount = roundToTwo(actualTotal);
                    const remTotal = Math.max(0, scheduledTotal - actualTotal);
                    const remInt = Math.max(0, Math.min(remTotal, scheduledInterest - actualInterest));
                    const remPrin = Math.max(0, remTotal - remInt);
                    remainingAmount = roundToTwo(remTotal);
                    remainingInterest = roundToTwo(remInt);
                    remainingPrincipal = roundToTwo(remPrin);
                    principalForBalance = actualPrincipal + remPrin;
                } else {
                    status = 'Deferred';
                    principal = scheduledPrincipal;
                    interest = scheduledInterest;
                    totalPayment = scheduledTotal;
                    principalForBalance = 0;
                }
            } else {
                // Full holiday deferral: zero required payment; any voluntary payment reduces principal directly.
                status = 'Deferred';
                principal = hasRealPayments ? actualPrincipal : 0;
                interest = hasRealPayments ? actualInterest : 0;
                totalPayment = hasRealPayments ? actualTotal : 0;
                if (hasRealPayments) {
                    paidAmount = roundToTwo(actualTotal);
                    remainingAmount = 0;
                    remainingPrincipal = 0;
                    remainingInterest = 0;
                }
                principalForBalance = hasRealPayments ? actualPrincipal : 0;
            }
        } else if (hasRealPayments && actualTotal >= scheduledTotal - FULL_SETTLEMENT_EPS) {
            // Fully settled (or overpaid): actual payments cover the full scheduled obligation (including any extraPrincipal).
            status = 'Paid';
            principal = actualPrincipal;
            interest = actualInterest;
            totalPayment = actualTotal;
            paidAmount = roundToTwo(actualTotal);
            remainingAmount = 0;
            remainingPrincipal = 0;
            remainingInterest = 0;
            principalForBalance = actualPrincipal;
        } else if (hasRealPayments && actualTotal > 0.005) {
            // Partially settled (REVIEW-002): NEVER mark as Paid; preserve both actual paid and remaining obligation.
            status = 'Partial';
            principal = scheduledPrincipal;
            interest = scheduledInterest;
            totalPayment = scheduledTotal;
            paidAmount = roundToTwo(actualTotal);
            const remTotal = Math.max(0, scheduledTotal - actualTotal);
            const remInt = Math.max(0, Math.min(remTotal, scheduledInterest - actualInterest));
            const remPrin = Math.max(0, remTotal - remInt);
            remainingAmount = roundToTwo(remTotal);
            remainingInterest = roundToTwo(remInt);
            remainingPrincipal = roundToTwo(remPrin);
            // Balance after the installment completes = outstandingBalance - (actualPrincipal + remainingPrincipal).
            principalForBalance = actualPrincipal + remPrin;
        } else {
            principal = scheduledPrincipal;
            interest = scheduledInterest;
            totalPayment = scheduledTotal;
            status = scheduledDate < today ? 'Overdue' : 'Upcoming';
            principalForBalance = scheduledPrincipal;
        }

        const newOutstandingBalance = outstandingBalance - principalForBalance;

        let roundedPrincipal = roundToTwo(principal);
        let roundedInterest = roundToTwo(interest);
        let roundedTotalPayment = roundToTwo(totalPayment);

        const hasAnyExtraPrincipal = Object.values(overrides).some(o => (o?.extraPrincipal ?? 0) > 0);
        if (isFinalScheduledPayment && !hasRealPayments && !hasExplicitBreakdown) {
            const remainingPrincipalFinal = roundToTwo(principalAmount - roundedPrincipalTotal);
            roundedPrincipal = Math.max(0, remainingPrincipalFinal);
            roundedTotalPayment = roundToTwo(roundedPrincipal + roundedInterest);
            if (typeof targetTotalInterest === 'number' && !hasAnyExtraPrincipal && i === duration) {
                const remainingInterestFinal = roundToTwo(targetTotalInterest - roundedInterestTotal);
                roundedInterest = Math.max(0, remainingInterestFinal);
                roundedTotalPayment = roundToTwo(roundedPrincipal + roundedInterest);
            }
        }

        schedule.push({
            paymentNumber: i,
            date: dateStr,
            totalPayment: roundedTotalPayment,
            principal: roundedPrincipal,
            interest: roundedInterest,
            outstandingBalance: roundToTwo(Math.max(0, newOutstandingBalance)),
            status,
            deferralType: override?.deferralType,
            extraPrincipal: override?.extraPrincipal,
            transactionId,
            ...(transactionIds ? { transactionIds } : {}),
            ...(paidAmount !== undefined ? { paidAmount } : {}),
            ...(remainingAmount !== undefined ? { remainingAmount } : {}),
            ...(remainingPrincipal !== undefined ? { remainingPrincipal } : {}),
            ...(remainingInterest !== undefined ? { remainingInterest } : {}),
            ...(hasRealPayments ? { actualPrincipal: roundToTwo(actualPrincipal), actualInterest: roundToTwo(actualInterest) } : {}),
        });

        roundedPrincipalTotal += roundedPrincipal;
        roundedInterestTotal += roundedInterest;

        // Use high-precision value for the next iteration
        outstandingBalance = newOutstandingBalance;
    }
    return schedule;
}

/**
 * Calculates linear regression trend line values for a dataset.
 * @param data Array of chart data objects
 * @param getValue Property key or getter function to extract numerical value
 * @returns Array of trend numbers matching each data point index
 */
export function calculateTrendLine<T>(data: T[], getValue: keyof T | ((item: T) => number)): number[] {
    if (!data || data.length === 0) return [];
    if (data.length === 1) {
        const val = typeof getValue === 'function' ? getValue(data[0]) : Number(data[0][getValue]) || 0;
        return [val];
    }

    const n = data.length;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;

    data.forEach((item, index) => {
        const y = typeof getValue === 'function' ? getValue(item) : Number(item[getValue]) || 0;
        sumX += index;
        sumY += y;
        sumXY += index * y;
        sumXX += index * index;
    });

    const denominator = n * sumXX - sumX * sumX;
    if (denominator === 0) {
        const avg = sumY / n;
        return data.map(() => Number(avg.toFixed(2)));
    }

    const slope = (n * sumXY - sumX * sumY) / denominator;
    const intercept = (sumY - slope * sumX) / n;

    return data.map((_, index) => Number((slope * index + intercept).toFixed(2)));
}
