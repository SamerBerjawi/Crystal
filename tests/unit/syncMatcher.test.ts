import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { matchSyncedTransactions } from '../../utils/syncMatcher';

const IMPORT = 'enable-banking-c-chk';
const bank = (sureId: string, over: Partial<Transaction> = {}) => ({
  id: `eb-c-p-${sureId}`, sureId, accountId: 'chk', date: '2026-12-01', description: 'CARD SHOP', merchant: 'Shop', amount: -10,
  category: 'Shopping', type: 'expense', currency: 'EUR', importId: IMPORT, ...over,
} as Transaction);
const opts = (deleted: [string, string[]][] = []) => ({ deleted: new Map(deleted.map(([a, ids]) => [a, new Set(ids)])), syncedAt: '2026-12-09T08:00:00' });

test('A10 bank id: an edited row is matched, not reimported', () => {
  const edited = { ...bank('ref-1'), merchant: 'My name', lockedFields: ['merchant'] } as Transaction;
  const r = matchSyncedTransactions([edited], [bank('ref-1')], opts());
  assert.equal(r.created.length, 0);
});

test('A11 TXN-08 two identical purchases stay two rows, in any order and on any later sync', () => {
  const first = matchSyncedTransactions([], [bank('fallback-1'), bank('fallback-1')], opts());
  assert.deepEqual(first.created.map(t => t.sureId), ['fallback-1', 'fallback-1-1']);
  const again = matchSyncedTransactions(first.created, [bank('fallback-1'), bank('fallback-1')], opts());
  assert.equal(again.created.length, 0);
  const third = matchSyncedTransactions(first.created, [bank('fallback-1'), bank('fallback-1'), bank('fallback-1')], opts());
  assert.deepEqual(third.created.map(t => t.id), ['eb-c-p-fallback-1-2']);
});

test('A12 TXN-08 a manual entry is never silently taken over by a bank row', () => {
  const manual = { ...bank('x'), id: 'manual-1', importId: undefined, sureId: undefined } as Transaction;
  const r = matchSyncedTransactions([manual], [bank('fallback-1')], opts());
  assert.equal(r.created.length, 1);
  assert.equal(r.updates.length, 0);
});

test('A13 TXN-12 a deleted fallback row stays deleted whatever suffix it had', () => {
  const kept = bank('fallback-1');
  const r = matchSyncedTransactions([kept], [bank('fallback-1'), bank('fallback-1')], opts([['chk', ['fallback-1-1']]]));
  assert.equal(r.created.length, 0);
  assert.equal(r.suppressed.get('chk'), 1);
  const byBankId = matchSyncedTransactions([], [bank('ref-9')], opts([['chk', ['ref-9']]]));
  assert.equal(byBankId.suppressed.get('chk'), 1);
});

test('A14 a repeated page with bank ids adds nothing', () => {
  const r = matchSyncedTransactions([], [bank('ref-1'), bank('ref-1')], opts());
  assert.equal(r.created.length, 1);
});

test('A15 TXN-09 booked row under a new bank id settles its only pending row and keeps your edits', () => {
  const pending = { ...bank('pend-1', { isPending: true, date: '2026-12-01' }), category: 'Mine', lockedFields: ['category'] } as Transaction;
  const r = matchSyncedTransactions([pending], [bank('book-1', { date: '2026-12-03' })], opts());
  assert.equal(r.created.length, 0);
  assert.equal(r.updates[0].id, pending.id);
  assert.equal(r.updates[0].isPending, false);
  assert.equal(r.updates[0].sureId, 'book-1');
  assert.equal(r.updates[0].category, 'Mine');
  // next sync: the booked id matches directly
  assert.equal(matchSyncedTransactions(r.updates, [bank('book-1', { date: '2026-12-03' })], opts()).created.length, 0);
});

test('A16 TXN-09 an uncertain settle is a suggestion, not a merge', () => {
  const pending = bank('pend-1', { isPending: true });
  const changed = matchSyncedTransactions([pending], [bank('book-1', { amount: -12.5 })], opts());
  assert.equal(changed.created[0].settlesPendingId, pending.id);
  assert.equal(changed.suggestions, 1);
  assert.equal(changed.updates.length, 0);
  const two = matchSyncedTransactions([pending, bank('pend-2', { isPending: true })], [bank('book-1')], opts());
  assert.equal(two.created[0].settlesPendingId !== undefined, true);
  const far = matchSyncedTransactions([pending], [bank('book-1', { date: '2026-12-30' })], opts());
  assert.equal(far.created[0].settlesPendingId, undefined);
});

test('A17 a pending row re-sent under a new id updates the same row', () => {
  const pending = bank('pend-1', { isPending: true });
  const r = matchSyncedTransactions([pending], [bank('pend-2', { isPending: true })], opts());
  assert.equal(r.created.length, 0);
  assert.equal(r.updates[0].sureId, 'pend-2');
});

test('AT-201 account sync line: counts, deletions kept out, or the error', async () => {
  const { accountSyncLine } = await import('../../utils/bankCoverage');
  const base = { id: 'p', name: 'Checking', bankName: 'B', currency: 'EUR', balance: 0, linkedAccountId: 'chk' } as const;
  assert.match(accountSyncLine({ ...base, lastResult: { at: '2026-12-09T08:00:00Z', added: 3, updated: 1, skippedDeleted: 2 } }), /3 new, 1 updated, 2 you deleted kept out/);
  assert.match(accountSyncLine({ ...base, lastResult: { at: '2026-12-09T08:00:00Z', added: 0, updated: 0, skippedDeleted: 0, error: 'Bank timeout' } }), /Didn't sync .*Bank timeout/);
});

test('replacePendingWith carries over all locked fields plus notes and tags', async () => {
  const { replacePendingWith } = await import('../../utils/syncMatcher');
  const pending = bank('pend-1', {
    isPending: true,
    merchant: 'My Shop',
    description: 'Edited note desc',
    category: 'Dining',
    date: '2026-12-01',
    amount: -20,
    lockedFields: ['merchant', 'description', 'category', 'date', 'amount'],
    notes: 'Split with friend',
    tagIds: ['tag-1'],
  });
  const booked = bank('book-1', {
    isPending: false,
    merchant: 'RAW MERCHANT',
    description: 'RAW DESC',
    category: 'Uncategorized',
    date: '2026-12-03',
    amount: -22,
    settlesPendingId: pending.id,
  });
  const merged = replacePendingWith(booked, pending);
  assert.equal(merged.merchant, 'My Shop');
  assert.equal(merged.description, 'Edited note desc');
  assert.equal(merged.category, 'Dining');
  assert.equal(merged.date, '2026-12-01');
  assert.equal(merged.amount, -20);
  assert.deepEqual(merged.lockedFields, pending.lockedFields);
  assert.equal(merged.notes, 'Split with friend');
  assert.deepEqual(merged.tagIds, ['tag-1']);
  assert.equal(merged.settlesPendingId, undefined);
});
