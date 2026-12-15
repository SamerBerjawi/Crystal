import type { Account, BillPayment, FinancialGoal, GoalContributionLink, Invoice, Transaction } from '../types';
import { round2, safeAdd } from '../utils';
import { actualAnalyticsTransactions } from './balanceEngine';
import { goalCategoryOf } from './goalSchedule';
import { goalSpentAmount } from './goalReserves';
import { invoicePaymentIds } from './invoicesModel';

interface ContributionLedger {
  accounts: Map<string, Account['currency']>;
  transactions: Map<string, Transaction>;
  transfers: Map<string, Transaction[]>;
  claimed: Set<string>;
}

export function goalContributionLedger(
  accounts: Account[], transactions: Transaction[], bills: Pick<BillPayment, 'linkedTransactionId' | 'linkedTransactionIds'>[], invoices: Invoice[],
  scheduledClaims: ReadonlySet<string> = new Set(),
): ContributionLedger {
  const transfers = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (!tx.transferId) continue;
    const group = transfers.get(tx.transferId) ?? [];
    group.push(tx);
    transfers.set(tx.transferId, group);
  }
  return {
    accounts: new Map(accounts.filter(account => account.type === 'Checking' || account.type === 'Savings').map(account => [account.id, account.currency])),
    transactions: new Map(transactions.map(tx => [tx.id, tx])),
    transfers,
    claimed: new Set([
      ...scheduledClaims,
      ...bills.flatMap(bill => [...(bill.linkedTransactionIds ?? []), ...(bill.linkedTransactionId ? [bill.linkedTransactionId] : [])]),
      ...invoices.flatMap(invoicePaymentIds),
    ]),
  };
}

const keyOf = (ledger: ContributionLedger, id: string) => {
  const transfer = ledger.transactions.get(id)?.transferId;
  return transfer ? `transfer:${transfer}` : `transaction:${id}`;
};

const eligible = (tx: Transaction, goal: FinancialGoal, ledger: ContributionLedger, booked: Set<string>) =>
  booked.has(tx.id) && ledger.accounts.get(tx.accountId) === tx.currency && tx.currency === goal.currency && !ledger.claimed.has(tx.id)
  && !tx.linkedInvoiceId && !tx.recurringSourceId && !tx.loanInstallmentNumber && !tx.isBalanceAdjustment && !tx.isMarketAdjustment
  && !tx.isSplitParent && !tx.parentTransactionId && !tx.isCombinedParent && Number.isFinite(tx.amount);

function contributionReceipt(goal: FinancialGoal, tx: Transaction, ledger: ContributionLedger, booked: Set<string>): Transaction | undefined {
  if (goal.isBucket || !eligible(tx, goal, ledger, booked)) return;
  const category = goalCategoryOf(goal);
  const from = goal.paymentAccountId;
  const destination = goal.destinationAccountId;
  if (category === 'savings' && destination && destination !== from) {
    if (!from || !tx.transferId) return;
    const legs = ledger.transfers.get(tx.transferId);
    if (legs?.length !== 2 || !legs.every(leg => eligible(leg, goal, ledger, booked))) return;
    const incoming = legs.find(leg => leg.accountId === destination && leg.type === 'income' && leg.amount > 0);
    const outgoing = legs.find(leg => leg.accountId === from && leg.type === 'expense' && leg.amount < 0);
    if (incoming && outgoing && round2(safeAdd(incoming.amount, outgoing.amount)) === 0) return incoming;
    return;
  }
  if (tx.transferId || tx.accountId !== (category === 'savings' ? destination ?? from : from)) return;
  if (category === 'expense' ? tx.type === 'expense' && tx.amount < 0 : tx.type === 'income' && tx.amount > 0) return tx;
}

export interface GoalProgress {
  manual: number;
  linked: number;
  total: number;
  availableManualOverlap: number;
  links: { link: GoalContributionLink; transaction?: Transaction; amount: number; status: 'booked' | 'unavailable' | 'conflict' }[];
}

export function reconcileGoalProgress(goals: FinancialGoal[], ledger: ContributionLedger, today: string): Map<string, GoalProgress> {
  const booked = new Set(actualAnalyticsTransactions([...ledger.transactions.values()], today).map(tx => tx.id));
  const owners = new Map<string, number>();
  for (const goal of goals) {
    for (const link of goal.bookedContributions ?? []) {
      const key = keyOf(ledger, link.transactionId);
      owners.set(key, (owners.get(key) ?? 0) + 1);
    }
  }
  return new Map(goals.map(goal => {
    const baseline = Math.max(0, goal.currentAmount ?? 0);
    let linked = 0;
    let attributed = 0;
    const seen = new Set<string>();
    const links: GoalProgress['links'] = (goal.bookedContributions ?? []).map(link => {
      const key = keyOf(ledger, link.transactionId);
      if (!seen.has(key)) attributed = safeAdd(attributed, Math.max(0, link.manualOverlap));
      seen.add(key);
      const transaction = ledger.transactions.get(link.transactionId);
      const conflict = (owners.get(key) ?? 0) > 1;
      const receipt = !conflict && transaction && contributionReceipt(goal, transaction, ledger, booked);
      const amount = receipt ? Math.abs(receipt.amount) : 0;
      linked = safeAdd(linked, amount);
      return { link, transaction, amount, status: conflict ? 'conflict' : receipt ? 'booked' : 'unavailable' };
    });
    const manual = round2(Math.max(0, baseline - attributed));
    return [goal.id, { manual, linked: round2(linked), total: round2(safeAdd(manual, linked)), availableManualOverlap: manual, links }];
  }));
}

export function availableGoalReceipts(goal: FinancialGoal, goals: FinancialGoal[], ledger: ContributionLedger, today: string): Transaction[] {
  const used = new Set(goals.flatMap(item => (item.bookedContributions ?? []).map(link => keyOf(ledger, link.transactionId))));
  const booked = actualAnalyticsTransactions([...ledger.transactions.values()], today);
  const bookedIds = new Set(booked.map(tx => tx.id));
  return booked.filter(tx => !used.has(keyOf(ledger, tx.id)) && contributionReceipt(goal, tx, ledger, bookedIds)?.id === tx.id)
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function goalsWithBookedProgress(
  goals: FinancialGoal[], accounts: Account[], transactions: Transaction[],
  bills: Pick<BillPayment, 'linkedTransactionId' | 'linkedTransactionIds'>[], invoices: Invoice[], today: string, scheduledClaims?: ReadonlySet<string>,
): FinancialGoal[] {
  const hasBooked = goals.some(goal => goal.bookedContributions?.length);
  const hasExpenses = goals.some(goal => goal.expenseTransactionIds?.length);
  if (!hasBooked && !hasExpenses) return goals;
  const progress = hasBooked
    ? reconcileGoalProgress(goals, goalContributionLedger(accounts, transactions, bills, invoices, scheduledClaims), today)
    : null;
  return goals.map(goal => {
    const nextCurrent = progress && goal.bookedContributions?.length ? progress.get(goal.id)!.total : goal.currentAmount;
    const nextSpent = goal.expenseTransactionIds?.length ? goalSpentAmount(goal, transactions, today) : goal.expenseSettledAmount;
    if (nextCurrent === goal.currentAmount && nextSpent === goal.expenseSettledAmount) return goal;
    return { ...goal, currentAmount: nextCurrent, ...(nextSpent !== undefined ? { expenseSettledAmount: nextSpent } : {}) };
  });
}
