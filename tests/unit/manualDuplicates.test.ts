import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../../types';
import { keepBankRow, manualDuplicateSuggestions } from '../../utils/syncMatcher';

const row = (over: Partial<Transaction>) => ({ accountId: 'chk', currency: 'EUR', type: 'expense', category: 'Groceries', description: 'Shop', ...over }) as Transaction;
const bank = row({ id: 'b1', date: '2026-11-03', amount: -20, importId: 'enable-banking-x', category: 'Uncategorised' });
const hand = row({ id: 'm1', date: '2026-11-01', amount: -20, notes: 'cash back', tagIds: ['t'] });

test('A38 one bank row and one manual row: same account and amount, within 3 days', () => {
  assert.deepEqual(manualDuplicateSuggestions([bank, hand]).map(d => d.id), ['b1:m1']);
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...hand, date: '2026-10-29' }]), [], 'too far apart');
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...hand, accountId: 'sav' }]), [], 'other account');
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...hand, importId: 'csv-1' }]), [], 'imported, not manual');
  assert.deepEqual(manualDuplicateSuggestions([bank, hand], ['b1:m1']), [], 'you said they differ');
});

test('A39 ambiguous or linked rows are never suggested', () => {
  assert.deepEqual(manualDuplicateSuggestions([bank, hand, { ...hand, id: 'm2' }]), [], 'two manual candidates');
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...bank, id: 'b2' }, hand]), [], 'two bank candidates');
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...hand, transferId: 't1' }]), [], 'transfer leg');
  assert.deepEqual(manualDuplicateSuggestions([bank, { ...hand, isPending: true }]), [], 'pending');
});

test('A40 keeping the bank row keeps your category, notes and tags', () => {
  const kept = keepBankRow(bank, hand);
  assert.equal(kept.id, 'b1');
  assert.deepEqual([kept.category, kept.notes, kept.tagIds], ['Groceries', 'cash back', ['t']]);
  assert.equal(keepBankRow(bank, { ...hand, category: 'Uncategorised' }).category, 'Uncategorised');
});

test('A41 a transfer between currencies shows the rate you got; same currency shows nothing', async () => {
  const { transferExchange } = await import('../../utils/transferDetails');
  assert.deepEqual(transferExchange({ amount: -1000, currency: 'EUR' }, { amount: 1070, currency: 'USD' }), { sent: 1000, sentCurrency: 'EUR', received: 1070, receivedCurrency: 'USD', rate: 1.07 });
  assert.equal(transferExchange({ amount: -10, currency: 'EUR' }, { amount: 10, currency: 'EUR' }), undefined);
  assert.equal(transferExchange({ amount: 0, currency: 'EUR' }, { amount: 10, currency: 'USD' }), undefined);
});
