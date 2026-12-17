import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { classifyImportRows, importImpact, importMappingKey, importUndo, markImportEdit, rememberMapping, savedMappingFor } from '../../utils/importReview';

const tx = (id: string, over: Partial<Transaction> = {}) => ({ id, accountId: 'chk', date: '2026-12-01', description: 'Shop', merchant: 'Shop', amount: -10, category: 'C', type: 'expense', currency: 'EUR', ...over } as Transaction);
const row = (over: Partial<Transaction> = {}) => { const { id: _id, ...rest } = tx('x', over); return rest; };

test('A20 reimporting the same file adds nothing; identical purchases are matched one-to-one', () => {
  const existing = [tx('a')];
  assert.deepEqual(classifyImportRows([row(), row()], existing), ['existing', 'new']);
  assert.deepEqual(classifyImportRows([row(), row()], [tx('a'), tx('b')]), ['existing', 'existing']);
});

test('A21 same amount within two days but different text is a possible match, never merged', () => {
  assert.deepEqual(classifyImportRows([row({ description: 'SHOP 123', date: '2026-12-02' })], [tx('a')]), ['possible']);
  assert.deepEqual(classifyImportRows([row({ date: '2026-12-05' })], [tx('a')]), ['new']);
  assert.deepEqual(classifyImportRows([row({ currency: 'USD' })], [tx('a')]), ['new']);
});

test('A22 an exact match is never taken by an earlier near-match', () => {
  assert.deepEqual(classifyImportRows([row({ description: 'other' }), row()], [tx('a')]), ['new', 'existing']);
});

test('A23 balance impact is the plain per-account sum', () => {
  assert.deepEqual([...importImpact([row({ amount: -10.1 }), row({ amount: 0.2 }), row({ accountId: 'sav', amount: 5 })])], [['chk', -9.9], ['sav', 5]]);
});

test('A24 undoing an import keeps rows you edited since', () => {
  const imported = tx('a', { importId: 'imp-1' });
  const edited = markImportEdit(imported, { ...imported, category: 'Mine' });
  assert.equal(edited.editedAfterImport, true);
  assert.equal(markImportEdit(imported, { ...imported }).editedAfterImport, undefined);
  assert.equal(markImportEdit(tx('m'), { ...tx('m'), category: 'X' }).editedAfterImport, undefined);
  assert.deepEqual(importUndo('imp-1', [edited, tx('b', { importId: 'imp-1' }), tx('c')]), { remove: ['b'], kept: 1 });
});

test('A25 a saved mapping is found for the same columns in any order and drops columns the file lost', () => {
  const key = importMappingKey('transactions', ['Date', 'Amount', 'Payee']);
  assert.equal(key, importMappingKey('transactions', [' payee', 'AMOUNT', 'date ']));
  assert.notEqual(key, importMappingKey('accounts', ['Date', 'Amount', 'Payee']));
  const m = { columnMap: { date: 'Date', amount: 'Amount', name: 'Memo' }, dateFormat: 'DD/MM/YYYY', amountConfig: 'single_signed', accountSource: 'single' as const, accountId: 'chk', savedAt: '2026-12-01T00:00:00Z' };
  const saved = rememberMapping(undefined, key, m);
  assert.deepEqual(savedMappingFor(saved, key, ['Date', 'Amount', 'Payee'])?.columnMap, { date: 'Date', amount: 'Amount' });
  assert.equal(savedMappingFor(saved, 'transactions:other', ['x']), undefined);
});

test('A26 only the 20 most recent mappings are kept', () => {
  let saved = {};
  for (let i = 0; i < 25; i += 1) saved = rememberMapping(saved, `k${i}`, { columnMap: {}, dateFormat: 'YYYY-MM-DD', amountConfig: 'single_signed', accountSource: 'column', savedAt: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z` });
  assert.equal(Object.keys(saved).length, 20);
  assert.ok(!('k0' in saved) && 'k24' in saved);
});
