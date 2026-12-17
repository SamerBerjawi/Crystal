import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { actualAnalyticsTransactions, collectReversedTransactionIds, reversalSuggestions } from '../../utils/balanceEngine';

const tx = (over: Partial<Transaction>) => ({ accountId: 'chk', currency: 'EUR', category: 'Shopping', type: 'expense', date: '2026-11-01', description: '', amount: 0, ...over } as Transaction);
const buy = tx({ id: 'buy', merchant: 'Shop A', description: 'Shop A', amount: -42 });
const other = tx({ id: 'ret', merchant: 'Shop B', description: 'Return Shop B', amount: 42, type: 'income', date: '2026-11-05' });
const same = tx({ id: 'ret', merchant: 'Shop A', description: 'Return Shop A', amount: 42, type: 'income', date: '2026-11-05' });

test('A28 same merchant refund pairs; a different merchant is only a suggestion', () => {
  assert.deepEqual([...collectReversedTransactionIds([buy, same])].sort(), ['buy', 'ret']);
  assert.equal(collectReversedTransactionIds([buy, other]).size, 0);
  assert.deepEqual(reversalSuggestions([buy, other]).map(s => s.id), ['ret:buy']);
  assert.deepEqual(reversalSuggestions([buy, same]), []);
});

test('A29 a rejected suggestion stays rejected; a confirmed link takes both out of analytics', () => {
  assert.deepEqual(reversalSuggestions([buy, other], ['ret:buy']), []);
  const linked = { ...other, reversesTransactionId: 'buy' };
  assert.deepEqual([...collectReversedTransactionIds([buy, linked])].sort(), ['buy', 'ret']);
  assert.deepEqual(reversalSuggestions([buy, linked]), []);
  assert.equal(actualAnalyticsTransactions([buy, linked], '2026-12-01').length, 0);
  // Without the link both stay in analytics: nothing is hidden on a guess.
  assert.equal(actualAnalyticsTransactions([buy, other], '2026-12-01').length, 2);
});

test('A30 no merchants: description evidence still pairs "Payment returned" with "Payment"', () => {
  const pay = tx({ id: 'p', description: 'Payment', amount: -500 });
  const back = tx({ id: 'r', description: 'Payment returned', amount: 500, type: 'income', date: '2026-11-03' });
  assert.equal(collectReversedTransactionIds([pay, back]).size, 2);
});
