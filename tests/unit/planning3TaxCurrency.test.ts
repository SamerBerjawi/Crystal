import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, PaymentTerm } from '../../types';

test('P2-07 records new tax term currency, preserves old denominations and never changes amounts', async () => {
  const { warrantTaxTermsForSave } = await import('../../utils/forecastModel');
  const account: Account = { id: 'gbp', name: 'GBP account', type: 'Checking', currency: 'GBP', balance: 0 };
  const existing: PaymentTerm = { id: 'legacy', label: 'Tax', percentage: 100, amount: 125.25, paidAmount: 25, dueDate: '2027-01-01', status: 'partial' };
  const terms = [existing, { ...existing, id: 'new' }, { ...existing, id: 'recorded', currency: 'EUR' }, { ...existing, id: 'confirmed', currency: 'GBP' }];
  const saved = warrantTaxTermsForSave(terms, ['legacy', 'recorded', 'confirmed'], [account], account.id);
  assert.deepEqual(saved.map(term => term.currency), [undefined, 'GBP', 'EUR', 'GBP']);
  assert.deepEqual(saved.map(term => [term.accountId, term.amount, term.paidAmount]), terms.map(() => ['gbp', 125.25, 25]));
  assert.equal(existing.accountId, undefined);
});
