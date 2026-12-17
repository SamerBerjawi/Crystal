import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction, TransactionRule } from '../../types';
import { isBankSynced, resetToSource, syncFill, withEditLocks } from '../../utils/lockedFields';
import { previewChanges } from '../../utils/rulesModel';



const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: 't1', accountId: 'a', date: '2026-10-01', description: 'CARD PAYMENT 123', merchant: 'Shop', amount: -10, category: 'Shopping', type: 'expense', currency: 'EUR',
  importId: 'enable-banking-c1-a', sureId: 'bank-1', ...over,
});

test('only transactions from a bank connection are synced', () => {
  assert.equal(isBankSynced(tx()), true);
  assert.equal(isBankSynced(tx({ importId: 'imp-1' })), false);
  assert.equal(isBankSynced(tx({ importId: undefined })), false);
});

test('editing the merchant or description of a synced transaction locks that field', () => {
  const edited = withEditLocks(tx(), { ...tx(), merchant: 'Corner Shop' });
  assert.deepEqual(edited.lockedFields, ['merchant']);
  const both = withEditLocks(tx(), { ...tx(), merchant: 'Corner Shop', description: 'Lunch' });
  assert.deepEqual(both.lockedFields, ['merchant', 'description']);
});

test('clearing a field counts as an edit, and earlier locks are kept', () => {
  const cleared = withEditLocks(tx(), { ...tx(), merchant: '' });
  assert.deepEqual(cleared.lockedFields, ['merchant']);
  const more = withEditLocks(tx({ lockedFields: ['merchant'] }), { ...tx({ lockedFields: ['merchant'] }), description: 'Lunch' });
  assert.deepEqual(more.lockedFields, ['merchant', 'description']);
});

test('unchanged saves, other fields, and non-synced transactions are left alone', () => {
  const same = { ...tx() };
  assert.equal(withEditLocks(tx(), same), same);
  // AT-105: category is lockable now, so editing it on a synced row locks it.
  assert.deepEqual(withEditLocks(tx(), { ...tx(), category: 'Food' }).lockedFields, ['category']);
  const manual = { ...tx({ importId: undefined }), merchant: 'Changed' };
  assert.equal(withEditLocks(tx({ importId: undefined }), manual), manual);
  const fresh = { ...tx(), merchant: 'New' };
  assert.equal(withEditLocks(undefined, fresh), fresh);
});

test('a sync fills empty fields but never a locked one', () => {
  const incoming = { merchant: 'Bank Merchant', description: 'Bank text' };
  assert.deepEqual(
    syncFill(tx({ merchant: '', description: '' }), incoming),
    { ...tx({ merchant: 'Bank Merchant', description: 'Bank text' }) },
  );
  // You cleared the merchant on purpose: it stays empty.
  assert.equal(syncFill(tx({ merchant: '', lockedFields: ['merchant'] }), { merchant: 'Bank Merchant', description: '' }), undefined);
  // Locked merchant stays empty but the empty description is still filled.
  const filled = syncFill(tx({ merchant: '', description: '', lockedFields: ['merchant'] }), incoming);
  assert.equal(filled?.merchant, '');
  assert.equal(filled?.description, 'Bank text');
  // Filled fields are never overwritten.
  assert.equal(syncFill(tx(), incoming), undefined);
});

test('sync corrects a merchant that was wrongly set to Apple, unless you locked it', () => {
  const wrong = { ...tx(), merchant: 'Apple' };
  assert.equal(syncFill(wrong, { merchant: 'Delhaize', description: wrong.description })?.merchant, 'Delhaize');
  assert.equal(syncFill(wrong, { merchant: 'Apple', description: wrong.description }), undefined);
  assert.equal(syncFill({ ...wrong, lockedFields: ['merchant'] }, { merchant: 'Delhaize', description: wrong.description }), undefined);
  assert.equal(syncFill({ ...tx(), merchant: 'Shop' }, { merchant: 'Delhaize', description: 'x' }), undefined);
});

test('AT-105 / A27 a locked amount or date survives the pending-to-booked settle; bank values kept as evidence', () => {
  const pending = { id: 'p', accountId: 'chk', date: '2026-12-01', description: 'Shop', merchant: 'Shop', amount: -100, category: 'C', type: 'expense', currency: 'EUR', isPending: true, importId: 'enable-banking-c', lockedFields: ['amount'] } as Transaction;
  const settled = syncFill(pending, { ...pending, isPending: false, amount: -95, date: '2026-12-02', lockedFields: undefined })!;
  assert.equal(settled.amount, -100);
  assert.equal(settled.date, '2026-12-02');
  assert.equal(settled.bankSource?.amount, -95);
});

test('AT-105 / A29 reset one locked field to the bank value; other locks stay', () => {
  const tx = { id: 's', accountId: 'chk', date: '2026-12-01', description: 'Mine', merchant: 'Mine', amount: -80.1, category: 'C', type: 'expense', currency: 'EUR',
    lockedFields: ['amount', 'merchant'], bankSource: { merchant: 'BANK', description: 'BANK TEXT', amount: -85.45, date: '2026-12-01' } } as Transaction;
  const reset = resetToSource(tx, 'amount')!;
  assert.equal(reset.amount, -85.45);
  assert.deepEqual(reset.lockedFields, ['merchant']);
  assert.equal(reset.merchant, 'Mine');
  assert.equal(resetToSource({ ...tx, bankSource: undefined }, 'amount'), undefined);
});

test('AT-105 / A60 rule preview leaves a locked category alone and says so', () => {
  const rules = [{ id: 'r', name: 'R', isActive: true, priority: 1, conditions: [{ field: 'description', operator: 'contains', value: 'shop' }], actions: [{ field: 'category', value: 'Groceries' }, { field: 'merchant', value: 'Shop Co' }] }] as TransactionRule[];
  const tx = { id: 's', accountId: 'chk', date: '2026-12-01', description: 'shop', merchant: 'x', amount: -5, category: 'Dining', type: 'expense', currency: 'EUR', lockedFields: ['category'] } as Transaction;
  const [change] = previewChanges([tx], rules);
  assert.deepEqual(change.updates, { merchant: 'Shop Co' });
  assert.deepEqual(change.protectedFields, ['category']);
});

test('AT-105 saving a reset to the bank value unlocks that field and does not lock it again', () => {
  const edited = tx({ amount: -12, lockedFields: ['amount', 'merchant'], bankSource: { merchant: 'Shop', description: 'CARD PAYMENT 123', amount: -10, date: '2026-10-01' } });
  const reset = resetToSource(edited, 'amount')!;
  assert.deepEqual(withEditLocks(edited, reset).lockedFields, ['merchant']);
  assert.equal(withEditLocks(edited, reset).amount, -10);
});
