import type { Account, BillPayment, EnableBankingConnection, FinancialGoal, InvestmentTransaction, RecurringTransaction, RecurringTransactionOverride, Transaction, Warrant } from '../types';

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

/*
 * Undo for a delete (AT-406 recovery). The snapshot is what the delete removed or unlinked; restoring puts each piece
 * back only where nothing has changed since, so a later edit is never overwritten: a record is re-added only if its id
 * is gone, a link is set again only if that field is still empty.
 */
export interface DeletedAccountSnapshot {
  account: Account;
  transactions: Transaction[];
  transferLegs: { id: string; transferId: string }[];
  schedules: RecurringTransaction[];
  bills: BillPayment[];
  accountLinks: { id: string; field: string }[];
  goalLinks: { id: string; field: string }[];
  bankLinks: { connectionId: string; bankAccountId: string }[];
  overrides: RecurringTransactionOverride[];
  /** Only for an account with a symbol (it owns these). */
  investmentTransactions: InvestmentTransaction[];
  warrants: Warrant[];
  manualPrice?: number;
}

const linksTo = (items: readonly object[], accountId: string, fields: readonly string[]) =>
  items.flatMap(item => fields.filter(field => (item as Record<string, unknown>)[field] === accountId).map(field => ({ id: (item as { id: string }).id, field })));

export const snapshotForDelete = (
  accountId: string,
  data: { accounts: readonly Account[]; transactions: readonly Transaction[]; recurringTransactions: readonly RecurringTransaction[]; billsAndPayments: readonly BillPayment[]; financialGoals: readonly FinancialGoal[]; connections: readonly EnableBankingConnection[] },
): DeletedAccountSnapshot | null => {
  const account = data.accounts.find(item => item.id === accountId);
  if (!account) return null;
  const transfers = transferIdsOf(accountId, data.transactions);
  return {
    account,
    transactions: data.transactions.filter(tx => tx.accountId === accountId),
    transferLegs: data.transactions.filter(tx => tx.accountId !== accountId && tx.transferId && transfers.has(tx.transferId)).map(tx => ({ id: tx.id, transferId: tx.transferId! })),
    schedules: data.recurringTransactions.filter(rt => rt.accountId === accountId || rt.toAccountId === accountId),
    bills: data.billsAndPayments.filter(bill => bill.accountId === accountId),
    accountLinks: linksTo(data.accounts.filter(item => item.id !== accountId), accountId, ACCOUNT_LINKS),
    goalLinks: linksTo(data.financialGoals, accountId, GOAL_LINKS),
    bankLinks: bankLinksTo(data.connections, accountId),
    overrides: [],
    investmentTransactions: [],
    warrants: [],
  };
};

export const goalLinksTo = (goals: readonly FinancialGoal[], accountId: string) => linksTo(goals, accountId, GOAL_LINKS);
export const bankLinksTo = (connections: readonly EnableBankingConnection[], accountId: string) =>
  connections.flatMap(connection => connection.accounts.filter(item => item.linkedAccountId === accountId).map(item => ({ connectionId: connection.id, bankAccountId: item.id })));

const addMissing = <T extends { id: string }>(current: readonly T[], removed: readonly T[]) => {
  const ids = new Set(current.map(item => item.id));
  const back = removed.filter(item => !ids.has(item.id));
  return back.length ? [...current, ...back] : (current as T[]);
};

const relink = <T extends { id: string }>(items: readonly T[], links: { id: string; field: string }[], accountId: string) =>
  items.map(item => {
    const mine = links.filter(link => link.id === item.id && (item as Record<string, unknown>)[link.field] == null);
    if (!mine.length) return item;
    const copy = { ...item } as Record<string, unknown>;
    mine.forEach(link => { copy[link.field] = accountId; });
    return copy as T;
  });

export const restoreDeletedAccount = (snapshot: DeletedAccountSnapshot) => {
  const id = snapshot.account.id;
  return {
    accounts: (accounts: readonly Account[]) => relink(addMissing(accounts, [snapshot.account]), snapshot.accountLinks, id),
    transactions: (transactions: readonly Transaction[]) => addMissing(transactions, snapshot.transactions).map(tx => {
      const leg = snapshot.transferLegs.find(item => item.id === tx.id);
      return leg && !tx.transferId ? { ...tx, transferId: leg.transferId } : tx;
    }),
    recurringTransactions: (schedules: readonly RecurringTransaction[]) => addMissing(schedules, snapshot.schedules),
    overrides: (overrides: readonly RecurringTransactionOverride[]) => {
      const key = (o: RecurringTransactionOverride) => `${o.recurringTransactionId}|${o.originalDate}`;
      const have = new Set(overrides.map(key));
      const back = snapshot.overrides.filter(o => !have.has(key(o)));
      return back.length ? [...overrides, ...back] : (overrides as RecurringTransactionOverride[]);
    },
    investmentTransactions: (rows: readonly InvestmentTransaction[]) => addMissing(rows, snapshot.investmentTransactions),
    warrants: (warrants: readonly Warrant[]) => addMissing(warrants, snapshot.warrants),
    billsAndPayments: (bills: readonly BillPayment[]) => addMissing(bills, snapshot.bills),
    financialGoals: (goals: readonly FinancialGoal[]) => relink(goals, snapshot.goalLinks, id),
    connections: (connections: readonly EnableBankingConnection[]) => connections.map(connection => {
      const mine = snapshot.bankLinks.filter(link => link.connectionId === connection.id);
      if (!mine.length) return connection;
      return { ...connection, accounts: connection.accounts.map(item => mine.some(link => link.bankAccountId === item.id) && !item.linkedAccountId ? { ...item, linkedAccountId: id } : item) };
    }),
  };
};
