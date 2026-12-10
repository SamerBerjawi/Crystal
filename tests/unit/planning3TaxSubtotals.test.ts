import test from 'node:test';
import assert from 'node:assert/strict';
import { warrantTaxScheduleTotals } from '../../utils/forecastModel';

test('warrant tax installments compare only in the verified tax currency', () => {
  const mixed = [{ amount: 40.55, currency: 'EUR' }, { amount: 10, currency: 'GBP' },
    { amount: 9.45, currency: 'EUR' }, { amount: 5 }];
  assert.deepEqual(warrantTaxScheduleTotals(mixed, 100, 'EUR'), {
    subtotals: [['EUR', 50], ['GBP', 10]], unverifiedCount: 1, remaining: undefined,
  });
  assert.equal(warrantTaxScheduleTotals(mixed.filter(term => term.currency === 'EUR'), 75, 'EUR').remaining, 25);
  assert.equal(warrantTaxScheduleTotals([{ amount: 50, currency: 'GBP' }], 100, undefined).remaining, undefined);
  assert.equal(warrantTaxScheduleTotals([{ amount: 20, currency: 'GBP' }], 100, 'EUR').remaining, undefined);
});
