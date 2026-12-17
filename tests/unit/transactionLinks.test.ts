import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { linkIssuesIntroduced, validateTransactionLinks } from '../../utils/transactionLinks';

const accounts = [{ id: 'chk' }, { id: 'sav' }];
const tx = (over: Partial<Transaction>): Transaction => ({ id: 'x', accountId: 'chk', date: '2026-11-01', description: 'x', amount: -10, category: 'C', type: 'expense', currency: 'EUR', ...over } as Transaction);
const kinds = (rows: Transaction[]) => validateTransactionLinks(rows, accounts).map(i => i.kind);

test('AT-102 healthy transfer, split and combined links report nothing', () => {
  const rows = [
    tx({ id: 'o', amount: -500, transferId: 't' }), tx({ id: 'i', accountId: 'sav', amount: 500, type: 'income', transferId: 't' }),
    tx({ id: 'p', amount: -100, isSplitParent: true }), tx({ id: 'c1', amount: -80.1, parentTransactionId: 'p' }), tx({ id: 'c2', amount: -19.9, parentTransactionId: 'p' }),
    tx({ id: 'g', amount: -30, isCombinedParent: true }), tx({ id: 'u1', amount: -10, parentTransactionId: 'g' }), tx({ id: 'u2', amount: -20, parentTransactionId: 'g' }),
  ];
  assert.deepEqual(kinds(rows), []);
});

test('AT-102 / A47 one transfer leg alone, same-account and same-direction legs are reported', () => {
  assert.deepEqual(kinds([tx({ id: 'o', transferId: 't' })]), ['transfer-leg-count']);
  assert.deepEqual(kinds([tx({ id: 'a', transferId: 't' }), tx({ id: 'b', amount: 10, transferId: 't' })]), ['transfer-same-account']);
  assert.deepEqual(kinds([tx({ id: 'a', transferId: 't' }), tx({ id: 'b', accountId: 'sav', transferId: 't' })]), ['transfer-same-direction']);
});

test('AT-102 / A38 split parts must add up exactly and stay on the account', () => {
  const parent = tx({ id: 'p', amount: -100, isSplitParent: true });
  assert.deepEqual(kinds([parent, tx({ id: 'c1', amount: -80, parentTransactionId: 'p' }), tx({ id: 'c2', amount: -19.99, parentTransactionId: 'p' })]), ['split-sum']);
  assert.deepEqual(kinds([parent, tx({ id: 'c1', amount: -100, accountId: 'sav', parentTransactionId: 'p' })]), ['child-account-mismatch']);
});

test('AT-102 orphan children, empty combined entries, unknown accounts and oversized loan components', () => {
  assert.deepEqual(kinds([tx({ id: 'c', parentTransactionId: 'gone' })]), ['orphan-child']);
  assert.deepEqual(kinds([tx({ id: 'g', isCombinedParent: true })]), ['combined-empty']);
  assert.deepEqual(kinds([tx({ id: 'z', accountId: 'nope' })]), ['unknown-account']);
  assert.deepEqual(kinds([tx({ id: 'l', amount: -1650, principalAmount: 1151.35, interestAmount: 498.65 })]), []);
  assert.deepEqual(kinds([tx({ id: 'l', amount: -1650, principalAmount: 1151.35, interestAmount: 498.66 })]), ['loan-components']);
});

test('AT-102 / A41 only newly introduced issues block a save', () => {
  const before = [tx({ id: 'old', parentTransactionId: 'gone' }), tx({ id: 'o', amount: -5, transferId: 't' }), tx({ id: 'i', accountId: 'sav', amount: 5, type: 'income', transferId: 't' })];
  assert.deepEqual(linkIssuesIntroduced(before, before.map(r => (r.id === 'old' ? { ...r, category: 'D' } : r)), accounts), []);
  const deleteOneLeg = before.filter(r => r.id !== 'i');
  assert.deepEqual(linkIssuesIntroduced(before, deleteOneLeg, accounts).map(i => i.kind), ['transfer-leg-count']);
});
