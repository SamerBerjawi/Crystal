import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction } from '../../types';
import { calculateAccountTotals, generateSyntheticPropertyTransactions } from '../../utils';
import { computePropertyAccountMetrics } from '../../utils/accountDetailModel';
import { freeToUseCash } from '../../utils/accountsModel';
import { convertPropertySeries, propertyForecastDrafts } from '../../utils/propertySeries';

/* A&T 3.0 Phase 6 acceptance (roadmap §6, A88-A91) and D-AT-09. A86/A87 are in at3Baseline (ACC-04). */

const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR' };
const home: Account = {
  id: 'home', name: 'Home', type: 'Property', balance: 430000, currency: 'EUR', purchasePrice: 375000,
  propertyTaxAmount: 1200, propertyTaxDate: '2027-03-01', isRental: true, rentalIncomeAmount: 1500, rentalIncomeFrequency: 'monthly',
};

test('A88 a property worth 20000 more raises net worth; cash you can use is unchanged', () => {
  const before = calculateAccountTotals([chk, home]);
  const after = calculateAccountTotals([chk, { ...home, balance: 450000 }]);
  assert.equal(after.netWorth - before.netWorth, 20000);
  assert.equal(freeToUseCash([chk, { ...home, balance: 450000 }].filter(a => a.type === 'Checking'), [], '2026-12-10'), 5000);
});

test('A89 a property with its mortgage: equity is value less what is owed, the debt is not counted twice', () => {
  const mortgage: Account = { id: 'mtg', name: 'Mortgage', type: 'Loan', balance: -300000, currency: 'EUR', linkedAssetId: 'home' };
  const metrics = computePropertyAccountMetrics({ ...home, linkedLoanId: 'mtg' } as Account, [chk, home, mortgage], []);
  assert.equal(metrics.marketEquity, 430000 - metrics.outstandingLoanBalance);
  const totals = calculateAccountTotals([chk, home, mortgage]);
  assert.equal(totals.netWorth, 5000 + 430000 - 300000);
});

test('A90 a company car counts as nothing in net worth', () => {
  const car: Account = { id: 'car', name: 'Company car', type: 'Vehicle', balance: 32000, currency: 'EUR', ownership: 'Company' };
  assert.equal(calculateAccountTotals([chk, car]).netWorth, 5000);
});

test('D-AT-09 / A91 property details are converted once into ordinary recurring items, then never generated again', () => {
  const ref = new Date(2026, 11, 10);
  const overridesKeyed = generateSyntheticPropertyTransactions([home], ref).map(item => item.id);
  assert.deepEqual(overridesKeyed.sort(), ['prop-rent-home', 'prop-tax-home']);

  const once = convertPropertySeries([chk, home], [], '2026-12-10', ref)!;
  assert.deepEqual(once.added.map(item => [item.id, item.isSynthetic ?? false]).sort(), [['prop-rent-home', false], ['prop-tax-home', false]], 'same ids, so forecast edits stay attached');
  assert.equal(once.accounts.find(a => a.id === 'home')?.propertySeriesConvertedOn, '2026-12-10');
  assert.equal(convertPropertySeries(once.accounts, once.recurring, '2026-12-11', ref), null, 'runs once');
  assert.deepEqual(generateSyntheticPropertyTransactions(once.accounts, ref), [], 'nothing generated from details any more');

  // Removing the rent from Planning is respected: it is not put back, and the property page offers it as a draft.
  const withoutRent = once.recurring.filter(item => item.id !== 'prop-rent-home');
  assert.equal(convertPropertySeries(once.accounts, withoutRent, '2026-12-12', ref), null);
  const converted = once.accounts.find(a => a.id === 'home')!;
  assert.deepEqual(propertyForecastDrafts(converted, withoutRent, ref).map(d => [d.type, d.amount]), [['income', 1500]]);
  assert.deepEqual(propertyForecastDrafts(converted, once.recurring, ref), []);
});

test('D-AT-09 an existing recurring item with the same id is kept as you edited it', () => {
  const edited = { id: 'prop-tax-home', accountId: 'chk', description: 'Tax (mine)', amount: 1300, type: 'expense', currency: 'EUR', frequency: 'yearly', startDate: '2027-03-01', nextDueDate: '2027-03-01', weekendAdjustment: 'on' } as RecurringTransaction;
  const result = convertPropertySeries([home], [edited], '2026-12-10', new Date(2026, 11, 10))!;
  assert.deepEqual(result.recurring.find(item => item.id === 'prop-tax-home'), edited);
  assert.deepEqual(result.added.map(item => item.id), ['prop-rent-home']);
});
