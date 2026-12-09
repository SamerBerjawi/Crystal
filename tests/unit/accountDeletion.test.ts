import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, EnableBankingConnection, FinancialGoal, Transaction } from '../../types';
import { accountDeletionImpact, transactionsAfterAccountDelete, unlinkFromAccounts, unlinkFromBanks, unlinkFromGoals } from '../../utils/accountDeletion';

const acc = (id: string, over: Partial<Account> = {}) => ({ id, name: id, type: 'Checking', balance: 0, currency: 'EUR', ...over }) as Account;
const tx = (id: string, accountId: string, over: Partial<Transaction> = {}) => ({ id, accountId, date: '2026-11-01', amount: -10, description: id, currency: 'EUR', type: 'expense', ...over }) as Transaction;
const accounts = [acc('gone'), acc('chk'), acc('card', { type: 'Credit Card', settlementAccountId: 'gone' })];
const transactions = [tx('a', 'gone'), tx('t-out', 'gone', { transferId: 't1' }), tx('t-in', 'chk', { amount: 10, type: 'income', transferId: 't1' }), tx('other', 'chk', { transferId: 't2' })];
const goals = [{ id: 'g', name: 'Holiday', paymentAccountId: 'gone' }] as FinancialGoal[];

test('A42 the delete preview counts what goes, what stays and what is unlinked', () => {
  const impact = accountDeletionImpact('gone', { accounts, transactions, financialGoals: goals, recurringTransactions: [{ id: 'r', accountId: 'chk', toAccountId: 'gone' }] as never, billsAndPayments: [{ id: 'b', accountId: 'gone' }] as never });
  assert.equal(impact.transactions, 2);
  assert.deepEqual(impact.keptTransferLegs.map(t => t.id), ['t-in']);
  assert.deepEqual([impact.schedules, impact.bills], [1, 1]);
  assert.deepEqual(impact.linkedAccounts.map(a => a.id), ['card']);
  assert.deepEqual(impact.goals.map(g => g.id), ['g']);
});

test('A43 deleting keeps the other side of a transfer as a plain row and clears every link', () => {
  const after = transactionsAfterAccountDelete('gone', transactions);
  assert.deepEqual(after.map(t => [t.id, t.transferId]), [['t-in', undefined], ['other', 't2']]);
  assert.equal(after.find(t => t.id === 't-in')?.amount, 10, 'the other balance is unchanged');
  assert.equal(unlinkFromAccounts(accounts, 'gone')[2].settlementAccountId, undefined);
  assert.equal(unlinkFromAccounts(accounts, 'gone')[1], accounts[1], 'untouched accounts keep identity');
  assert.equal(unlinkFromGoals(goals, 'gone')[0].paymentAccountId, undefined);
  const banks = [{ id: 'c', accounts: [{ id: 'x', linkedAccountId: 'gone' }, { id: 'y', linkedAccountId: 'chk' }] }] as EnableBankingConnection[];
  assert.deepEqual(unlinkFromBanks(banks, 'gone')[0].accounts.map(a => a.linkedAccountId), [undefined, 'chk']);
});

test('A44 ACC-03: an older or future valuation joins the history without changing today\'s value', async () => {
  const { valueAfterValuationChange } = await import('../../utils/accountDetailModel');
  const today = '2026-12-09';
  const history = [{ date: '2026-06-01', price: 300_000 }];
  assert.equal(valueAfterValuationChange(history, [...history, { date: '2026-12-01', price: 310_000 }], 300_000, today), 310_000, 'newest up to today');
  assert.equal(valueAfterValuationChange(history, [{ date: '2020-01-01', price: 200_000 }, ...history], 300_000, today), 300_000, 'older');
  assert.equal(valueAfterValuationChange(history, [...history, { date: '2027-01-01', price: 999 }], 300_000, today), 300_000, 'future');
  assert.equal(valueAfterValuationChange([], [{ date: '2020-01-01', price: 200_000 }], 320_000, today), 200_000, 'first valuation sets it');
  assert.equal(valueAfterValuationChange([{ date: '2026-12-01', price: 1 }], [{ date: '2020-01-01', price: 2 }, { date: '2026-12-01', price: 1 }], 5, today), 5, 'value set by hand after the latest entry stays');
  assert.equal(valueAfterValuationChange(history, [], 300_000, today, 250_000), 250_000, 'removing the last one falls back');
});
