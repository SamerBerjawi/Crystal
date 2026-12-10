import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { undoUnlessChanged } from '../../utils/transactionChanges';

const tx = (id: string, over: Partial<Transaction> = {}) => ({ id, accountId: 'chk', date: '2026-12-01', description: 'x', amount: -10, category: 'C', type: 'expense', currency: 'EUR', ...over } as Transaction);

test('A103 undo restores rows still as the action left them', () => {
  const before = [tx('a'), tx('b', { accountId: 'sav', amount: 10, type: 'income' })];
  const after = before.map(r => ({ ...r, transferId: 'x' }));
  assert.deepEqual(undoUnlessChanged(before, after, after), { restore: before, conflicts: [] });
});

test('A103 a row edited or deleted since the action is a conflict, not overwritten', () => {
  const before = [tx('a'), tx('b')];
  const after = before.map(r => ({ ...r, transferId: 'x' }));
  const current = [{ ...after[0], category: 'Edited later' }];
  assert.deepEqual(undoUnlessChanged(before, after, current), { restore: [], conflicts: ['a', 'b'] });
});
