import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { MAX_REVISIONS, withRevision } from '../../utils/transactionHistory';
import { undoUnlessChanged } from '../../utils/transactionChanges';

const tx = { id: 't', accountId: 'chk', date: '2026-11-01', description: 'Shop', merchant: 'Shop', amount: -10, category: 'Food', type: 'expense', currency: 'EUR' } as Transaction;

test('A33 an edit records each changed field once; an unchanged save adds nothing and keeps the history', () => {
  const edited = withRevision(tx, { ...tx, category: 'Groceries', amount: -12 }, '2026-12-01T10:00:00Z');
  assert.deepEqual(edited.revisions, [{ at: '2026-12-01T10:00:00Z', changes: [{ field: 'amount', from: -10, to: -12 }, { field: 'category', from: 'Food', to: 'Groceries' }] }]);
  const same = withRevision(edited as Transaction, { ...tx, category: 'Groceries', amount: -12 }, '2026-12-02T10:00:00Z');
  assert.equal(same.revisions?.length, 1);
  assert.equal(withRevision(undefined, tx, 'x').revisions, undefined);
});

test('A34 history is capped and empty values read as empty', () => {
  let row = tx;
  for (let i = 0; i < MAX_REVISIONS + 5; i += 1) row = withRevision(row, { ...row, amount: -i - 100 }, `2026-12-01T00:00:${String(i).padStart(2, '0')}Z`) as Transaction;
  assert.equal(row.revisions?.length, MAX_REVISIONS);
  assert.deepEqual(withRevision(tx, { ...tx, notes: 'hi' }, 'x').revisions?.[0].changes, [{ field: 'notes', from: null, to: 'hi' }]);
});

test('A35 undo still works when the save added a revision or a lock', () => {
  const after = { ...tx, category: 'Groceries' };
  const stored = withRevision(tx, after, 'x') as Transaction;
  assert.deepEqual(undoUnlessChanged([tx], [after], [{ ...stored, lockedFields: ['category'] }]).conflicts, []);
  assert.deepEqual(undoUnlessChanged([tx], [after], [{ ...stored, category: 'Other' }]).conflicts, ['t']);
});
