import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, EnableBankingConnection, FinancialGoal, RecurringTransaction, Transaction } from '../../types';
import { bankLinksTo, goalLinksTo, restoreDeletedAccount, snapshotForDelete, transactionsAfterAccountDelete, unlinkFromAccounts, unlinkFromBanks, unlinkFromGoals } from '../../utils/accountDeletion';

const account = (id: string, over: Partial<Account> = {}) => ({ id, name: id, type: 'Checking', balance: 0, currency: 'EUR', ...over }) as Account;
const tx = (id: string, accountId: string, over: Partial<Transaction> = {}) => ({ id, accountId, date: '2026-11-01', description: id, amount: -10, currency: 'EUR', type: 'expense', category: 'Food', ...over }) as Transaction;

const data = () => ({
  accounts: [account('a'), account('card', { type: 'Credit Card', settlementAccountId: 'a' })],
  transactions: [tx('own', 'a', { transferId: 't1' }), tx('leg', 'b', { transferId: 't1', amount: 10, type: 'income' }), tx('other', 'b')],
  recurringTransactions: [{ id: 'r', accountId: 'a' } as RecurringTransaction],
  billsAndPayments: [{ id: 'bill', accountId: 'a' } as BillPayment],
  financialGoals: [{ id: 'g', destinationAccountId: 'a' } as FinancialGoal],
  connections: [{ id: 'conn', accounts: [{ id: 'ba', linkedAccountId: 'a' }] } as unknown as EnableBankingConnection],
});

const deleteAll = (d: ReturnType<typeof data>) => {
  const snapshot = snapshotForDelete('a', d)!;
  snapshot.goalLinks = goalLinksTo(d.financialGoals, 'a');
  snapshot.bankLinks = bankLinksTo(d.connections, 'a');
  return {
    snapshot,
    after: {
      accounts: unlinkFromAccounts(d.accounts.filter(x => x.id !== 'a'), 'a'),
      transactions: transactionsAfterAccountDelete('a', d.transactions),
      recurringTransactions: [] as RecurringTransaction[],
      billsAndPayments: [] as BillPayment[],
      financialGoals: unlinkFromGoals(d.financialGoals, 'a'),
      connections: unlinkFromBanks(d.connections, 'a'),
    },
  };
};

test('A55 undo after delete puts the account, its rows, schedules, bills and every link back', () => {
  const d = data();
  const { snapshot, after } = deleteAll(d);
  const r = restoreDeletedAccount(snapshot);
  const accounts = r.accounts(after.accounts);
  assert.equal(accounts.find(x => x.id === 'a')?.name, 'a');
  assert.equal(accounts.find(x => x.id === 'card')?.settlementAccountId, 'a');
  const txs = r.transactions(after.transactions);
  assert.deepEqual(txs.map(x => [x.id, x.transferId ?? null]).sort(), [['leg', 't1'], ['other', null], ['own', 't1']]);
  assert.equal(r.recurringTransactions(after.recurringTransactions).length, 1);
  assert.equal(r.billsAndPayments(after.billsAndPayments).length, 1);
  assert.equal(r.financialGoals(after.financialGoals)[0].destinationAccountId, 'a');
  assert.equal(r.connections(after.connections)[0].accounts[0].linkedAccountId, 'a');
});

test('A56 undo never overwrites what changed after the delete', () => {
  const d = data();
  const { snapshot, after } = deleteAll(d);
  // Since the delete: the card was pointed at another account, the transfer leg joined a new transfer, the goal moved.
  after.accounts = after.accounts.map(x => (x.id === 'card' ? { ...x, settlementAccountId: 'z' } : x));
  after.transactions = after.transactions.map(x => (x.id === 'leg' ? { ...x, transferId: 'new' } : x));
  after.financialGoals = after.financialGoals.map(g => ({ ...g, destinationAccountId: 'z' }));
  const r = restoreDeletedAccount(snapshot);
  assert.equal(r.accounts(after.accounts).find(x => x.id === 'card')?.settlementAccountId, 'z');
  assert.equal(r.transactions(after.transactions).find(x => x.id === 'leg')?.transferId, 'new');
  assert.equal(r.financialGoals(after.financialGoals)[0].destinationAccountId, 'z');
  // Undo twice adds nothing twice.
  const once = r.transactions(after.transactions);
  assert.equal(r.transactions(once).length, once.length);
});
