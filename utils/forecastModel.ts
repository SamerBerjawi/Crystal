import { goalsWithBookedProgress } from './goalContributions';
import { allocateGoalFundingLegs, isVirtualReserveGoal, reconcileAccountReserves, type ReserveCushionPolicy, type ReserveReconciliationResult } from './goalReserves';
import { overrideConflicts } from './occurrenceOverrides';
import { goalCategoryOf, goalMovements, isActiveGoal } from './goalSchedule';
import businessDays from '../server/src/businessDays';
import { collectCreditCardAllocations } from './creditCardModel';
import { LIQUID_ACCOUNT_TYPES } from '../constants';
import warrantMatching from '../server/src/warrantBillMatches';
import { isSpendingAllowance, splitAmountAcrossAllocations } from './spendingAllowances';
import type { Account, BillPayment, BillPaymentStatus, Category, Currency, FinancialGoal, PaymentTerm, PaymentTermStatus, RecurringTransaction, Transaction, Warrant } from '../types';
import { collectAllocatedLoanTransactions, convertCurrency, getMainCurrency, missingRates, parseLocalDate, round2, safeAdd } from '../utils';
import { asOfAccountBalance, collectReversedTransactionIds, collectSplitParentIds, confirmedFutureTransactions, effectiveBalanceEffect, isRestatedForBalance } from './balanceEngine';
import { addDays, billLinkIds, buildOccurrencesWithClaims, iso, isOpen, makeConverter, matchPaidDetailed, owningAccountId, OVERDUE_DAYS, scheduledIncomeDetails, type Converter, type ForecastRateBasis, type Occurrence, type OccurrenceInput } from './scheduleModel';

/*
 * Forecast model. Projects the selected accounts'
 * balance day by day from today's balances (future-dated transactions excluded, E-01), the Schedule engine's
 * occurrences from today onwards, and active goals (contributions once, E-03; savings goals as a
 * transfer, F-08). Everything in the display currency. Pure, so it is unit tested (tests/unit/forecastModel.test.ts).
 */

export type Horizon = '3M' | '6M' | 'EOY' | '1Y' | '2Y';
export const HORIZONS: { value: Horizon; label: string }[] = [
  { value: '3M', label: '3 months' },
  { value: '6M', label: '6 months' },
  { value: 'EOY', label: 'End of year' },
  { value: '1Y', label: '1 year' },
  { value: '2Y', label: '2 years' },
];

/** The last day of the horizon (inclusive). */
export const horizonEnd = (h: Horizon, today: Date): Date => {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const clamp = (year: number, month: number) => new Date(year, month, Math.min(d, new Date(year, month + 1, 0).getDate()));
  switch (h) {
    case '3M': return clamp(y, m + 3);
    case '6M': return clamp(y, m + 6);
    case 'EOY': return new Date(y, 11, 31);
    case '2Y': return clamp(y + 2, m);
    default: return clamp(y + 1, m);
  }
};

/** Days of history drawn before today. */
export const historyDays = (h: Horizon): number => (h === '3M' ? 30 : h === '6M' ? 60 : 90);

export interface Assumptions {
  /** % change applied to money coming in. */
  incomeChange: number;
  /** Opt-in comparison. Only explicitly conditional scheduled income is omitted. */
  excludeConditionalIncome?: boolean;
  /** Exclude explicit user spending allowances (Committed mode, P5-01). */
  excludeSpendingAllowances?: boolean;
  /** % stress change applied to explicit spending allowances (e.g. +10 in Conservative mode). */
  allowanceChange?: number;
  /** % a year, on investment accounts. */
  marketReturn: number;
  /** % a year, compounding on money going out. */
  inflation: number;
  /** Opt-in D-09b policy: omit daily APY accrual from projected totals and count credited interest only. */
  creditedInterestOnly?: boolean;
}
export const NO_ASSUMPTIONS: Assumptions = { incomeChange: 0, marketReturn: 0, inflation: 0 };
export const hasAssumptions = (a: Assumptions) => a.incomeChange !== 0 || a.marketReturn !== 0 || a.inflation !== 0 || !!a.excludeConditionalIncome || !!a.excludeSpendingAllowances || !!(a.allowanceChange && a.allowanceChange !== 0) || !!a.creditedInterestOnly;

export type EventKind = 'recurring' | 'bill' | 'loan' | 'card' | 'property' | 'goal' | 'ledger';
export type OverduePolicy = 'window' | 'all' | 'none';

export interface ForecastTransferInfo {
  transferId: string;
  status: 'sent' | 'settled' | 'in-transit';
  internalToScope: boolean;
  fromAccountId?: string;
  toAccountId?: string;
  fromDate?: string;
  toDate?: string;
  inTransitDelta?: number;
  feeAmount?: number;
}

export interface ForecastEvent {
  key: string;
  /** Where the money moves on the projection (overdue items move to today). */
  date: string;
  /** Its own date (for overdue items, the day it was due). */
  dueDate: string;
  kind: EventKind;
  /** Groups events of one series or goal (for "What moves the line"). */
  seriesKey: string;
  description: string;
  /** Change to the selected accounts' total, display currency. A move between two selected accounts is 0. */
  amount: number;
  /** Per selected account, display currency. */
  legs: { accountId: string | null; amount: number }[];
  native: { amount: number; currency: Currency };
  accountId?: string;
  toAccountId?: string;
  overdue: boolean;
  /** Total of the selected accounts after this event. */
  balanceAfter: number;
  occurrence?: Occurrence;
  goalId?: string;
  goalOccurrence?: Occurrence;
  ledgerTransactionIds?: string[];
  /** Normalized dimensions (P1-01, ADR-001 §1). Independent: an estimate can be overdue, a contract partially paid. */
  certainty?: EventCertainty;
  lifecycle?: EventLifecycle;
  /** Reporting-currency rates applied to this movement's selected legs. */
  fx?: ForecastRateBasis[];
  /** Cross-day / fee transfer reconciliation metadata (A43). */
  transferInfo?: ForecastTransferInfo;
  /** Where the event comes from, for provenance and navigation. */
  sourceDomain?: 'ledger' | 'recurring' | 'bill' | 'warrant-tax' | 'loan' | 'card' | 'property' | 'goal';
  sourceId?: string;
  /** A forecast-only user change applies (amount, date, account). */
  overridden?: boolean;
}

/** confirmed: future-dated booked Ledger row. contractual: loan, card, property, tax term. scheduled: user series or bill. planned: goal funding. estimated: explicit spending allowance. */
export type EventCertainty = 'confirmed' | 'contractual' | 'scheduled' | 'planned' | 'conditional' | 'estimated';
export type EventLifecycle = 'open' | 'overdue' | 'partial';

const describeSource = (e: Omit<ForecastEvent, 'balanceAfter'>): Pick<ForecastEvent, 'certainty' | 'lifecycle' | 'sourceDomain' | 'sourceId' | 'overridden'> => {
  const o = e.occurrence;
  const lifecycle: EventLifecycle = o?.allocatedAmount && o.status !== 'paid' ? 'partial' : e.overdue ? 'overdue' : 'open';
  if (e.kind === 'ledger') return { certainty: 'confirmed', lifecycle: 'open', sourceDomain: 'ledger', sourceId: e.key.slice('ledger|'.length) };
  if (e.kind === 'goal') return { certainty: 'planned', lifecycle, sourceDomain: 'goal', sourceId: e.goalId, overridden: !!e.goalOccurrence?.override };
  if (o?.series && isSpendingAllowance(o.series)) {
    return { certainty: 'estimated', lifecycle, sourceDomain: 'recurring', sourceId: o.sourceId, overridden: !!o.override };
  }
  const isTax = !!o?.bill?.id?.startsWith('warrant-tax-');
  const sourceDomain = isTax ? 'warrant-tax' : e.kind === 'recurring' ? 'recurring' : e.kind;
  const certainty: EventCertainty = isTax || e.occurrence?.invoiceId || e.kind === 'loan' || e.kind === 'card' || e.kind === 'property' ? 'contractual' : 'scheduled';
  return { certainty: scheduledIncomeDetails(o)?.conditional ? 'conditional' : certainty, lifecycle, sourceDomain, sourceId: o?.sourceId, overridden: !!o?.override };
};

export interface ForecastDay {
  date: string;
  /** End-of-day total of the selected accounts. */
  total: number;
  byAccount: Record<string, number>;
  net: number;
  events: ForecastEvent[];
  /** Cumulative projected movements with no account (in `total`, in no `byAccount`): exposure, not account cash (P1-02). */
  unassigned?: number;
  /** Cumulative projected growth (APY accrual, market return) in `total`: valuation, not cash (P1-02, D-09). */
  valuation?: number;
  /** Cumulative savings/pension APY accrual included in `valuation` (P1-02, A45). */
  accruedInterest?: number;
  /** Cumulative investment market growth included in `valuation` (P1-02). */
  marketValuation?: number;
  /** `total` less `valuation`: what cash floors, lows and safe-to-spend use (D-09). */
  cash?: number;
  /** Earmarked virtual sinking-fund cash on this day (does not alter bank balances, A50/A52). */
  reservedCash?: number;
  /** Unreserved cash (`cash - reservedCash`). */
  discretionaryCash?: number;
  /** Funds currently in transit between two in-scope accounts on this day (A43). */
  inTransit?: number;
}

export interface Projection {
  start: number;
  startByAccount: Record<string, number>;
  days: ForecastDay[];
  events: ForecastEvent[];
  /** Open bank authorizations, shown as evidence outside the balance walk. */
  pendingLedger?: Transaction[];
  /** Overdue goal targets retain their due date outside the cash balance walk. */
  overdueGoals?: ForecastEvent[];
  /** Booked receipt IDs already allocated by the schedule during this projection. */
  goalReceiptClaims?: ReadonlySet<string>;
  excludedGoals?: ForecastEvent[];
  /** Account references missing from the source data for otherwise eligible commitments. */
  missingCommitmentAccountIds?: string[];
  /** Open overdue obligations outside the active overdue lookback window, preserved for explicit disclosure (AUD-004). */
  excludedOverdueOccurrences?: Occurrence[];
  /** Set when the requested end lies past MAX_HORIZON_DAYS; the walk stops there instead of silently (P1-06). */
  truncatedAt?: string;
  /** Closing unassigned component and valuation bridge; start + Σ event amounts + valuation = closing total. */
  unassigned?: number;
  valuation?: number;
  accruedInterest?: number;
  marketValuation?: number;
  /** Transfer reconciliation bridge totals (A43). */
  inTransitStart?: number;
  inTransitEnd?: number;
  transferFees?: number;
  /** Initial allocated virtual goal reserves and full reserve reconciliation summary (P4-01/P4-03). */
  reservedCash?: number;
  reserveSummary?: ReserveReconciliationResult;
}

/** Currency gaps affecting the selected projection, including movements with no account. */
export const forecastRateGaps = (
  projection: Pick<Projection, 'events'>,
  accounts: Account[],
  rates?: Record<string, number>,
  currency?: Currency,
): string[] => missingRates([
  ...accounts.map(account => account.currency),
  ...projection.events.map(event => event.native.currency),
], rates, currency);

export const isForecastCashAccount = (account: Account): boolean =>
  account.type === 'Checking' || account.type === 'Savings'
  || (account.type === 'Other Assets' && account.otherSubType === 'Cash');

export const hasUnassignedForecastMovements = (projection: Pick<Projection, 'events'>): boolean =>
  projection.events.some(event => event.legs.some(leg => leg.accountId === null && leg.amount !== 0));

/** The longest horizon the walk covers: five years (P1-06). */
export const MAX_HORIZON_DAYS = 1827;

export { firstGoalContributionDate, goalCategoryOf, goalMovements } from './goalSchedule';

export interface ProjectInput {
  accounts: Account[];
  allAccounts?: readonly Account[];
  knownAccountIds?: ReadonlySet<string>;
  /** Today's balance of each selected account, display currency. */
  startBalances: Record<string, number>;
  occurrences: Occurrence[];
  /** Confirmed future-dated Ledger transactions (`date > today`), projected once on their effective date (FIX-005). */
  futureTransactions?: Transaction[];
  allTransactions?: readonly Transaction[];
  goals: FinancialGoal[];
  activeGoalIds: string[];
  goalOverrides?: OccurrenceInput['overrides'];
  today: Date;
  end: Date;
  convert: Converter;
  assumptions?: Assumptions;
  /** Explicit overdue handling policy: 'window' (default 7d), 'all' (every unresolved overdue), or 'none'. */
  overduePolicy?: OverduePolicy;
  overdueLookbackDays?: number;
  goalOrder?: readonly string[];
  globalCushion?: number;
  cushionPolicy?: ReserveCushionPolicy;
  suppressDebtAccountIds?: readonly string[];
}

/** The projection (E-01…E-05, F-08, F-10, FIX-005, FIX-006). */
export const projectBalances = (input: ProjectInput): Projection => {
  const { accounts, startBalances, occurrences, goals, today, end, convert } = input;
  const assumptions = input.assumptions ?? NO_ASSUMPTIONS;
  const overduePolicy = input.overduePolicy ?? 'window';
  const overdueLookbackDays = input.overdueLookbackDays ?? OVERDUE_DAYS;
  const accountsById = new Map(accounts.map(a => [a.id, a]));
  const selected = new Set(accounts.map(a => a.id));
  const todayStr = iso(today);
  const endStr = iso(end);
  const capStr = iso(addDays(today, MAX_HORIZON_DAYS));
  const walkEnd = endStr > capStr ? capStr : endStr;
  const byDate = new Map<string, Omit<ForecastEvent, 'balanceAfter'>[]>();
  const rateBasis = new Map<Currency, ForecastRateBasis | undefined>();
  const push = (e: Omit<ForecastEvent, 'balanceAfter'>, currencies = [e.native.currency]) => {
    if (e.legs.length === 0) return;
    const fx = [...new Set(currencies)].flatMap(currency => {
      if (!rateBasis.has(currency)) rateBasis.set(currency, convert.rateBasis?.(currency));
      return rateBasis.get(currency) ?? [];
    });
    const list = byDate.get(e.date) ?? [];
    list.push({ ...e, ...describeSource(e), ...(fx.length ? { fx } : {}) });
    byDate.set(e.date, list);
  };
  const years = (date: string) => (parseLocalDate(date).getTime() - today.getTime()) / (365.25 * 86400000);
  const scale = (value: number, sign: 1 | -1, date: string, isAllowance = false) => {
    if (sign > 0 && assumptions.incomeChange) return value * (1 + assumptions.incomeChange / 100);
    if (sign < 0) {
      let next = value;
      if (isAllowance && assumptions.allowanceChange) next *= (1 + assumptions.allowanceChange / 100);
      if (assumptions.inflation) next *= Math.pow(1 + assumptions.inflation / 100, Math.max(0, years(date)));
      return next;
    }
    return value;
  };

  // Obligations already carry the domain engines' remaining components. Ledger legs
  // still move cash and principal on their own effective dates.
  const effectiveFutureTxs = confirmedFutureTransactions(input.futureTransactions ?? [], todayStr, endStr);
  const transferCorpus = input.allTransactions ?? effectiveFutureTxs;
  const corpusReversedIds = collectReversedTransactionIds(transferCorpus);
  const corpusSplitParents = collectSplitParentIds(transferCorpus);
  const allTransferGroups = new Map<string, Transaction[]>();
  for (const tx of transferCorpus) {
    if (!tx.transferId || tx.transferId.startsWith('spare-')) continue;
    if (isRestatedForBalance(tx, corpusSplitParents) || corpusReversedIds.has(tx.id)) continue;
    const list = allTransferGroups.get(tx.transferId) ?? [];
    list.push(tx);
    allTransferGroups.set(tx.transferId, list);
  }

  let initialInTransit = 0;
  let initialTransferFees = 0;
  const transferMetaByTxId = new Map<string, ForecastTransferInfo>();
  const transferMetaById = new Map<string, ForecastTransferInfo>();
  const allAccountsById = new Map((input.allAccounts ?? accounts).map(a => [a.id, a]));

  for (const [transferId, fullGroup] of allTransferGroups) {
    if (fullGroup.length === 0) continue;
    const fromLegs = fullGroup.filter(t => t.type === 'expense' || t.amount < 0);
    const toLegs = fullGroup.filter(t => t.type === 'income' || t.amount > 0);
    const primaryFrom = fromLegs[0];
    const primaryTo = toLegs[0];
    const fromDate = primaryFrom?.date.slice(0, 10);
    const toDate = primaryTo?.date.slice(0, 10);
    const hasFutureSelectedLeg = fullGroup.some(
      t => t.date.slice(0, 10) > todayStr && t.date.slice(0, 10) <= walkEnd && accountsById.has(t.accountId),
    );
    const fromInScope = !!primaryFrom && accountsById.has(primaryFrom.accountId);
    const toInScope = !!primaryTo && accountsById.has(primaryTo.accountId);
    const internalToScope = fromInScope && toInScope;

    let feeDisplay = 0;
    if (primaryFrom && primaryTo && primaryFrom.currency === primaryTo.currency) {
      const totalOut = fromLegs.reduce((s, t) => safeAdd(s, Math.abs(t.amount)), 0);
      const totalIn = toLegs.reduce((s, t) => safeAdd(s, Math.abs(t.amount)), 0);
      const feeNative = round2(Math.max(0, totalOut - totalIn));
      if (feeNative > 0.005) {
        feeDisplay = round2(convert(feeNative, primaryFrom.currency));
      }
    }

    const toDisplay = toLegs.reduce((s, t) => {
      const acc = accountsById.get(t.accountId) ?? allAccountsById.get(t.accountId);
      return acc ? round2(safeAdd(s, convert(effectiveBalanceEffect(t, acc), acc.currency))) : s;
    }, 0);

    const isCrossDayInternal = internalToScope && !!fromDate && !!toDate && fromDate < toDate;
    if (isCrossDayInternal && fromDate! <= todayStr && toDate! > todayStr && toDate! <= endStr) {
      initialInTransit = round2(safeAdd(initialInTransit, toDisplay));
      if (feeDisplay > 0) initialTransferFees = round2(safeAdd(initialTransferFees, feeDisplay));
    }

    if (!hasFutureSelectedLeg && !(isCrossDayInternal && fromDate! <= todayStr && toDate! > todayStr)) continue;

    transferMetaById.set(transferId, {
      transferId,
      status: 'settled',
      internalToScope,
      fromAccountId: primaryFrom?.accountId,
      toAccountId: primaryTo?.accountId,
      fromDate,
      toDate,
      ...(feeDisplay > 0 ? { feeAmount: feeDisplay } : {}),
    });

    for (const leg of fromLegs) {
      transferMetaByTxId.set(leg.id, {
        transferId,
        status: isCrossDayInternal ? 'sent' : 'settled',
        internalToScope,
        fromAccountId: leg.accountId,
        toAccountId: primaryTo?.accountId,
        fromDate,
        toDate,
        ...(isCrossDayInternal && leg.id === primaryFrom?.id ? { inTransitDelta: toDisplay } : {}),
        ...(feeDisplay > 0 && leg.id === primaryFrom?.id ? { feeAmount: feeDisplay } : {}),
      });
    }
    for (const leg of toLegs) {
      transferMetaByTxId.set(leg.id, {
        transferId,
        status: 'settled',
        internalToScope,
        fromAccountId: primaryFrom?.accountId,
        toAccountId: leg.accountId,
        fromDate,
        toDate,
        ...(isCrossDayInternal && leg.id === primaryTo?.id ? { inTransitDelta: -toDisplay } : {}),
      });
    }
  }

  if (effectiveFutureTxs.length) {
    // Group future transfer pairs ONLY when all legs share the same effective date.
    // Future transfer legs with different effective dates (funds in transit) stay on their own dates (Section 2, A43).
    const processedTxIds = new Set<string>();
    const transferGroups = new Map<string, Transaction[]>();
    for (const tx of effectiveFutureTxs) {
      if (tx.transferId) {
        const group = transferGroups.get(tx.transferId) ?? [];
        group.push(tx);
        transferGroups.set(tx.transferId, group);
      }
    }

    for (const tx of effectiveFutureTxs) {
      if (processedTxIds.has(tx.id)) continue;
      const date = tx.date.slice(0, 10);
      const group = tx.transferId ? (transferGroups.get(tx.transferId) ?? [tx]) : null;
      const fullGroup = tx.transferId ? (allTransferGroups.get(tx.transferId) ?? group) : null;
      const sameDayTransfer = !!group && group.length > 1
        && group.every(item => item.date.slice(0, 10) === date)
        && (!fullGroup || fullGroup.length === group.length);

      if (tx.transferId && sameDayTransfer && group) {
        group.forEach(item => processedTxIds.add(item.id));
        const legs: { accountId: string | null; amount: number }[] = [];
        const currencies: Currency[] = [];
        for (const leg of group) {
          const acc = accountsById.get(leg.accountId);
          if (!acc) continue;
          currencies.push(acc.currency);
          const nativeEff = effectiveBalanceEffect(leg, acc);
          legs.push({ accountId: acc.id, amount: round2(convert(nativeEff, acc.currency)) });
        }
        const fromLeg = group.find(item => item.type === 'expense') ?? group[0];
        const toLeg = group.find(item => item.type === 'income');
        const info = transferMetaById.get(tx.transferId);
        push({
          key: `ledger|${tx.transferId}`,
          ledgerTransactionIds: group.map(leg => leg.id),
          date,
          dueDate: date,
          kind: 'ledger',
          seriesKey: `ledger:${tx.transferId}`,
          description: fromLeg.merchant || fromLeg.description,
          amount: round2(legs.reduce((s, l) => s + l.amount, 0)),
          legs,
          native: { amount: fromLeg.amount, currency: fromLeg.currency },
          accountId: fromLeg.accountId,
          toAccountId: toLeg?.accountId,
          overdue: false,
          ...(info ? { transferInfo: info } : {}),
        }, currencies);
      } else {
        processedTxIds.add(tx.id);
        const acc = accountsById.get(tx.accountId);
        if (!acc) continue;
        const nativeEff = effectiveBalanceEffect(tx, acc);
        const value = round2(convert(nativeEff, acc.currency));
        const info = tx.transferId ? transferMetaByTxId.get(tx.id) : undefined;
        push({
          key: `ledger|${tx.id}`,
          ledgerTransactionIds: [tx.id],
          date,
          dueDate: date,
          kind: 'ledger',
          seriesKey: tx.transferId ? `ledger:${tx.transferId}:${tx.id}` : `ledger:${tx.id}`,
          description: tx.merchant || tx.description,
          amount: value,
          legs: [{ accountId: acc.id, amount: value }],
          native: { amount: nativeEff, currency: acc.currency },
          accountId: acc.id,
          ...(info?.toAccountId && info.toAccountId !== acc.id ? { toAccountId: info.toAccountId } : {}),
          overdue: false,
          ...(info ? { transferInfo: info } : {}),
        });
      }
    }
  }

  // Occurrences from the Schedule engine, honoring explicit overdue policy and domain-aware loan/lending legs (FIX-006).
  const overdueLookback = iso(addDays(today, -overdueLookbackDays));
  const excludedOverdueOccurrences: Occurrence[] = [];
  const missingCommitmentAccounts = new Set<string>();
  const suppressedDebtSet = input.suppressDebtAccountIds?.length ? new Set(input.suppressDebtAccountIds) : null;
  for (const o of occurrences) {
    if (!isOpen(o)) continue;
    if (suppressedDebtSet && (o.source === 'loan' || o.source === 'card')) {
      const targetDebtAcc = o.series ? owningAccountId(o.series) : o.toAccountId;
      if (targetDebtAcc && suppressedDebtSet.has(targetDebtAcc)) continue;
    }
    if (o.allowanceState?.closedPeriod) continue;
    const isAllowance = !!(o.series && isSpendingAllowance(o.series));
    if (assumptions.excludeSpendingAllowances && isAllowance) continue;
    if (assumptions.excludeConditionalIncome && scheduledIncomeDetails(o)?.conditional) continue;
    if (o.date > endStr) continue;
    const isOverdue = o.date < todayStr;
    if (isOverdue) {
      if (overduePolicy === 'none' || (overduePolicy === 'window' && o.date < overdueLookback)) {
        excludedOverdueOccurrences.push(o);
        continue;
      }
    }
    const effectiveOccAmount = o.amount;
    if (effectiveOccAmount <= 0.005) continue;
    const splitAllocations = o.series && isSpendingAllowance(o.series) && !o.override?.accountId
      ? o.series.spendingAllowance?.accountAllocations
      : undefined;
    if (input.knownAccountIds && o.date <= walkEnd) {
      const checkIds = splitAllocations?.length
        ? splitAllocations.map(a => a.accountId)
        : [o.accountId, o.toAccountId];
      for (const id of checkIds) {
        if (id && id !== 'external' && !input.knownAccountIds.has(id)) missingCommitmentAccounts.add(id);
      }
    }
    const date = isOverdue ? todayStr : o.date;
    const base = convert(effectiveOccAmount, o.currency);
    const legs: { accountId: string | null; amount: number }[] = [];
    const isTransfer = o.type === 'transfer';
    if (isTransfer) {
      const fromAcc = o.accountId ? accountsById.get(o.accountId) : undefined;
      const toAcc = o.toAccountId ? accountsById.get(o.toAccountId) : undefined;
      const totalDisp = round2(base);
      // A forecast-only amount override on an installment pays scheduled interest first; only the rest retires principal.
      const effectivePrincipal = o.principalAmount !== undefined && o.override?.amount !== undefined
        ? round2(Math.max(0, effectiveOccAmount - (o.interestAmount ?? 0)))
        : o.principalAmount;
      const principalDisp = effectivePrincipal !== undefined ? round2(convert(effectivePrincipal, o.currency)) : totalDisp;
      if (o.accountId && selected.has(o.accountId)) {
        // Lending repayments reduce the lending asset only by principal; interest is income on the cash leg.
        const fromAmount = fromAcc?.type === 'Lending' && effectivePrincipal !== undefined ? -principalDisp : -totalDisp;
        legs.push({ accountId: o.accountId, amount: fromAmount });
      }
      if (o.toAccountId && selected.has(o.toAccountId)) {
        // Loan/mortgage payments reduce the loan liability only by principal; interest is expense (reduces net worth).
        const toAmount = toAcc?.type === 'Loan' && effectivePrincipal !== undefined ? principalDisp : totalDisp;
        legs.push({ accountId: o.toAccountId, amount: toAmount });
      }
    } else if (splitAllocations?.length) {
      const sign: 1 | -1 = o.flow === 'in' ? 1 : -1;
      const totalScaled = round2(scale(base, sign, date, isAllowance) * sign);
      const splitLegs = splitAmountAcrossAllocations(Math.abs(totalScaled), splitAllocations);
      for (const splitLeg of splitLegs) {
        if (selected.has(splitLeg.accountId)) {
          legs.push({ accountId: splitLeg.accountId, amount: round2(splitLeg.amount * sign) });
        }
      }
    } else {
      const sign: 1 | -1 = o.flow === 'in' ? 1 : -1;
      const value = round2(scale(base, sign, date, isAllowance) * sign);
      if (o.accountId) { if (selected.has(o.accountId)) legs.push({ accountId: o.accountId, amount: value }); }
      else legs.push({ accountId: null, amount: value }); // a bill with no account counts on the total
    }
    const kind: EventKind = o.source === 'recurring' ? 'recurring' : o.source;
    push({
      key: o.key, date, dueDate: businessDays.closureScanPadding(o.series?.nonBusinessDates) ? o.originalDate : o.date, kind, seriesKey: o.source === 'recurring' || o.source === 'bill' || !o.series ? `${kind}:${o.sourceId}` : `${kind}:${owningAccountId(o.series) ?? o.sourceId}`,
      description: o.merchant || o.description,
      amount: round2(legs.reduce((s, l) => s + l.amount, 0)),
      legs, native: { amount: o.flow === 'in' ? effectiveOccAmount : -effectiveOccAmount, currency: o.currency },
      accountId: o.accountId, toAccountId: o.toAccountId, overdue: isOverdue, occurrence: o,
    });
  }

  const overdueGoals: ForecastEvent[] = [];
  const excludedGoals: ForecastEvent[] = [];
  // Reconcile virtual reserves on selected cash accounts (A50, A52, A53).
  const reserveSummary = reconcileAccountReserves({
    goals,
    activeGoalIds: input.activeGoalIds,
    accounts,
    todayBalances: startBalances,
    convert,
    goalOrder: input.goalOrder,
    globalCushion: input.globalCushion,
    cushionPolicy: input.cushionPolicy,
    transactions: input.allTransactions,
    todayStr,
  });
  const reserveReleaseByDate = new Map<string, number>();
  const releasedReserveGoalIds = new Set<string>();
  const scheduledLinkKeys = new Set<string>();
  for (const o of occurrences) {
    if (!isOpen(o)) continue;
    if (suppressedDebtSet && (o.source === 'loan' || o.source === 'card')) {
      const targetDebtAcc = o.series ? owningAccountId(o.series) : o.toAccountId;
      if (targetDebtAcc && suppressedDebtSet.has(targetDebtAcc)) continue;
    }
    if (o.source === 'bill') scheduledLinkKeys.add(`bill:${o.sourceId}`);
    if (o.source === 'recurring') scheduledLinkKeys.add(`recurring:${o.sourceId}`);
    if (o.invoiceId) scheduledLinkKeys.add(`invoice:${o.invoiceId}`);
    if (o.bill?.tripId) scheduledLinkKeys.add(`trip:${o.bill.tripId}`);
  }
  // Goals.
  const activeIds = new Set(input.activeGoalIds);
  const goalsById = new Map(goals.map(g => [g.id, g]));
  for (const g of goals) {
    if (!isActiveGoal(g, goalsById, activeIds)) continue;
    const category = goalCategoryOf(g);
    const to = category === 'savings' ? g.destinationAccountId : undefined;
    const hasMultiSources = category !== 'income' && (g.fundingSources?.length ?? 0) > 0;
    for (const m of goalMovements(g, today, end, input.goalOverrides, scheduledLinkKeys)) {
      const mCurrency = m.currency ?? g.currency;
      const mCategory: 'savings' | 'expense' | 'income' = m.milestoneKind === 'income' ? 'income' : category;
      const from = m.accountId;
      const sourceMatch = !hasMultiSources
        ? (!from || selected.has(from) || !!(to && selected.has(to)))
        : (!!(to && selected.has(to)) || g.fundingSources!.some(s => selected.has(s.accountId)));
      if (!sourceMatch) continue;
      const value = round2(convert(m.amount, mCurrency));
      const legs: { accountId: string | null; amount: number }[] = [];
      if (mCategory === 'income') legs.push({ accountId: from && selected.has(from) ? from : null, amount: value });
      else if (hasMultiSources && !m.override?.accountId && m.kind !== 'milestone') {
        for (const splitLeg of allocateGoalFundingLegs(g, value)) {
          if (!splitLeg.accountId) legs.push({ accountId: null, amount: -splitLeg.amount });
          else if (selected.has(splitLeg.accountId)) legs.push({ accountId: splitLeg.accountId, amount: -splitLeg.amount });
        }
        if (to && selected.has(to)) legs.push({ accountId: to, amount: value });
      } else {
        if (!from) legs.push({ accountId: null, amount: -value });
        else if (selected.has(from)) legs.push({ accountId: from, amount: -value });
        if (to && to !== from && selected.has(to) && m.kind !== 'milestone') legs.push({ accountId: to, amount: value });
        if (to && to === from && m.kind !== 'milestone') legs.length = 0; // saving inside the same account moves nothing (F-08)
      }
      const sourceValues = { amount: m.sourceAmount, date: m.sourceDate, accountId: g.paymentAccountId };
      const description = m.milestoneName
        ? `${g.name} · ${m.milestoneName}`
        : (m.kind === 'contribution' ? `${g.name} (contribution)` : g.name);
      const goalOccurrence: Occurrence = {
        key: m.id, source: 'bill', goalId: g.id, sourceId: m.sourceId, originalDate: m.originalDate,
        date: m.date, amount: m.amount, currency: mCurrency, description, accountId: from, toAccountId: m.kind === 'milestone' ? undefined : to,
        flow: m.kind !== 'milestone' && to ? 'move' : mCategory === 'income' ? 'in' : 'out',
        type: m.kind !== 'milestone' && to ? 'transfer' : mCategory === 'income' ? 'deposit' : 'payment',
        status: m.excluded ? 'skipped' : m.date < todayStr ? 'overdue' : m.date === todayStr ? 'today' : 'upcoming',
        isReadOnly: true, isOverride: !!m.override, override: m.override, sourceValues,
        conflicts: overrideConflicts(m.override, sourceValues), suppressed: m.override?.suppressed,
        manualResolution: m.override?.manualResolution,
      };
      const event: Omit<ForecastEvent, 'balanceAfter'> = {
        key: m.id, date: m.date, dueDate: m.sourceDate, kind: 'goal', seriesKey: `goal:${g.id}`,
        description, goalOccurrence,
        amount: round2(legs.reduce((s, l) => s + l.amount, 0)), legs,
        native: { amount: mCategory === 'income' ? m.amount : -m.amount, currency: mCurrency },
        accountId: from, toAccountId: m.kind === 'milestone' ? undefined : to, overdue: m.date < todayStr, goalId: g.id,
      };
      if (m.excluded || !event.legs.length) excludedGoals.push({ ...event, ...describeSource(event), balanceAfter: 0 });
      else if (event.overdue) overdueGoals.push({ ...event, ...describeSource(event), balanceAfter: 0 });
      else {
        if ((m.kind === 'target' || m.kind === 'milestone') && isVirtualReserveGoal(g) && event.amount < 0 && !releasedReserveGoalIds.has(g.id)) {
          const allocatedReserve = reserveSummary.byGoal.get(g.id)?.allocated ?? 0;
          if (allocatedReserve > 0.005) {
            const released = round2(Math.min(allocatedReserve, Math.abs(event.amount)));
            reserveReleaseByDate.set(event.date, round2(safeAdd(reserveReleaseByDate.get(event.date) ?? 0, released)));
            releasedReserveGoalIds.add(g.id);
          }
        }
        push(event);
      }
    }
  }

  // Walk the days.
  const byAccount: Record<string, number> = {};
  for (const a of accounts) byAccount[a.id] = round2(startBalances[a.id] ?? 0);
  let total = round2(Object.values(byAccount).reduce((s, v) => s + v, 0));
  const start = total;
  const startByAccount = { ...byAccount };
  let unassigned = 0;
  let accruedInterest = 0;
  let marketValuation = 0;
  let valuation = 0;
  let inTransit = initialInTransit;
  let transferFees = initialTransferFees;
  let activeReservedCash = reserveSummary.totalAllocated;
  const marketDaily = assumptions.marketReturn ? Math.pow(1 + assumptions.marketReturn / 100, 1 / 365) - 1 : 0;
  const days: ForecastDay[] = [];
  const events: ForecastEvent[] = [];
  for (let d = new Date(today); iso(d) <= walkEnd; d = addDays(d, 1)) {
    const date = iso(d);
    // Growth after today: market return on investments, APY on savings and pensions (classic behaviour).
    if (date !== todayStr) {
      for (const a of accounts) {
        const bal = byAccount[a.id];
        if (bal <= 0) continue;
        let rate = 0;
        let isMarket = false;
        if (a.type === 'Investment' && a.subType !== 'Pension Fund' && marketDaily) {
          rate = marketDaily;
          isMarket = true;
        } else if (
          !assumptions.creditedInterestOnly &&
          (a.type === 'Savings' || (a.type === 'Investment' && a.subType === 'Pension Fund')) &&
          a.apy &&
          a.apy > 0
        ) {
          rate = Math.pow(1 + a.apy / 100, 1 / 365) - 1;
        }
        if (!rate) continue;
        const growth = round2(bal * rate);
        byAccount[a.id] = round2(bal + growth);
        total = round2(total + growth);
        if (isMarket) marketValuation = round2(marketValuation + growth);
        else accruedInterest = round2(accruedInterest + growth);
        valuation = round2(safeAdd(accruedInterest, marketValuation));
      }
    }
    const todays = (byDate.get(date) ?? []).sort((a, b) => (a.amount >= 0) === (b.amount >= 0) ? Math.abs(b.amount) - Math.abs(a.amount) : a.amount >= 0 ? -1 : 1);
    const dayEvents: ForecastEvent[] = [];
    let net = 0;
    for (const e of todays) {
      for (const leg of e.legs) {
        if (leg.accountId) byAccount[leg.accountId] = round2((byAccount[leg.accountId] ?? 0) + leg.amount);
        else unassigned = round2(unassigned + leg.amount);
      }
      if (e.transferInfo?.inTransitDelta) {
        inTransit = round2(Math.max(0, safeAdd(inTransit, e.transferInfo.inTransitDelta)));
      }
      if (e.transferInfo?.feeAmount) {
        transferFees = round2(safeAdd(transferFees, e.transferInfo.feeAmount));
      }
      total = round2(total + e.amount);
      net = safeAdd(net, e.amount);
      const full = { ...e, balanceAfter: total };
      dayEvents.push(full);
      events.push(full);
    }
    if (reserveReleaseByDate.has(date)) {
      activeReservedCash = round2(Math.max(0, activeReservedCash - reserveReleaseByDate.get(date)!));
    }
    const dayCash = round2(total - valuation);
    days.push({
      date, total, byAccount: { ...byAccount }, net: round2(net), events: dayEvents,
      unassigned, valuation, accruedInterest, marketValuation, cash: dayCash,
      ...(activeReservedCash > 0 || reserveSummary.totalAllocated > 0 ? {
        reservedCash: activeReservedCash,
        discretionaryCash: round2(safeAdd(dayCash, -activeReservedCash)),
      } : {}),
      ...(inTransit > 0 ? { inTransit } : {}),
    });
  }
  return {
    start, startByAccount, days, events, excludedOverdueOccurrences, overdueGoals, excludedGoals,
    unassigned, valuation, accruedInterest, marketValuation,
    ...(reserveSummary.totalAllocated > 0 ? { reservedCash: reserveSummary.totalAllocated } : {}),
    reserveSummary,
    ...(initialInTransit > 0 ? { inTransitStart: initialInTransit } : {}),
    ...(inTransit > 0 ? { inTransitEnd: inTransit } : {}),
    ...(transferFees > 0 ? { transferFees } : {}),
    ...(missingCommitmentAccounts.size ? { missingCommitmentAccountIds: [...missingCommitmentAccounts].sort() } : {}), ...(endStr > capStr ? { truncatedAt: capStr } : {}),
  };
};

// ---------------------------------------------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------------------------------------------

export interface LowPoint { label: string; from: string; to: string; value: number; date: string }

/** The lowest end-of-day total over the horizon. */
const cashOf = (d: Pick<ForecastDay, 'total'> & { cash?: number }) => d.cash ?? d.total;
export const lowestPoint = (days: (Pick<ForecastDay, 'date' | 'total'> & { cash?: number })[]): { value: number; date: string } | null =>
  days.length ? days.reduce((min, d) => (cashOf(d) < min.value ? { value: cashOf(d), date: d.date } : min), { value: cashOf(days[0]), date: days[0].date }) : null;

/**
 * The real minimum of each period (E-05): this month, the next 3 months, 6 months and 12 months after it. A period
 * past the horizon is left out.
 */
export const lowestPoints = (days: ForecastDay[], today: Date): LowPoint[] => {
  const y = today.getFullYear();
  const m = today.getMonth();
  const periods = [
    { label: 'This month', from: new Date(y, m, 1), to: new Date(y, m + 1, 0) },
    { label: 'Next 3 months', from: new Date(y, m + 1, 1), to: new Date(y, m + 4, 0) },
    { label: 'Next 6 months', from: new Date(y, m + 1, 1), to: new Date(y, m + 7, 0) },
    { label: 'Next 12 months', from: new Date(y, m + 1, 1), to: new Date(y, m + 13, 0) },
  ];
  const last = days[days.length - 1]?.date ?? '';
  const out: LowPoint[] = [];
  for (const p of periods) {
    const from = iso(p.from);
    const to = iso(p.to);
    if (from > last) continue;
    const inside = days.filter(d => d.date >= from && d.date <= to);
    const low = lowestPoint(inside);
    if (low) out.push({ label: p.label, from, to, ...low });
  }
  return out;
};

export interface Driver { key: string; label: string; kind: EventKind; total: number; count: number }

/** What moves the line (N1): series summed over the horizon, the `limit` largest by size, the rest as Other. */
export const drivers = (events: ForecastEvent[], limit = 6): Driver[] => {
  const map = new Map<string, Driver>();
  for (const e of events) {
    if (Math.abs(e.amount) < 0.005) continue;
    const d = map.get(e.seriesKey) ?? { key: e.seriesKey, label: e.description.replace(/ \(contribution\)$/, '').replace(/\s*#\d+.*$/, ''), kind: e.kind, total: 0, count: 0 };
    d.total = round2(d.total + e.amount);
    d.count += 1;
    map.set(e.seriesKey, d);
  }
  const sorted = [...map.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit);
  return [...sorted.slice(0, limit), { key: 'other', label: 'Other', kind: 'recurring', total: round2(rest.reduce((s, d) => s + d.total, 0)), count: rest.reduce((s, d) => s + d.count, 0) }];
};

/** Days whose end-of-day total is below `cushion` (N2). */
export const daysBelow = (days: ForecastDay[], cushion: number) => {
  const below = days.filter(d => cashOf(d) < cushion);
  return { count: below.length, first: below[0]?.date ?? null };
};

/** The first income after `date` (for "2 days before Salary"). */
export const nextIncomeAfter = (events: ForecastEvent[], date: string) => events.find(e => e.date > date && e.amount > 0 && e.kind !== 'goal');

export interface ChartPoint { date: Date; iso: string; balance: number; scenario?: number }

/**
 * History (solid) then projection (dashed from `todayIndex`) as one series, so the line meets itself at today.
 * `history` is per day before today; the projection's days follow.
 */
export const chartSeries = (history: { date: string; value: number }[], projection: Projection, scenario?: Projection): { points: ChartPoint[]; todayIndex: number } => {
  const todayStr = projection.days[0]?.date ?? '';
  const past = history.filter(h => h.date < todayStr).map(h => ({ date: parseLocalDate(h.date), iso: h.date, balance: round2(h.value) }));
  const ahead = projection.days.map((d, i) => ({
    date: parseLocalDate(d.date), iso: d.date, balance: d.total,
    ...(scenario ? { scenario: scenario.days[i]?.total } : {}),
  }));
  return { points: [...past, ...ahead], todayIndex: past.length };
};

/** Sums per-account histories (already in the display currency) into one series by date. */
export const sumHistories = (histories: { date: string; value: number }[][]): { date: string; value: number }[] => {
  const map = new Map<string, number>();
  for (const h of histories) for (const p of h) map.set(p.date, safeAdd(map.get(p.date) ?? 0, p.value));
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, value]) => ({ date, value: round2(value) }));
};

// ---------------------------------------------------------------------------------------------------------------
// The Forecast page (D-010, D-090)
// ---------------------------------------------------------------------------------------------------------------

export type ForecastRange = '30' | '60' | '90' | '6M' | 'EOY' | '1Y';
export const FORECAST_RANGES: { id: ForecastRange; label: string }[] = [
  { id: '30', label: '30 days' },
  { id: '60', label: '60 days' },
  { id: '90', label: '90 days' },
  { id: '6M', label: '6 months' },
  { id: 'EOY', label: 'End of year' },
  { id: '1Y', label: '1 year' },
];

/** The saved default period, as one of the ranges. */
export const rangeFromDuration = (duration?: string): ForecastRange => (duration === '3M' ? '90' : duration === '6M' || duration === 'EOY' ? duration : '1Y');

export const rangeEnd = (range: ForecastRange, today: Date): Date => {
  if (range === '30' || range === '60' || range === '90') return addDays(today, Number(range));
  return horizonEnd(range, today);
};

const WEEK_DAYS = 7;
/** Past this many days, bubbles group by week so they stay readable. */
export const WEEKLY_AFTER_DAYS = 100;

export type BubbleLane = 'in' | 'out' | 'fixed';

export interface Bubble {
  key: string;
  /** The day it sits on: its own, or the first of its week when grouped. */
  date: string;
  lane: BubbleLane;
  /** Size, always positive. */
  amount: number;
  label: string;
  events: ForecastEvent[];
  /** Only a single bill or recurring item can be dragged. Payments from accounts are fixed. */
  isMovable: boolean;
}

const canMove = (event: ForecastEvent) => (event.kind === 'recurring' || event.kind === 'bill') && !event.occurrence?.isReadOnly;
const canSuggestMove = (event: ForecastEvent) => canMove(event) &&
  !event.occurrence?.bill?.fixedPaymentDate && !event.occurrence?.series?.fixedPaymentDate;

const laneOf = (event: ForecastEvent): BubbleLane => {
  if (event.kind !== 'recurring' && event.kind !== 'bill') return 'fixed';
  return event.amount > 0 ? 'in' : 'out';
};

/** Every event in the range as a bubble, or one per lane and week on the long ranges. */
export const forecastBubbles = (events: ForecastEvent[], weekly: boolean, today: Date): Bubble[] => {
  const moving = events.filter(event => Math.abs(event.amount) >= 0.005);
  if (!weekly) {
    return moving.map(event => ({ key: event.key, date: event.date, lane: laneOf(event), amount: Math.abs(event.amount), label: event.description, events: [event], isMovable: canMove(event) }));
  }
  const weeks = new Map<string, Bubble>();
  const todayMs = today.getTime();
  for (const event of moving) {
    const offset = Math.floor((parseLocalDate(event.date).getTime() - todayMs) / (WEEK_DAYS * 86400000));
    const date = iso(addDays(today, offset * WEEK_DAYS));
    const lane = laneOf(event);
    const key = `${lane}|${date}`;
    const bubble = weeks.get(key) ?? { key, date, lane, amount: 0, label: '', events: [], isMovable: false };
    bubble.amount = round2(bubble.amount + Math.abs(event.amount));
    bubble.events.push(event);
    bubble.label = bubble.events.length === 1 ? event.description : `${bubble.events.length} items`;
    weeks.set(key, bubble);
  }
  return [...weeks.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
};

export interface HorizonSummary { possibleIntradayLow: { value: number; date: string } | null; today: number; expectedIn: number; goingOut: number; end: number; lowest: { value: number; date: string } | null; below: { count: number; first: string | null } }

export const horizonSummary = (projection: Projection, cushion: number): HorizonSummary => {
  const expectedIn = projection.events.reduce((sum, event) => (event.amount > 0 ? safeAdd(sum, event.amount) : sum), 0);
  const goingOut = projection.events.reduce((sum, event) => (event.amount < 0 ? safeAdd(sum, event.amount) : sum), 0);
  let possibleIntradayLow: HorizonSummary['possibleIntradayLow'] = null;
  for (const day of projection.days) {
    if (!day.events.some(event => event.amount < 0)) continue;
    const incoming = day.events.reduce((sum, event) => safeAdd(sum, Math.max(0, event.amount)), 0);
    if (!incoming) continue;
    const value = round2(safeAdd(day.cash ?? day.total, -incoming));
    if (!possibleIntradayLow || value < possibleIntradayLow.value) possibleIntradayLow = { date: day.date, value };
  }
  return {
    today: projection.start,
    expectedIn,
    goingOut,
    end: projection.days[projection.days.length - 1]?.total ?? projection.start,
    lowest: lowestPoint(projection.days),
    possibleIntradayLow,
    below: daysBelow(projection.days, cushion),
  };
};

/** The biggest movements ahead, largest first. */
export const biggestAhead = (events: ForecastEvent[], limit = 8) =>
  [...events].filter(event => Math.abs(event.amount) >= 0.005).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, limit);

export interface MoveSuggestion { event: ForecastEvent; toDate: string }

/**
 * When the line dips under the buffer: the largest movable payment in the two weeks up to the dip, and the day
 * after the next income, which is where moving it would help most.
 */
export const moveSuggestion = (projection: Projection, cushion: number): MoveSuggestion | null => {
  const { first } = daysBelow(projection.days, cushion);
  if (!first) return null;
  const income = nextIncomeAfter(projection.events, first);
  if (!income) return null;
  const earliest = iso(addDays(parseLocalDate(first), -14));
  const candidates = projection.events
    .filter(event => event.amount < 0 && canSuggestMove(event) && event.date >= earliest && event.date <= first)
    .sort((a, b) => a.amount - b.amount);
  return candidates[0] ? { event: candidates[0], toDate: iso(addDays(parseLocalDate(income.date), 1)) } : null;
};

export interface BufferSuggestion {
  id: string;
  /** Move a bill or recurring payment past the next income, or stop a goal's contributions counting. */
  action: 'move' | 'pause-goal';
  event: ForecastEvent;
  toDate?: string;
  goalId?: string;
  /** 0 goals and one-time bills, 1 recurring payments, 2 anything that looks like a tax. Lower is suggested first. */
  tier: 0 | 1 | 2;
  /** What it frees before the dip, positive. */
  frees: number;
}

const isTaxEvent = (event: ForecastEvent) => /\btax\b/i.test(event.description);
/** Tax instalments made from a warrant aren't saved as bills, so they can't be moved from here. */
export const isDerivedBill = (event: ForecastEvent) => !!event.occurrence?.bill?.id?.startsWith('warrant-tax-');

/**
 * Ways to stay above the buffer, best first: goals and one-time bills, then recurring payments, then taxes. Within a
 * group, the one that frees the most comes first. One per goal or series, at most `limit`.
 */
export const bufferSuggestions = (projection: Projection, cushion: number, limit = 4): BufferSuggestion[] => {
  const { first } = daysBelow(projection.days, cushion);
  if (!first) return [];
  const income = nextIncomeAfter(projection.events, first);
  const earliest = iso(addDays(parseLocalDate(first), -21));
  const found = new Map<string, BufferSuggestion>();

  for (const event of projection.events) {
    if (event.amount >= 0 || event.date > first) continue;
    if (event.kind === 'goal' && event.goalId) {
      const id = `goal:${event.goalId}`;
      const frees = (found.get(id)?.frees ?? 0) + Math.abs(event.amount);
      found.set(id, { id, action: 'pause-goal', event: found.get(id)?.event ?? event, goalId: event.goalId, tier: 0, frees });
    } else if (income && canSuggestMove(event) && event.date >= earliest && !isDerivedBill(event)) {
      const id = `move:${event.seriesKey}`;
      const frees = Math.abs(event.amount);
      if (frees <= (found.get(id)?.frees ?? 0)) continue;
      const tier = isTaxEvent(event) ? 2 : event.kind === 'bill' ? 0 : 1;
      found.set(id, { id, action: 'move', event, toDate: iso(addDays(parseLocalDate(income.date), 1)), tier, frees });
    }
  }
  return [...found.values()].sort((a, b) => a.tier - b.tier || b.frees - a.frees).slice(0, limit);
};

export interface TransferSuggestion {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  byDate: string;
  lowestBalance: number;
  surplusAfter: number;
  partialRelief?: boolean;
  shortfallRemaining?: number;
}

const isCashAccount = (a: Account) => a.type === 'Checking' || a.type === 'Savings';

export interface TransferSuggestionOptions {
  protectedReserves?: Record<string, number>;
  globalCushion?: number;
}

/**
 * Jointly simulates donor/recipient transfers across all horizon days so competing recipients can never
 * reuse the same donor cash (PLN-12, A47). Respects protected account reserves and checks donor minima
 * chronologically; marks partial relief when donor surplus is smaller than total need.
 */
export const transferSuggestions = (
  projection: Projection,
  accounts: Account[],
  limit = 3,
  options?: TransferSuggestionOptions,
): TransferSuggestion[] => {
  const cash = accounts.filter(isCashAccount);
  if (cash.length < 2 || projection.days.length === 0) return [];

  const protectedByAccount = new Map<string, number>();
  for (const a of cash) {
    const res = options?.protectedReserves?.[a.id] ?? projection.reserveSummary?.byAccount.find(r => r.accountId === a.id)?.allocated ?? 0;
    protectedByAccount.set(a.id, round2(Math.max(0, res)));
  }

  // Track live daily balances per cash account as accepted transfers mutate donor/recipient trajectories.
  const simBalances = new Map<string, number[]>();
  for (const a of cash) {
    simBalances.set(a.id, projection.days.map(d => round2(d.byAccount[a.id] ?? 0)));
  }

  const deficitRecipients = cash
    .map(recipient => {
      const series = simBalances.get(recipient.id)!;
      const firstNegIdx = series.findIndex(v => v < -0.005);
      const minVal = Math.min(...series);
      return { recipient, firstNegIdx, minVal };
    })
    .filter(item => item.firstNegIdx >= 0 && Math.abs(item.minVal) >= 1)
    .sort((a, b) => a.firstNegIdx - b.firstNegIdx || a.minVal - b.minVal);

  const out: TransferSuggestion[] = [];

  for (const { recipient } of deficitRecipients) {
    if (out.length >= limit) break;
    const recSeries = simBalances.get(recipient.id)!;
    const firstNegIdx = recSeries.findIndex(v => v < -0.005);
    if (firstNegIdx < 0) continue;
    const minRecipient = round2(Math.min(...recSeries));
    let remainingNeed = round2(Math.abs(minRecipient));
    if (remainingNeed < 1) continue;
    const byDate = projection.days[firstNegIdx].date;

    while (remainingNeed >= 1 && out.length < limit) {
      let bestDonor: Account | undefined;
      let bestAvailable = 0;

      for (const donor of cash) {
        if (donor.id === recipient.id) continue;
        const donorSeries = simBalances.get(donor.id)!;
        const donorMinFromDate = Math.min(...donorSeries.slice(firstNegIdx));
        const donorGlobalMin = Math.min(...donorSeries);
        const usableMin = Math.min(donorMinFromDate, donorGlobalMin);
        const freeSurplus = round2(Math.max(0, usableMin - (protectedByAccount.get(donor.id) ?? 0)));
        if (freeSurplus > bestAvailable) {
          bestDonor = donor;
          bestAvailable = freeSurplus;
        }
      }

      if (!bestDonor || bestAvailable < 1) break;
      const amount = round2(Math.min(remainingNeed, bestAvailable));
      const donorSeries = simBalances.get(bestDonor.id)!;
      for (let i = firstNegIdx; i < donorSeries.length; i += 1) {
        donorSeries[i] = round2(safeAdd(donorSeries[i], -amount));
        recSeries[i] = round2(safeAdd(recSeries[i], amount));
      }
      const nextRemaining = round2(Math.max(0, remainingNeed - amount));
      out.push({
        id: `transfer:${bestDonor.id}:${recipient.id}:${byDate}`,
        fromAccountId: bestDonor.id,
        toAccountId: recipient.id,
        amount,
        byDate,
        lowestBalance: minRecipient,
        surplusAfter: round2(bestAvailable - amount),
        ...(nextRemaining >= 1 ? { partialRelief: true, shortfallRemaining: nextRemaining } : {}),
      });
      remainingNeed = nextRemaining;
    }
  }

  return out;
};

/** Identifies fixed or contractual outflows blocking automatic rescheduling before a low-balance dip (PLN-13, A48). */
export const blockedContractualMoves = (projection: Projection, cushion: number): ForecastEvent[] => {
  const { first } = daysBelow(projection.days, cushion);
  if (!first) return [];
  const earliest = iso(addDays(parseLocalDate(first), -21));
  return projection.events.filter(event =>
    event.amount < 0
    && event.date >= earliest
    && event.date <= first
    && !canSuggestMove(event)
    && event.kind !== 'goal',
  );
};

export const isOpenPaymentTermStatus = (status: PaymentTermStatus | undefined): boolean =>
  status === 'pending' || status === 'partial' || status === undefined;

export const isArchivedPaymentTermStatus = (status: PaymentTermStatus | undefined): boolean =>
  status === 'expired' || status === 'withheld' || status === 'cancelled' || status === 'waived';

export const billStatusToPaymentTermStatus = (status: BillPaymentStatus): PaymentTermStatus => {
  switch (status) {
    case 'paid': return 'paid';
    case 'partial': return 'partial';
    case 'withheld': return 'withheld';
    case 'expired': return 'expired';
    case 'cancelled': return 'cancelled';
    case 'waived': return 'waived';
    case 'unpaid':
    default:
      return 'pending';
  }
};

export const paymentTermStatusToBillStatus = (status: PaymentTermStatus): BillPaymentStatus => {
  switch (status) {
    case 'paid': return 'paid';
    case 'partial': return 'partial';
    case 'withheld': return 'withheld';
    case 'expired': return 'expired';
    case 'cancelled': return 'cancelled';
    case 'waived': return 'waived';
    case 'pending':
    default:
      return 'unpaid';
  }
};

/**
 * Stable warrant tax account ownership (AUD-003): never depends on which accounts are selected
 * in a Forecast filter. Uses installment account -> warrant tax account -> primary open account -> open Checking -> first account.
 */
export const resolveWarrantTaxAccountId = (
  tp: Pick<PaymentTerm, 'accountId'>,
  warrant: Pick<Warrant, 'taxAccountId'>,
  accounts: Account[],
): string => {
  if (tp.accountId) return tp.accountId;
  if (warrant.taxAccountId) return warrant.taxAccountId;
  return accounts.find(a => a.isPrimary && a.status !== 'closed')?.id
    || accounts.find(a => a.type === 'Checking' && a.status !== 'closed')?.id
    || accounts.find(a => a.status !== 'closed')?.id
    || accounts[0]?.id
    || '';
};

/** New instalments use their chosen account's currency. A legacy term requires explicit confirmation. */
export const warrantTaxTermsForSave = (
  terms: PaymentTerm[], existingIds: readonly string[], accounts: Account[], taxAccountId?: string,
): PaymentTerm[] => {
  const existing = new Set(existingIds);
  const currencies = new Map(accounts.map(account => [account.id, account.currency]));
  return terms.map(term => {
    const accountId = term.accountId || taxAccountId;
    const currency = term.currency ?? (accountId && !existing.has(term.id) ? currencies.get(accountId) : undefined);
    return { ...term, accountId, ...(currency ? { currency } : {}) };
  });
};

export function warrantTaxScheduleTotals(terms: Pick<PaymentTerm, 'amount' | 'currency'>[], taxAmount: number, taxCurrency?: Currency) {
  const totals = new Map<Currency, number>();
  let unverifiedCount = 0;
  for (const term of terms) {
    if (!term.currency) {
      unverifiedCount++;
      continue;
    }
    totals.set(term.currency, safeAdd(totals.get(term.currency) ?? 0, term.amount));
  }
  const subtotals = [...totals].sort(([a], [b]) => a.localeCompare(b));
  const comparable = taxCurrency && !unverifiedCount && [...totals.keys()].every(currency => currency === taxCurrency);
  return { subtotals, unverifiedCount, remaining: comparable ? round2(safeAdd(taxAmount, -(totals.get(taxCurrency) ?? 0))) : undefined };
}

const warrantTaxDenomination = (tp: PaymentTerm, warrant: Warrant, accounts: Account[]) => {
  const accountId = resolveWarrantTaxAccountId(tp, warrant, accounts);
  const currency = tp.currency ?? accounts.find(account => account.id === accountId)?.currency ?? getMainCurrency();
  return { accountId, currency, ...(!tp.currency ? { currencyUnverified: true } : {}) };
};

/**
 * Pure state transition for saving a derived `warrant-tax-<warrantId>-<termId>` bill (FIX-003).
 * Preserves terminal resolution statuses (`paid`, `withheld`, `expired`, `cancelled`) and `partial`.
 */
export const applyWarrantTaxBillUpdate = (
  warrants: Warrant[],
  billData: Omit<BillPayment, 'id'> & { id: string },
  resolvedDateFallback?: string,
): Warrant[] => {
  const billId = billData.id;
  if (!billId.startsWith('warrant-tax-')) return warrants;
  const nextStatus = billStatusToPaymentTermStatus(billData.status);
  const isTerminal = nextStatus === 'paid' || isArchivedPaymentTermStatus(nextStatus);

  return warrants.map(w => {
    const prefix = `warrant-tax-${w.id}-`;
    if (!billId.startsWith(prefix)) return w;
    const termId = billId.slice(prefix.length);
    const nextTaxPayments = (w.taxPayments || []).map(tp => {
      if (tp.id !== termId) return tp;
      const resolvedDate = isTerminal
        ? (billData.resolvedDate || tp.resolvedDate || resolvedDateFallback)
        : undefined;
      const paidAmount = nextStatus === 'partial'
        ? (billData.paidAmount ?? tp.paidAmount ?? 0)
        : nextStatus === 'paid'
          ? tp.amount
          : undefined;
      return {
        ...tp,
        accountId: billData.accountId || tp.accountId,
        dueDate: billData.dueDate || tp.dueDate,
        amount: nextStatus === 'partial' ? tp.amount : Math.abs(billData.amount),
        paidAmount,
        status: nextStatus,
        resolvedDate,
        linkedTransactionId: 'linkedTransactionId' in billData
          ? billData.linkedTransactionId : nextStatus === 'pending' ? undefined : tp.linkedTransactionId,
        linkedTransactionIds: 'linkedTransactionIds' in billData
          ? billData.linkedTransactionIds : nextStatus === 'pending' ? undefined : tp.linkedTransactionIds,
        reopeningReason: nextStatus === 'paid' ? undefined : 'reopeningReason' in billData ? billData.reopeningReason : tp.reopeningReason,
      };
    });
    return { ...w, taxPayments: nextTaxPayments };
  });
};

/**
 * Open warrant tax instalments (`pending` for full amount, `partial` for remaining balance) AND
 * transaction-backed `paid` instalments (with `linkedTransactionId`) so live reconciliation can
 * validate linked transactions when edited or deleted (REVIEW-004).
 * Manual terminal statuses (`withheld`, `expired`, `cancelled`, or `paid` with no linked tx) never regenerate.
 */
export const warrantTaxBills = (warrants: Warrant[], _selected: Account[], accounts: Account[]): BillPayment[] => {
  return warrants.flatMap(w =>
    (w.taxPayments || [])
      .filter(tp => (isOpenPaymentTermStatus(tp.status) || (tp.status === 'paid' && billLinkIds(tp).length > 0)) && tp.amount > 0 && tp.dueDate)
      .flatMap(tp => {
        const hasTxLink = billLinkIds(tp).length > 0;
        const fullAmount = round2(Math.abs(tp.amount));
        // When transaction-backed, pass the full amount + linkedTransactionId so `buildOccurrences`
        // validates the live transaction amount (reopening or reducing cleanly if edited/deleted).
        const amount = hasTxLink
          ? fullAmount
          : tp.status === 'partial'
            ? round2(Math.max(0, tp.amount - (tp.paidAmount ?? 0)))
            : fullAmount;
        if (amount <= 0.005) return [];
        return [{
          id: `warrant-tax-${w.id}-${tp.id}`,
          description: `${w.name || w.isin} tax instalment`,
          amount: -amount,
          paidAmount: hasTxLink ? tp.paidAmount : undefined,
          type: 'payment' as const,
          dueDate: tp.dueDate,
          status: paymentTermStatusToBillStatus(tp.status ?? 'pending'),
          resolvedDate: tp.resolvedDate,
          linkedTransactionId: tp.linkedTransactionId,
          linkedTransactionIds: tp.linkedTransactionIds,
          reopeningReason: tp.reopeningReason,
          ...warrantTaxDenomination(tp, w, accounts),
          warrantId: w.id,
        }];
      })
  );
};

/**
 * Keeps transaction-backed Bills and Warrant Tax Payments consistent when Ledger transactions are
 * edited or deleted (REVIEW-004):
 * - Deleting a linked transaction clears `linkedTransactionId`, `paidAmount`, `resolvedDate` and reopens `paid`/`partial` obligations.
 * - Editing a linked transaction validates account, currency, direction, classification, reversal/pending status, and amount:
 *   - Reduced amount -> transitions `paid` to `partial` with `paidAmount = editedAmount`.
 *   - Pending, future or reversed entries leave the linked obligation open.
 * - Manual terminal resolutions (`withheld`, `expired`, `cancelled`) are NEVER modified or reopened.
 */
export const reconcileLinkedObligationsOnTxChange = (
  bills: BillPayment[],
  warrants: Warrant[],
  nextTransactions: Transaction[],
  deletedTxIds: readonly string[],
  accounts: Account[] = [],
  today: Date = new Date(),
  loanOverrides: OccurrenceInput['loanPaymentOverrides'] = {},
): { bills: BillPayment[]; warrants: Warrant[]; billsChanged: boolean; warrantsChanged: boolean } => {
  const active = (b: BillPayment) => billLinkIds(b).length > 0 && !isArchivedPaymentTermStatus(billStatusToPaymentTermStatus(b.status));
  const linked = mergeWarrantTaxBills(bills, warrants, accounts, accounts).filter(active);
  if (!linked.length) return { bills, warrants, billsChanged: false, warrantsChanged: false };
  const deleted = new Set(deletedTxIds);
  const transactions = nextTransactions.filter(tx => !deleted.has(tx.id));
  const byId = new Map(transactions.map(tx => [tx.id, tx]));
  const occurrences = linked.map(bill => ({
    ...bill, sourceId: bill.id, key: bill.id, date: bill.dueDate, originalDate: bill.dueDate, bill, status: undefined,
  }));
  const loan = collectAllocatedLoanTransactions(accounts, transactions, loanOverrides, today);
  const card = collectCreditCardAllocations(accounts, transactions, today, convertCurrency);
  const { allocations } = matchPaidDetailed(occurrences, transactions.filter(tx => tx.date.slice(0, 10) <= iso(today)), new Map(), {
    explicitBillsOnly: true,
    preAllocatedTxIds: new Set([...loan.allocatedTxIds, ...card.allocatedTxIds]),
    preAllocatedTransferIds: new Set([...loan.allocatedTransferIds, ...card.allocatedTransferIds]),
  });
  const reversed = collectReversedTransactionIds(transactions);
  const updates = new Map<BillPayment, BillPayment>();
  const termUpdates = new Map<string, BillPayment>();
  const stored = new Set(bills);
  for (const bill of linked) {
    // Deleted payments drop out of the links; the rest keep settling (P2-03 multiple payments).
    const links = billLinkIds(bill);
    const kept = links.filter(id => byId.has(id));
    const tx = byId.get(kept.at(-1) ?? '');
    const allocation = allocations.get(bill.id);
    const status = allocation?.status ?? 'unpaid';
    const paidAmount = status === 'partial' ? allocation!.allocatedAmount : undefined;
    const resolvedDate = status === 'paid' ? bill.resolvedDate || tx?.date.slice(0, 10) : undefined;
    // Keep an existing link across pending/future states so it can book later.
    if (status !== bill.status || paidAmount !== bill.paidAmount || resolvedDate !== bill.resolvedDate || kept.length !== links.length) {
      const { linkedTransactionIds: _previous, ...rest } = bill;
      const updated: BillPayment = { ...rest, status, paidAmount, resolvedDate, linkedTransactionId: kept[0], ...(kept.length > 1 ? { linkedTransactionIds: kept.slice(1) } : {}) };
      const previousPaid = bill.status === 'paid' ? Math.abs(bill.amount) : bill.paidAmount ?? 0;
      if (status === 'paid') updated.reopeningReason = undefined;
      else if ((allocation?.allocatedAmount ?? 0) < previousPaid) {
        if (links.some(id => deleted.has(id))) updated.reopeningReason = 'deleted';
        else if (links.some(id => reversed.has(id) || byId.get(id)?.isReversed)) updated.reopeningReason = 'reversed';
        else updated.reopeningReason = 'coverage-reduced';
      }
      if (stored.has(bill)) updates.set(bill, updated);
      else termUpdates.set(bill.id, updated);
    }
  }
  const nextBills = bills.map(b => updates.get(b) ?? b);
  const nextWarrants = warrants.map(w => {
    if (!w.taxPayments?.some(t => termUpdates.has(`warrant-tax-${w.id}-${t.id}`))) return w;
    return { ...w, taxPayments: w.taxPayments.map(t => {
      const b = termUpdates.get(`warrant-tax-${w.id}-${t.id}`);
      return b ? { ...t, status: billStatusToPaymentTermStatus(b.status), paidAmount: b.paidAmount, resolvedDate: b.resolvedDate, linkedTransactionId: b.linkedTransactionId, linkedTransactionIds: b.linkedTransactionIds, reopeningReason: b.reopeningReason } : t;
    }) };
  });
  return { bills: nextBills, warrants: nextWarrants, billsChanged: nextBills.some((b, i) => b !== bills[i]), warrantsChanged: nextWarrants.some((w, i) => w !== warrants[i]) };
};

/**
 * Archived/resolved warrant tax instalments (`expired`, `withheld`, `cancelled`) for Archive inspection & restore (AUD-011).
 */
export const archivedWarrantTaxBills = (warrants: Warrant[], accounts: Account[]): BillPayment[] => {
  return warrants.flatMap(w =>
    (w.taxPayments || [])
      .filter(tp => isArchivedPaymentTermStatus(tp.status) && tp.amount > 0 && tp.dueDate)
      .map(tp => ({
        id: `warrant-tax-${w.id}-${tp.id}`,
        description: `${w.name || w.isin} tax instalment`,
        amount: -round2(Math.abs(tp.amount)),
        type: 'payment' as const,
        dueDate: tp.dueDate,
        status: paymentTermStatusToBillStatus(tp.status),
        resolvedDate: tp.resolvedDate,
        linkedTransactionId: tp.linkedTransactionId,
        linkedTransactionIds: tp.linkedTransactionIds,
        ...warrantTaxDenomination(tp, w, accounts),
        warrantId: w.id,
      }))
  );
};

/**
 * Combines saved bills with derived pending warrant tax bills while stripping any legacy/stale warrant-linked bills
 * for existing warrants so tax instalments are never double-counted or reverted to a default account.
 */
export const mergeWarrantTaxBills = (
  bills: BillPayment[],
  warrants: Warrant[],
  selected: Account[],
  accounts: Account[],
): BillPayment[] => {
  const matches = warrantMatching.warrantBillMatches(bills, warrants, getMainCurrency(), resolveWarrantTaxAccountId({}, {}, accounts));
  const filteredBills = bills.filter(b => !matches.get(b)?.term);
  return [...filteredBills, ...warrantTaxBills(warrants, selected, accounts)];
};

export type ForecastData = Pick<OccurrenceInput, 'recurring' | 'overrides' | 'bills' | 'invoices' | 'categories' | 'accounts' | 'transactions' | 'loanPaymentOverrides'>;

export interface ForecastOptions {
  overduePolicy?: OverduePolicy;
  overdueLookbackDays?: number;
  goalOrder?: readonly string[];
  globalCushion?: number;
  cushionPolicy?: ReserveCushionPolicy;
  suppressDebtAccountIds?: readonly string[];
}

/** The one way a forecast is worked out from saved data, so Overview and Forecast can't disagree. */
export const forecastFromData = (
  data: ForecastData,
  selected: Account[],
  goals: FinancialGoal[],
  activeGoalIds: string[],
  today: Date,
  end: Date,
  convert: Converter,
  assumptions?: Assumptions,
  options?: ForecastOptions,
): Projection => {
  const todayStr = iso(today);
  const endStr = iso(end);
  const allTransactions = data.transactions ?? [];
  const splitParentIds = collectSplitParentIds(allTransactions);
  const startBalances: Record<string, number> = {};
  for (const account of selected) {
    const actualNative = asOfAccountBalance(account, allTransactions, todayStr, undefined, splitParentIds);
    startBalances[account.id] = round2(convert(actualNative, account.currency));
  }
  const futureTransactions = confirmedFutureTransactions(allTransactions, todayStr, undefined, splitParentIds);
  const settlementThrough = futureTransactions.at(-1)?.date.slice(0, 10) ?? todayStr;
  // Include all competitors for a confirmed payment before clipping displayed events.
  let matchEnd = endStr;
  for (const tx of futureTransactions) {
    const nearDate = iso(addDays(parseLocalDate(tx.date), 7));
    if (nearDate > matchEnd) matchEnd = nearDate;
    if (tx.recurringOccurrenceDate && tx.recurringOccurrenceDate > matchEnd) matchEnd = tx.recurringOccurrenceDate;
  }
  for (const bill of data.bills) {
    if (bill.linkedTransactionId && bill.dueDate > matchEnd) matchEnd = bill.dueDate;
  }
  const overdueDays = options?.overduePolicy === 'all' ? 3650 : (options?.overdueLookbackDays ?? OVERDUE_DAYS);
  const schedule = buildOccurrencesWithClaims({ ...data, from: today, to: parseLocalDate(matchEnd), today, overdueDays, settlementThrough });
  const projection = projectBalances({
    accounts: selected,
    allAccounts: data.accounts,
    knownAccountIds: new Set(data.accounts.map(account => account.id)),
    startBalances,
    occurrences: schedule.occurrences,
    futureTransactions,
    allTransactions,
    goals: goalsWithBookedProgress(goals, data.accounts, allTransactions, data.bills, data.invoices ?? [], todayStr, schedule.usedTxIds),
    activeGoalIds,
    goalOverrides: data.overrides,
    today,
    end,
    convert,
    assumptions,
    overduePolicy: options?.overduePolicy,
    overdueLookbackDays: options?.overdueLookbackDays,
    goalOrder: options?.goalOrder,
    globalCushion: options?.globalCushion,
    cushionPolicy: options?.cushionPolicy,
    suppressDebtAccountIds: options?.suppressDebtAccountIds,
  });
  projection.goalReceiptClaims = schedule.usedTxIds;
  const selectedIds = new Set(selected.map(account => account.id));
  const pending = allTransactions.filter(tx => tx.isPending && selectedIds.has(tx.accountId)
    && tx.date.slice(0, 10) <= (projection.truncatedAt ?? endStr)
    && !isRestatedForBalance({ ...tx, isPending: false }, splitParentIds));
  if (pending.length) {
    const reversedIds = collectReversedTransactionIds(allTransactions);
    projection.pendingLedger = pending.filter(tx => !reversedIds.has(tx.id))
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }
  return projection;
};

/**
 * One account's forecast in its own currency, for the account page. It starts from `startBalance`, the balance the
 * page shows for today, and counts only what lands on this account, so a bill with no account doesn't move it.
 */
export const accountForecast = (data: ForecastData, account: Account, startBalance: number, goals: FinancialGoal[], activeGoalIds: string[], today: Date, end: Date, rates?: Record<string, number>): { date: string; value: number }[] => {
  const projection = forecastFromData(data, [account], goals, activeGoalIds, today, end, makeConverter(account.currency, rates));
  const shift = startBalance - (projection.startByAccount[account.id] ?? 0);
  return projection.days.map(day => ({ date: day.date, value: round2((day.byAccount[account.id] ?? 0) + shift) }));
};

/** Forecast's default account scope: open primary accounts, else open liquid ones. Calendar uses the same (P2-01). */
export const defaultForecastAccounts = (accounts: Account[]): Account[] => {
  const open = accounts.filter(account => account.status !== 'closed');
  const primaries = open.filter(account => account.isPrimary);
  return primaries.length > 0 ? primaries : open.filter(account => LIQUID_ACCOUNT_TYPES.includes(account.type));
};

/** Untouched scopes follow the current accounts. Explicit choices can include an empty selection. */
export const forecastScopeAccounts = (accounts: Account[], ids?: readonly string[]): Account[] =>
  ids === undefined ? defaultForecastAccounts(accounts) : accounts.filter(account => account.status !== 'closed' && ids.includes(account.id));

/** First visible cash movement for the selected goal in this projection. */
export const nextGoalEvent = (events: ForecastEvent[], goalId: string): ForecastEvent | undefined => {
  let first: ForecastEvent | undefined;
  for (const event of events) {
    if (event.kind === 'goal' && event.goalId === goalId && (!first || event.date < first.date)) first = event;
  }
  return first;
};

export interface ProjectedDay {
  /** Cash at the start and end of the day (D-09: valuation growth excluded). */
  opening: number;
  closing: number;
  /** Gross cash legs: money arriving in and leaving the scope (unassigned legs included), and moves between in-scope accounts. closing − opening = in − out. */
  in: number;
  out: number;
  moved: number;
  /** The projection's events that aren't schedule occurrences: booked future Ledger rows and goal funding. */
  extra: ForecastEvent[];
}

/** One day of a projection, as Calendar shows it beside its own occurrence list (P2-01). Null outside the walk. */
export const projectedDay = (projection: Projection, date: string): ProjectedDay | null => {
  const index = projection.days.findIndex(day => day.date === date);
  return index < 0 ? null : projectedDayAt(projection, index);
};

const projectedDayAt = (projection: Projection, index: number): ProjectedDay => {
  const cash = (day: ForecastDay) => day.cash ?? day.total;
  const day = projection.days[index];
  let cashIn = 0, cashOut = 0, moved = 0;
  for (const event of day.events) {
    // Every leg on an in-scope account and netting to zero: a move inside the scope, not money in or out.
    const internal = event.legs.length > 1 && event.legs.every(leg => leg.accountId) && Math.abs(event.amount) < 0.005;
    for (const leg of event.legs) {
      if (internal) { if (leg.amount > 0) moved = safeAdd(moved, leg.amount); }
      else if (leg.amount > 0) cashIn = safeAdd(cashIn, leg.amount);
      else cashOut = safeAdd(cashOut, -leg.amount);
    }
  }
  return {
    opening: index === 0 ? projection.start : cash(projection.days[index - 1]),
    closing: cash(day),
    in: round2(cashIn), out: round2(cashOut), moved: round2(moved),
    extra: day.events.filter(event => event.kind === 'ledger' || event.kind === 'goal'),
  };
};

/** Calendar chart rows, calculated in one pass from the selected account projection. */
export const projectedCashDays = (projection: Projection, length: number) =>
  projection.days.slice(0, length).map(({ date }, index) => {
    const day = projectedDayAt(projection, index);
    return {
      date, in: day.in, out: day.out, moves: day.moved,
      net: round2(safeAdd(day.in, -day.out)),
      cumulative: round2(safeAdd(day.closing, -projection.start)),
    };
  });

/**
 * Ledger rows dated `date` on the given accounts, for Calendar's actual layer (P2-01). Booked rows follow the balance
 * engine (split children and combined parents are left out, as on the balance). Pending authorizations are listed
 * apart and never count as booked. A split parent's pending children are left out with it.
 */
export interface DayActuals { booked: Transaction[]; pending: Transaction[] }

/** `actualsOnDay` for every date in [from, to], in one pass (for the month grid). */
export const actualsByDay = (transactions: Transaction[], accountIds: ReadonlySet<string>, from: string, to: string): Map<string, DayActuals> => {
  const splitParentIds = collectSplitParentIds(transactions);
  const map = new Map<string, DayActuals>();
  for (const tx of transactions) {
    const date = tx.date.slice(0, 10);
    if (date < from || date > to || !accountIds.has(tx.accountId)) continue;
    const isBooked = !isRestatedForBalance(tx, splitParentIds);
    const isPending = !isBooked && !!tx.isPending && !isRestatedForBalance({ ...tx, isPending: false }, splitParentIds);
    if (!isBooked && !isPending) continue;
    const day = map.get(date) ?? { booked: [], pending: [] };
    (isBooked ? day.booked : day.pending).push(tx);
    map.set(date, day);
  }
  return map;
};

export const actualsOnDay = (transactions: Transaction[], accountIds: ReadonlySet<string>, date: string): DayActuals =>
  actualsByDay(transactions, accountIds, date, date).get(date) ?? { booked: [], pending: [] };

/** Goal names by date, from the projection's own goal events, so Calendar markers match Forecast (PLN-23). */
export const goalEventDays = (projection: Projection): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  for (const event of projection.events) if (event.kind === 'goal') map.set(event.date, [...(map.get(event.date) ?? []), event.description]);
  return map;
};

/** What a draft change does to a projection, before it is saved (P2-02): lowest cash point and closing cash. */
export interface ProjectionImpact {
  lowestBefore: { value: number; date: string } | null;
  lowestAfter: { value: number; date: string } | null;
  endBefore: number;
  endAfter: number;
}

export const projectionImpact = (before: Projection, after: Projection): ProjectionImpact => {
  const end = (p: Projection) => { const last = p.days.at(-1); return last ? (last.cash ?? last.total) : p.start; };
  return { lowestBefore: lowestPoint(before.days), lowestAfter: lowestPoint(after.days), endBefore: end(before), endAfter: end(after) };
};

/** The existing visible movements each edit scope covers, keyed by their original schedule dates. */
export function recurrenceScopeCounts(
  events: readonly { occurrence?: Pick<Occurrence, 'sourceId' | 'originalDate' | 'key'> }[],
  selected: Pick<Occurrence, 'sourceId' | 'originalDate' | 'key'>,
) {
  const matching = events.flatMap(({ occurrence }) => occurrence?.sourceId === selected.sourceId ? [occurrence] : []);
  return {
    single: matching.some(row => row.key === selected.key) ? 1 : 0,
    future: matching.filter(row => row.originalDate >= selected.originalDate).length,
    series: matching.length,
  };
}

/** Compare the series records that Save would produce, without writing either version. */
export const previewSeriesEdit = (
  recurring: RecurringTransaction[],
  draft: Omit<RecurringTransaction, 'id'> & { id?: string },
  ended: RecurringTransaction | null,
  before: Projection,
  project: (records: RecurringTransaction[]) => Projection,
): ProjectionImpact => {
  if (!ended && !draft.id) return projectionImpact(before, before);
  const targetId = ended?.id ?? draft.id;
  const next = recurring.map(series => series.id === targetId ? ended ?? { ...draft, id: series.id } : series);
  if (ended) {
    let previewId = ended.id + ':forecast-draft';
    while (recurring.some(series => series.id === previewId)) previewId += ':draft';
    next.push({ ...draft, id: previewId });
  }
  return projectionImpact(before, project(next));
};

export interface HorizonTile { period: string; lowestBalance: number; date: string }

const TILE_LABELS: Record<string, string> = {
  'This month': 'This Month',
  'Next 3 months': 'Next 3 Months',
  'Next 6 months': 'Next 6 Months',
  'Next 12 months': 'Next Year',
};

/**
 * Overview's tiles: the same periods and lows as Forecast's Low points (D-130), so the two pages always agree. This
 * month runs from today, and the others start on the 1st of next month.
 */
export const horizonTiles = (days: { date: string; total: number }[], today: Date): HorizonTile[] => {
  const todayStr = iso(today);
  const ahead = days.filter(day => day.date >= todayStr) as ForecastDay[];
  return lowestPoints(ahead, today).map(low => ({ period: TILE_LABELS[low.label], lowestBalance: low.value, date: low.date }));
};

export interface AccountingBridge {
  openingTotal: number;
  cashIn: number;
  cashOut: number;
  netCash: number;
  /** Scheduled or confirmed `credited-interest` cash inflows counted inside `cashIn`. */
  creditedInterest: number;
  /** Projected APY accrual on savings/pension accounts (valuation, not liquid cash). */
  accruedInterest: number;
  /** Projected market return on investment accounts (valuation, not liquid cash). */
  marketValuation: number;
  valuation: number;
  unassigned: number;
  /** Transfer reconciliation disclosures across the walk (A43). */
  inTransitStart: number;
  inTransitEnd: number;
  transferFees: number;
  closingCash: number;
  closingTotal: number;
  /** Unused credit card capacity across open cards with a limit, separate from owned cash. */
  availableCredit: number;
  reservedCash: number;
  discretionaryCash: number;
}

/**
 * Separates cash movements, credited interest, accrued APY, market valuation, unassigned exposure,
 * reserved cash, and available credit while preserving `openingTotal + netCash + valuation === closingTotal` (P1-02, D-09, A45).
 */
export const accountingBridge = (
  projection: Projection,
  accounts: Account[],
  reservedCash?: number,
  convert?: Converter,
): AccountingBridge => {
  let cashIn = 0;
  let cashOut = 0;
  let creditedInterest = 0;
  for (const event of projection.events) {
    if (event.amount > 0) {
      cashIn = round2(safeAdd(cashIn, event.amount));
      if (scheduledIncomeDetails(event.occurrence)?.kind === 'credited-interest') {
        creditedInterest = round2(safeAdd(creditedInterest, event.amount));
      }
    } else if (event.amount < 0) {
      cashOut = round2(safeAdd(cashOut, event.amount));
    }
  }
  const netCash = round2(safeAdd(cashIn, cashOut));
  const accruedInterest = round2(projection.accruedInterest ?? 0);
  const marketValuation = round2(projection.marketValuation ?? 0);
  const valuation = round2(projection.valuation ?? safeAdd(accruedInterest, marketValuation));
  const unassigned = round2(projection.unassigned ?? 0);
  const lastDay = projection.days.at(-1);
  const closingTotal = round2(lastDay ? lastDay.total : projection.start);
  const closingCash = round2(lastDay ? (lastDay.cash ?? safeAdd(closingTotal, -valuation)) : projection.start);
  const effectiveReserved = reservedCash ?? (lastDay?.reservedCash ?? projection.reservedCash ?? 0);
  const conv = convert ?? ((amount: number, currency: Currency) => convertCurrency(amount, currency, getMainCurrency()));
  let availableCredit = 0;
  for (const account of accounts) {
    if (account.status === 'closed' || account.type !== 'Credit Card') continue;
    const limit = account.creditLimit ?? 0;
    if (limit <= 0) continue;
    const used = Math.abs(Math.min(0, account.balance));
    const available = Math.max(0, limit - used);
    availableCredit = round2(safeAdd(availableCredit, conv(available, account.currency)));
  }
  const reserved = round2(Math.max(0, effectiveReserved));
  return {
    openingTotal: round2(projection.start),
    cashIn,
    cashOut,
    netCash,
    creditedInterest,
    accruedInterest,
    marketValuation,
    valuation,
    unassigned,
    inTransitStart: round2(projection.inTransitStart ?? 0),
    inTransitEnd: round2(projection.inTransitEnd ?? 0),
    transferFees: round2(projection.transferFees ?? 0),
    closingCash,
    closingTotal,
    availableCredit,
    reservedCash: reserved,
    discretionaryCash: round2(safeAdd(closingCash, -reserved)),
  };
};

