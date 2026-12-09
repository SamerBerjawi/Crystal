import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecurringTransaction, Transaction } from '../../types';

test('P2-05 income review requires three recent booked monthly payments in the same account and currency', async () => {
  const { suggestIncomePatterns } = await import('../../utils/incomePatterns');
  const payroll = (id: string, date: string, changes: Partial<Transaction> = {}): Transaction => ({
    id, date, accountId: 'checking', amount: 1200, currency: 'EUR', type: 'income', category: 'Salary',
    description: 'Example Payroll', ...changes,
  });
  const a = payroll('a', '2026-09-25');
  const b = payroll('b', '2026-10-26', { amount: 1215 });
  const c = payroll('c', '2026-11-25');
  const noise = [
    payroll('pending', '2026-12-01', { isPending: true }),
    payroll('reverse', '2026-11-26', { isReversed: true }),
    payroll('transfer', '2026-11-27', { transferId: 'transfer-id' }),
    payroll('future', '2026-12-25'),
    payroll('elsewhere', '2026-11-25', { accountId: 'other' }),
    payroll('usd', '2026-11-25', { currency: 'USD' }),
  ];
  const txs = [c, a, ...noise, b];
  const result = suggestIncomePatterns(txs, [], '2026-12-09');
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].payments.map(tx => tx.id), ['a', 'b', 'c']);
  assert.deepEqual([result[0].amountLow, result[0].amountHigh], [1200, 1215]);
  assert.deepEqual(suggestIncomePatterns([a, b, ...noise], [], '2026-12-09'), []);
  const existing: RecurringTransaction = {
    id: 'existing', accountId: a.accountId, description: a.description, amount: 1200,
    currency: 'EUR', type: 'income', frequency: 'monthly', startDate: '2026-12-25',
    nextDueDate: '2026-12-25', weekendAdjustment: 'on',
  };
  assert.deepEqual(suggestIncomePatterns(txs, [existing], '2026-12-09'), []);
  assert.equal(txs.length, 9);
});
