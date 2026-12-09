import type { Account, BillPayment, EnableBankingConnection, FinancialGoal, RecurringTransaction, Transaction } from '../types';

/*
 * What deleting an account touches (AT-406, ACC-10), so the dialog can say so before you confirm, and the delete
 * handles each link on purpose instead of leaving it dangling:
 * - its own transactions, schedules and bills go with it;
 * - the other side of a transfer stays on the other account (that money did move) as a plain payment;
 * - other accounts and goals that pointed at it stop pointing at it; a bank link is released.
 */

const ACCOUNT_LINKS = ['settlementAccountId', 'linkedAccountId', 'leasePaymentAccountId', 'linkedAssetId'] as const;
const GOAL_LINKS = ['paymentAccountId', 'destinationAccountId'] as const;

export interface AccountDeletionImpact {
  transactions: number;
  /** Other sides of transfers, kept on their own accounts. */
  keptTransferLegs: Transaction[];
  schedules: number;
  bills: number;
  linkedAccounts: Account[];
  goals: FinancialGoal[];
}

const transferIdsOf = (accountId: string, transactions: readonly Transaction[]) =>
  new Set(transactions.filter(tx => tx.accountId === accountId && tx.transferId).map(tx => tx.transferId!));

export const accountDeletionImpact = (
  accountId: string,
  data: { accounts: readonly Account[]; transactions: readonly Transaction[]; recurringTransactions?: readonly RecurringTransaction[]; billsAndPayments?: readonly BillPayment[]; financialGoals?: readonly FinancialGoal[] },
): AccountDeletionImpact => {
  const transfers = transferIdsOf(accountId, data.transactions);
  return {
    transactions: data.transactions.filter(tx => tx.accountId === accountId).length,
    keptTransferLegs: data.transactions.filter(tx => tx.accountId !== accountId && tx.transferId && transfers.has(tx.transferId)),
    schedules: (data.recurringTransactions ?? []).filter(rt => rt.accountId === accountId || rt.toAccountId === accountId).length,
    bills: (data.billsAndPayments ?? []).filter(bill => bill.accountId === accountId).length,
    linkedAccounts: data.accounts.filter(account => account.id !== accountId && ACCOUNT_LINKS.some(field => account[field] === accountId)),
    goals: (data.financialGoals ?? []).filter(goal => GOAL_LINKS.some(field => goal[field] === accountId)),
  };
};

/** Transactions after the delete: the account's own rows gone, the other side of its transfers kept as plain rows. */
export const transactionsAfterAccountDelete = (accountId: string, transactions: readonly Transaction[]): Transaction[] => {
  const transfers = transferIdsOf(accountId, transactions);
  return transactions.flatMap(tx => {
    if (tx.accountId === accountId) return [];
    if (!tx.transferId || !transfers.has(tx.transferId)) return [tx];
    const { transferId: _gone, ...rest } = tx;
    return [rest as Transaction];
  });
};

/** Other accounts and goals with their links to the deleted account cleared. Unchanged objects keep their identity. */
export const unlinkAccount = <T extends object>(items: readonly T[], accountId: string, fields: readonly string[]): T[] =>
  items.map(item => {
    const hits = fields.filter(field => (item as Record<string, unknown>)[field] === accountId);
    if (hits.length === 0) return item;
    const copy = { ...item } as Record<string, unknown>;
    hits.forEach(field => { copy[field] = undefined; });
    return copy as T;
  });
export const unlinkFromAccounts = (accounts: readonly Account[], accountId: string) => unlinkAccount(accounts, accountId, ACCOUNT_LINKS);
export const unlinkFromGoals = (goals: readonly FinancialGoal[], accountId: string) => unlinkAccount(goals, accountId, GOAL_LINKS);
export const unlinkFromBanks = (connections: readonly EnableBankingConnection[], accountId: string) => connections.map(connection =>
  connection.accounts.some(account => account.linkedAccountId === accountId)
    ? { ...connection, accounts: unlinkAccount(connection.accounts, accountId, ['linkedAccountId']) }
    : connection);
