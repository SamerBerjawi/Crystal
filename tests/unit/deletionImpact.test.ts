import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { deletionImpact, expandDeletion } from '../../utils/transactionChanges';

const accounts = [{ id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' }, { id: 'sav', name: 'Savings', type: 'Savings', balance: 500, currency: 'EUR' }] as Account[];
const tx = (over: Partial<Transaction>) => ({ accountId: 'chk', currency: 'EUR', category: 'Food', type: 'expense', date: '2026-11-01', description: 'x', amount: 0, ...over } as Transaction);
const out = tx({ id: 'out', amount: -200, transferId: 't1', category: 'Transfer' });
const into = tx({ id: 'in', accountId: 'sav', amount: 200, type: 'income', transferId: 't1', category: 'Transfer' });
const parent = tx({ id: 'p', amount: -100, isSplitParent: true });
const a = tx({ id: 'p1', amount: -60, parentTransactionId: 'p' });
const b = tx({ id: 'p2', amount: -40, parentTransactionId: 'p' });
const coffee = tx({ id: 'c', amount: -4 });
const all = [out, into, parent, a, b, coffee];

test('A31 deleting one side of a transfer deletes both; a split purchase takes its parts', () => {
  assert.deepEqual(expandDeletion(all, ['out']).sort(), ['in', 'out']);
  assert.deepEqual(expandDeletion(all, ['p']).sort(), ['p', 'p1', 'p2']);
  assert.deepEqual(expandDeletion(all, ['c', 'gone']), ['c']);
});

test('A32 the preview gives each balance change: a transfer moves both accounts back, a split counts once', () => {
  assert.deepEqual(deletionImpact(all, ['out'], accounts).balanceChanges, { chk: 200, sav: -200 });
  assert.deepEqual(deletionImpact(all, ['p'], accounts).balanceChanges, { chk: 100 });
  assert.deepEqual(deletionImpact(all, ['c'], accounts).balanceChanges, { chk: 4 });
});
