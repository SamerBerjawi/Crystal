import Big from 'big.js';
import type { Account, Transaction } from '../types';

const safeAdd = (a: number, b: number): number => new Big(a).plus(new Big(b)).toNumber();
const safeSubtract = (a: number, b: number): number => new Big(a).minus(new Big(b)).toNumber();
const safeRound = (n: number, decimals: number = 2): number => new Big(n).round(decimals, Big.roundHalfUp).toNumber();
const round2 = (n: number): number => safeRound(n, 2);

const parseLocalDate = (dateString: string): Date => {
  if (!dateString) return new Date(NaN);
  const datePart = dateString.split('T')[0];
  const parts = datePart.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return new Date(dateString);
  return new Date(parts[0], parts[1] - 1, parts[2]);
};

const toLocalISOString = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addMonthsClamped = (base: Date, months: number, anchorDay?: number): Date => {
  const targetDay = anchorDay ?? base.getDate();
  const totalMonths = base.getFullYear() * 12 + base.getMonth() + months;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(targetDay, lastDay));
};

/**
 * Canonical Credit Card Statement & Settlement Allocation Engine (FIX-004).
 *
 * Replaces ad-hoc in-period payment scanning with deterministic, clamped statement
 * periods and chronological FIFO settlement allocation that properly handles:
 * - Settlements arriving after statement closing date (on or after due date)
 * - Early settlements during an open statement
 * - Partial settlements & multiple payments per statement
 * - Overpayments & estimate differences (excess carried forward as credit)
 * - Merchant refunds, statement credits, fees/interest, and settlement reversals
 * - Changed settlement accounts & multiple independent credit cards
 * - Short-month clamping (Feb 28/29, 30-day months) and deterministic reference dates
 */

export interface CreditCardStatementPeriod {
  /** Stable period identity: `${cardId}:${startIso}:${endIso}` (or `${startIso}:${endIso}` without card). */
  statementId: string;
  start: Date;
  end: Date;
  paymentDue: Date;
  startIso: string;
  endIso: string;
  paymentDueIso: string;
}

export interface StatementPaymentAllocation {
  transactionId: string;
  transferId?: string;
  date: string;
  amount: number;
}

export interface ReconciledCreditCardStatement extends CreditCardStatementPeriod {
  accountId: string;
  /** Net non-settlement activity in [start, end] (negative = net charges/debt, positive = net credit/refund). */
  statementBalance: number;
  /** Positive statement debt owed before settlements & carried credits. */
  statementDebt: number;
  /** Net positive credit carried into this statement from prior overpayment or net refund. */
  creditApplied: number;
  /** Total settlement amount allocated specifically to this statement. */
  amountPaid: number;
  /** Remaining unpaid balance due on this statement (>= 0). */
  remainingDue: number;
  /** Individual settlement allocations applied to this statement. */
  allocations: StatementPaymentAllocation[];
  status: 'paid' | 'partial' | 'unpaid' | 'credit';
}

const DAY_MS = 24 * 60 * 60 * 1000;

const clampMonthDay = (year: number, month: number, day: number): Date => {
  const anchor = new Date(year, month, 1);
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  const lastDay = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(Math.max(1, day), lastDay));
};

const addLocalDays = (d: Date, days: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

const daysBetweenIso = (a: string, b: string): number =>
  Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / DAY_MS);

/**
 * Builds one clamped statement period for a given (year, month) start anchor.
 * `end` is always the exact day before the next period's clamped `start`, ensuring
 * consecutive statements have zero overlap and zero gap across short months and leap years.
 */
export function buildStatementPeriod(
  year: number,
  month: number,
  statementStartDay: number,
  paymentDueDay: number,
  accountId?: string,
): CreditCardStatementPeriod {
  const start = clampMonthDay(year, month, statementStartDay);
  const nextStart = clampMonthDay(year, month + 1, statementStartDay);
  const end = addLocalDays(nextStart, -1);

  let paymentDue = clampMonthDay(end.getFullYear(), end.getMonth(), paymentDueDay);
  if (paymentDue <= end) {
    paymentDue = clampMonthDay(end.getFullYear(), end.getMonth() + 1, paymentDueDay);
  }

  const startIso = toLocalISOString(start);
  const endIso = toLocalISOString(end);
  const paymentDueIso = toLocalISOString(paymentDue);
  const statementId = accountId ? `${accountId}:${startIso}:${endIso}` : `${startIso}:${endIso}`;

  return { statementId, start, end, paymentDue, startIso, endIso, paymentDueIso };
}

/**
 * Given a charge date (YYYY-MM-DD) on a credit card, returns the ISO due date of the statement
 * cycle containing that charge, or `null` when the account is not a credit card with billing dates.
 */
export function creditCardStatementDueDate(card: Pick<Account, 'type' | 'statementStartDate' | 'paymentDate'>, chargeDate: string): string | null {
  if (card.type !== 'Credit Card') return null;
  if (!card.statementStartDate || !card.paymentDate) return null;
  const parsed = parseLocalDate(chargeDate.slice(0, 10));
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getFullYear();
  const month = parsed.getMonth();
  for (const offset of [0, -1, 1]) {
    const period = buildStatementPeriod(year, month + offset, card.statementStartDate, card.paymentDate);
    if (chargeDate.slice(0, 10) >= period.startIso && chargeDate.slice(0, 10) <= period.endIso) {
      return period.paymentDueIso;
    }
  }
  return null;
}

/**
 * Computes `previous`, `current`, and `future` statement periods deterministically
 * relative to `referenceDate` (defaults to today).
 */
export function calculateStatementPeriodsForDate(
  statementStartDay: number,
  paymentDueDay: number,
  referenceDate: Date = new Date(),
  accountId?: string,
): {
  previous: CreditCardStatementPeriod;
  current: CreditCardStatementPeriod;
  future: CreditCardStatementPeriod;
} {
  const todayStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const todayYear = todayStart.getFullYear();
  const todayMonth = todayStart.getMonth();

  const allPeriods: CreditCardStatementPeriod[] = [];
  for (let offset = -4; offset <= 4; offset++) {
    allPeriods.push(buildStatementPeriod(todayYear, todayMonth + offset, statementStartDay, paymentDueDay, accountId));
  }

  // Earliest period whose payment due date is today or in the future.
  let currentIndex = allPeriods.findIndex(p => p.paymentDue >= todayStart);
  if (currentIndex === -1) currentIndex = 4;

  const previous = currentIndex > 0
    ? allPeriods[currentIndex - 1]
    : buildStatementPeriod(todayYear, todayMonth - 5, statementStartDay, paymentDueDay, accountId);
  const current = allPeriods[currentIndex];
  const future = currentIndex < allPeriods.length - 1
    ? allPeriods[currentIndex + 1]
    : buildStatementPeriod(todayYear, todayMonth + 5, statementStartDay, paymentDueDay, accountId);

  return { previous, current, future };
}

const EXPLICIT_SETTLEMENT_CATEGORY_RE = /\b(credit card settlement|credit card payment|card settlement|card payment)\b/i;
const EXPLICIT_NON_SETTLEMENT_CATEGORY_RE = /\b(cash advance|atm|withdrawal|fee|fees|interest|refund|cashback|reward|shopping|grocer|dining|travel|purchase|balance transfer)\b/i;
const REVERSAL_CUE_RE = /\b(revers|return|bounc|chargeback|failed|undo|cancel|clawback)/i;
const FUNDING_ACCOUNT_TYPES = new Set<Account['type']>(['Checking', 'Savings', 'Other Assets']);

/**
 * Classifies whether a credit-card-side transaction is a legitimate settlement payment
 * (`'payment'`), a legitimate settlement reversal (`'reversal'`), or non-settlement card activity (`null`).
 *
 * Hardened against overly permissive transfer classification (REVIEW-006):
 * - Never classifies pending, balance-adjustment, market-adjustment, or spare-change rows as settlements.
 * - Never classifies single-sided `xfer-*` records as settlements without explicit settlement provenance.
 * - Validates counterpart account type (supporting legitimate alternative funding accounts such as
 *   Checking/Savings while rejecting unrelated Loans, Investments, Properties, or other Credit Cards
 *   unless explicitly designated or categorized as a credit card settlement).
 * - Outgoing card transfers (e.g. cash advances / ATM withdrawals) are treated as card charges, NOT
 *   settlement reversals, unless they carry explicit settlement/reversal provenance.
 */
export function classifyCreditCardSettlementTransaction(
  tx: Transaction,
  card: Account,
  txByTransferId: ReadonlyMap<string, Transaction[]>,
  accountsById?: ReadonlyMap<string, Account>,
): 'payment' | 'reversal' | null {
  if (
    tx.isPending ||
    tx.isReversed ||
    tx.isBalanceAdjustment ||
    tx.isMarketAdjustment ||
    tx.isSplitParent ||
    tx.isCombinedParent
  ) {
    return null;
  }
  if (tx.transferId?.startsWith('spare-')) return null;

  const cat = (tx.category || '').trim().toLowerCase();
  const desc = (tx.description || '').trim().toLowerCase();
  const isExplicitSettlementCat = EXPLICIT_SETTLEMENT_CATEGORY_RE.test(cat);
  const isExplicitNonSettlementCat = !isExplicitSettlementCat && EXPLICIT_NON_SETTLEMENT_CATEGORY_RE.test(cat);
  const hasReversalCue = REVERSAL_CUE_RE.test(desc) || REVERSAL_CUE_RE.test(cat);

  if (isExplicitNonSettlementCat) return null;

  if (tx.transferId) {
    const group = txByTransferId.get(tx.transferId);
    const counterpart = group?.find(other => other.id !== tx.id && other.accountId !== card.id && !other.isPending && !other.isReversed);
    if (counterpart) {
      const otherAccount = accountsById?.get(counterpart.accountId);
      const isDesignatedSettlement = !!card.settlementAccountId && counterpart.accountId === card.settlementAccountId;
      const isFundingAccount = otherAccount ? FUNDING_ACCOUNT_TYPES.has(otherAccount.type) : true;
      const validCounterpart = isDesignatedSettlement || isFundingAccount;

      if (tx.type === 'income' && tx.amount > 0 && counterpart.type === 'expense' && counterpart.amount < 0) {
        if (isExplicitSettlementCat || validCounterpart) return 'payment';
        return null;
      }
      if (tx.type === 'expense' && tx.amount < 0 && counterpart.type === 'income' && counterpart.amount > 0) {
        if (validCounterpart && (isExplicitSettlementCat || hasReversalCue)) return 'reversal';
        return null;
      }
      return null;
    }
    // Single-sided transfer leg (no paired counterpart): NEVER match solely on `xfer-*` prefix.
    if (isExplicitSettlementCat) {
      if (tx.type === 'income' && tx.amount > 0) return 'payment';
      if (tx.type === 'expense' && tx.amount < 0 && hasReversalCue) return 'reversal';
    }
    return null;
  }

  // Non-transfer explicit settlement record (e.g. direct bank payment imported without counterpart leg).
  if (isExplicitSettlementCat) {
    if (tx.type === 'income' && tx.amount > 0) return 'payment';
    if (tx.type === 'expense' && tx.amount < 0 && hasReversalCue) return 'reversal';
  }
  return null;
}

export interface CreditCardReconciliationResult {
  statements: ReconciledCreditCardStatement[];
  previous: ReconciledCreditCardStatement;
  current: ReconciledCreditCardStatement;
  future: ReconciledCreditCardStatement;
  /** Net unpaid debt predating the reconciliation lookback window, remaining after FIFO settlements. */
  openingDebt: number;
  /** Net credit predating the reconciliation lookback window carried into the first statement. */
  openingCredit: number;
  unallocatedCredit: number;
  /** Transaction IDs (both card-side and paired counterpart legs) allocated by this engine. */
  allocatedTxIds: string[];
  /** Transfer IDs allocated by this engine. */
  allocatedTransferIds: string[];
  /** Total amount allocated per transaction ID (card currency). */
  allocatedAmountsByTxId: Record<string, number>;
  /** Total amount allocated per transfer ID (card currency). */
  allocatedAmountsByTransferId: Record<string, number>;
}

/**
 * Reconciles a credit card's consecutive statements against all booked, non-pending card transactions
 * and settlements as of `referenceDate`.
 *
 * Invariants:
 * - Pending bank-synced transactions (`isPending`) and reversed transactions (`isReversed`) never settle statements.
 * - Future-dated settlements (`date > referenceDate`) never settle current actual obligations prematurely.
 * - Every settlement is allocated at most its actual effective amount (never double-counted), oldest closed statement first (FIFO).
 * - Transactions predating the 60-month lookback window are carried forward explicitly via `openingDebt`/`openingCredit` rather than dropped.
 * - All allocated transaction and transfer IDs are returned so general occurrence reconciliation shares allocation ownership.
 */
export function reconcileCreditCardStatements(
  card: Account,
  allTransactions: Transaction[],
  referenceDate: Date = new Date(),
  convert: (amount: number, from: string, to: string) => number = (amount) => amount,
  accounts?: Account[],
  settlementThrough = toLocalISOString(referenceDate),
): CreditCardReconciliationResult | null {
  if (card.type !== 'Credit Card' || !card.statementStartDate || !card.paymentDate) {
    return null;
  }

  const todayLocal = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const keyPeriods = calculateStatementPeriodsForDate(card.statementStartDate, card.paymentDate, todayLocal, card.id);
  const accountsById = accounts ? new Map(accounts.map(a => [a.id, a])) : undefined;

  // Build transfer index once for O(1) counterpart lookup.
  const txByTransferId = new Map<string, Transaction[]>();
  const cardTxs: Transaction[] = [];
  for (const tx of allTransactions) {
    if (tx.isSplitParent || tx.isCombinedParent || tx.isBalanceAdjustment || tx.isPending) continue;
    if (tx.transferId) {
      const list = txByTransferId.get(tx.transferId);
      if (list) list.push(tx);
      else txByTransferId.set(tx.transferId, [tx]);
    }
    if (tx.accountId === card.id) {
      cardTxs.push(tx);
    }
  }

  // Determine chronological range of statements to reconcile:
  // Cover at least 6 months before `previous` and back to the earliest card transaction (capped at 60 months,
  // with any pre-window activity carried forward explicitly via openingDebt / openingCredit).
  const maxLookbackDate = addMonthsClamped(keyPeriods.previous.start, -60, card.statementStartDate);
  const defaultLookbackDate = addMonthsClamped(keyPeriods.previous.start, -6, card.statementStartDate);
  let earliestDate = defaultLookbackDate;
  for (const tx of cardTxs) {
    const d = parseLocalDate(tx.date);
    if (!isNaN(d.getTime()) && d < earliestDate) earliestDate = d;
  }
  if (earliestDate < maxLookbackDate) earliestDate = maxLookbackDate;

  // Build consecutive periods from 1 period before earliestDate through keyPeriods.future.
  const periods: CreditCardStatementPeriod[] = [];
  let y = earliestDate.getFullYear();
  let m = earliestDate.getMonth() - 1;
  let guard = 0;
  while (guard++ < 120) {
    const p = buildStatementPeriod(y, m, card.statementStartDate, card.paymentDate, card.id);
    periods.push(p);
    if (p.startIso >= keyPeriods.future.startIso) break;
    m += 1;
  }

  const windowStartIso = periods[0]?.startIso ?? keyPeriods.previous.startIso;

  // Separate non-settlement activity (assigned to the period containing tx.date) from booked settlements & reversals.
  // Any activity strictly before `windowStartIso` is folded into `preWindowNet` so opening debt/credit is never lost.
  const spendByPeriod = new Map<string, number>();
  const hasActivityByPeriod = new Set<string>();
  const settlements: { tx: Transaction; dateIso: string; amount: number }[] = [];
  const reversals: { tx: Transaction; dateIso: string; amount: number }[] = [];
  let preWindowNet = 0;

  for (const tx of cardTxs) {
    const dateIso = tx.date.slice(0, 10);
    const amountInCardCurrency = tx.currency && tx.currency !== card.currency
      ? convert(tx.amount, tx.currency, card.currency)
      : tx.amount;

    const classification = classifyCreditCardSettlementTransaction(tx, card, txByTransferId, accountsById);
    if (classification === 'payment') {
      // Future-dated settlements must NOT settle current actual obligations prematurely.
      if (dateIso > settlementThrough) continue;
      if (dateIso < windowStartIso) {
        preWindowNet = safeAdd(preWindowNet, amountInCardCurrency);
      } else {
        settlements.push({ tx, dateIso, amount: safeRound(amountInCardCurrency, 2) });
      }
      continue;
    }
    if (classification === 'reversal') {
      if (dateIso > settlementThrough) continue;
      if (dateIso < windowStartIso) {
        preWindowNet = safeAdd(preWindowNet, amountInCardCurrency);
      } else {
        reversals.push({ tx, dateIso, amount: safeRound(Math.abs(amountInCardCurrency), 2) });
      }
      continue;
    }

    if (tx.isReversed) continue;

    if (dateIso < windowStartIso) {
      preWindowNet = safeAdd(preWindowNet, amountInCardCurrency);
      continue;
    }

    const period = periods.find(p => dateIso >= p.startIso && dateIso <= p.endIso);
    if (period) {
      spendByPeriod.set(period.statementId, safeAdd(spendByPeriod.get(period.statementId) ?? 0, amountInCardCurrency));
      hasActivityByPeriod.add(period.statementId);
    }
  }

  let openingDebt = preWindowNet < -0.005 ? safeRound(Math.abs(preWindowNet), 2) : 0;
  const openingCredit = preWindowNet > 0.005 ? safeRound(preWindowNet, 2) : 0;

  // Apply settlement reversals against matching prior settlements (most recent <= reversal date first).
  settlements.sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.tx.id.localeCompare(b.tx.id));
  reversals.sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.tx.id.localeCompare(b.tx.id));

  const effectiveSettlements = settlements.map(s => ({ ...s, remaining: s.amount }));
  for (const rev of reversals) {
    let revRem = rev.amount;
    for (let i = effectiveSettlements.length - 1; i >= 0 && revRem > 0.005; i--) {
      if (effectiveSettlements[i].dateIso > rev.dateIso) continue;
      const take = Math.min(revRem, effectiveSettlements[i].remaining);
      if (take > 0) {
        effectiveSettlements[i].remaining = safeRound(safeSubtract(effectiveSettlements[i].remaining, take), 2);
        revRem = safeRound(safeSubtract(revRem, take), 2);
      }
    }
  }

  // Initialize statement records.
  const statements: ReconciledCreditCardStatement[] = periods.map(p => {
    const rawBalance = safeRound(spendByPeriod.get(p.statementId) ?? 0, 2);
    const statementDebt = rawBalance < 0 ? safeRound(Math.abs(rawBalance), 2) : 0;
    return {
      ...p,
      accountId: card.id,
      statementBalance: rawBalance,
      statementDebt,
      creditApplied: 0,
      amountPaid: 0,
      remainingDue: statementDebt,
      allocations: [],
      status: rawBalance > 0.005 ? 'credit' : statementDebt > 0.005 ? 'unpaid' : 'paid',
    };
  });

  // First pass: carry forward opening credit and net statement credits (e.g., months where refunds exceed charges).
  let carryCredit = openingCredit;
  for (const stmt of statements) {
    if (stmt.statementBalance > 0.005) {
      carryCredit = safeAdd(carryCredit, stmt.statementBalance);
    } else if (stmt.remainingDue > 0.005 && carryCredit > 0.005) {
      const applied = safeRound(Math.min(carryCredit, stmt.remainingDue), 2);
      stmt.creditApplied = safeAdd(stmt.creditApplied, applied);
      stmt.remainingDue = safeRound(safeSubtract(stmt.remainingDue, applied), 2);
      carryCredit = safeRound(safeSubtract(carryCredit, applied), 2);
    }
  }

  // Track allocation ownership across all statements so downstream occurrence reconciliation
  // never re-allocates a settlement transaction/transfer that this engine already consumed.
  const allocatedTxIdSet = new Set<string>();
  const allocatedTransferIdSet = new Set<string>();
  const allocatedAmountsByTxId: Record<string, number> = {};
  const allocatedAmountsByTransferId: Record<string, number> = {};

  const recordAllocationOwnership = (tx: Transaction, amount: number) => {
    if (amount <= 0.005) return;
    allocatedTxIdSet.add(tx.id);
    allocatedAmountsByTxId[tx.id] = safeRound(safeAdd(allocatedAmountsByTxId[tx.id] ?? 0, amount), 2);
    if (tx.transferId) {
      allocatedTransferIdSet.add(tx.transferId);
      allocatedAmountsByTransferId[tx.transferId] = safeRound(safeAdd(allocatedAmountsByTransferId[tx.transferId] ?? 0, amount), 2);
      const group = txByTransferId.get(tx.transferId);
      if (group) {
        for (const leg of group) {
          allocatedTxIdSet.add(leg.id);
          if (leg.id !== tx.id) {
            allocatedAmountsByTxId[leg.id] = safeRound(safeAdd(allocatedAmountsByTxId[leg.id] ?? 0, amount), 2);
          }
        }
      }
    }
  };

  // Second pass: allocate each effective settlement chronologically (FIFO).
  // 0) Settle any pre-window openingDebt first.
  // 1) Settle any closed unpaid statement (`stmt.endIso < settlement.dateIso`) oldest first.
  // 2) Any remaining portion settles an open statement (`stmt.startIso <= settlement.dateIso <= stmt.endIso`)
  //    UNLESS it matches a pre-history due date with zero tracked activity before it.
  // 3) Any overpayment beyond current statements carries forward to subsequent statements as credit.
  let postAllocationCredit = carryCredit;
  for (const payment of effectiveSettlements) {
    let available = payment.remaining;
    if (available <= 0.005) continue;

    // 0. Pre-window opening debt.
    if (openingDebt > 0.005) {
      const alloc = safeRound(Math.min(available, openingDebt), 2);
      openingDebt = safeRound(safeSubtract(openingDebt, alloc), 2);
      available = safeRound(safeSubtract(available, alloc), 2);
      recordAllocationOwnership(payment.tx, alloc);
    }

    if (available <= 0.005) continue;

    // 1. Closed statements before payment date (FIFO).
    for (const stmt of statements) {
      if (available <= 0.005) break;
      if (stmt.endIso >= payment.dateIso) break;
      if (stmt.remainingDue <= 0.005) continue;
      const alloc = safeRound(Math.min(available, stmt.remainingDue), 2);
      stmt.amountPaid = safeAdd(stmt.amountPaid, alloc);
      stmt.remainingDue = safeRound(safeSubtract(stmt.remainingDue, alloc), 2);
      stmt.allocations.push({ transactionId: payment.tx.id, transferId: payment.tx.transferId, date: payment.dateIso, amount: alloc });
      recordAllocationOwnership(payment.tx, alloc);
      available = safeRound(safeSubtract(available, alloc), 2);
    }

    if (available <= 0.005) continue;

    // Check if this payment is settling a pre-history statement (no tracked spend in any prior closed period,
    // and payment lands within ±5 days of a prior closed period's due date).
    const firstTrackedIndex = statements.findIndex(s => hasActivityByPeriod.has(s.statementId));
    const priorClosedDueMatch = statements.find((s, idx) =>
      (firstTrackedIndex === -1 || idx < firstTrackedIndex) &&
      s.endIso < payment.dateIso &&
      !hasActivityByPeriod.has(s.statementId) &&
      Math.abs(daysBetweenIso(s.paymentDueIso, payment.dateIso)) <= 5,
    );
    if (priorClosedDueMatch && payment.remaining === available) {
      // Attributed to the pre-history closed statement so it doesn't falsely prepay the open cycle.
      priorClosedDueMatch.amountPaid = safeAdd(priorClosedDueMatch.amountPaid, available);
      priorClosedDueMatch.allocations.push({ transactionId: payment.tx.id, transferId: payment.tx.transferId, date: payment.dateIso, amount: available });
      recordAllocationOwnership(payment.tx, available);
      available = 0;
      continue;
    }

    // 2. Open statement containing payment.dateIso (early settlement or overpayment carry-forward).
    const openStmt = statements.find(s => payment.dateIso >= s.startIso && payment.dateIso <= s.endIso);
    if (openStmt && openStmt.remainingDue > 0.005) {
      const alloc = safeRound(Math.min(available, openStmt.remainingDue), 2);
      openStmt.amountPaid = safeAdd(openStmt.amountPaid, alloc);
      openStmt.remainingDue = safeRound(safeSubtract(openStmt.remainingDue, alloc), 2);
      openStmt.allocations.push({ transactionId: payment.tx.id, transferId: payment.tx.transferId, date: payment.dateIso, amount: alloc });
      recordAllocationOwnership(payment.tx, alloc);
      available = safeRound(safeSubtract(available, alloc), 2);
    }

    // 3. Excess overpayment carried forward to future statements (after payment date).
    if (available > 0.005) {
      for (const stmt of statements) {
        if (available <= 0.005) break;
        if (stmt.startIso <= payment.dateIso) continue;
        if (stmt.remainingDue <= 0.005) continue;
        const alloc = safeRound(Math.min(available, stmt.remainingDue), 2);
        stmt.creditApplied = safeAdd(stmt.creditApplied, alloc);
        stmt.remainingDue = safeRound(safeSubtract(stmt.remainingDue, alloc), 2);
        stmt.allocations.push({ transactionId: payment.tx.id, transferId: payment.tx.transferId, date: payment.dateIso, amount: alloc });
        recordAllocationOwnership(payment.tx, alloc);
        available = safeRound(safeSubtract(available, alloc), 2);
      }
      if (available > 0.005) {
        postAllocationCredit = safeAdd(postAllocationCredit, available);
        recordAllocationOwnership(payment.tx, available);
      }
    }
  }

  // Finalize statuses.
  for (const stmt of statements) {
    stmt.amountPaid = round2(stmt.amountPaid);
    stmt.creditApplied = round2(stmt.creditApplied);
    stmt.remainingDue = round2(Math.max(0, stmt.remainingDue));
    if (stmt.statementBalance > 0.005) {
      stmt.status = 'credit';
    } else if (stmt.remainingDue <= 0.005) {
      stmt.status = 'paid';
    } else if (stmt.amountPaid > 0.005 || stmt.creditApplied > 0.005) {
      stmt.status = 'partial';
    } else {
      stmt.status = 'unpaid';
    }
  }

  const findOrEmpty = (target: CreditCardStatementPeriod): ReconciledCreditCardStatement =>
    statements.find(s => s.statementId === target.statementId) ?? {
      ...target,
      accountId: card.id,
      statementBalance: 0,
      statementDebt: 0,
      creditApplied: 0,
      amountPaid: 0,
      remainingDue: 0,
      allocations: [],
      status: 'paid',
    };

  return {
    statements,
    previous: findOrEmpty(keyPeriods.previous),
    current: findOrEmpty(keyPeriods.current),
    future: findOrEmpty(keyPeriods.future),
    openingDebt: round2(openingDebt),
    openingCredit: round2(openingCredit),
    unallocatedCredit: round2(postAllocationCredit),
    allocatedTxIds: [...allocatedTxIdSet],
    allocatedTransferIds: [...allocatedTransferIdSet],
    allocatedAmountsByTxId,
    allocatedAmountsByTransferId,
  };
}

/**
 * Collects all transaction and transfer IDs already allocated by the Credit Card statement engine
 * across all configured cards, so downstream occurrence reconciliation shares allocation ownership.
 */
export function collectCreditCardAllocations(
  accounts: Account[],
  allTransactions: Transaction[],
  referenceDate: Date = new Date(),
  convert: (amount: number, from: string, to: string) => number = (amount) => amount,
  settlementThrough = toLocalISOString(referenceDate),
): {
  allocatedTxIds: Set<string>;
  allocatedTransferIds: Set<string>;
} {
  const allocatedTxIds = new Set<string>();
  const allocatedTransferIds = new Set<string>();
  for (const acc of accounts) {
    if (acc.type !== 'Credit Card' || typeof acc.statementStartDate !== 'number' || typeof acc.paymentDate !== 'number') {
      continue;
    }
    const rec = reconcileCreditCardStatements(acc, allTransactions, referenceDate, convert, accounts, settlementThrough);
    if (!rec) continue;
    rec.allocatedTxIds.forEach(id => allocatedTxIds.add(id));
    rec.allocatedTransferIds.forEach(id => allocatedTransferIds.add(id));
  }
  return { allocatedTxIds, allocatedTransferIds };
}
