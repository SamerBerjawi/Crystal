import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Warrant } from '../../types';
import { applyWarrantTaxBillUpdate, archivedWarrantTaxBills, warrantTaxBills } from '../../utils/forecastModel';
import { buildOccurrences } from '../../utils/scheduleModel';

test('P2-03 waived warrant tax terms remain terminal, are visible in Archive and can be restored explicitly', () => {
  const account: Account = { id: 'tax-account', name: 'Tax account', type: 'Checking', currency: 'EUR', balance: 1000 };
  const warrant: Warrant = {
    id: 'grant', name: 'Sample equity grant', isin: 'SAMPLE', grantDate: '2026-01-01', quantity: 1, grantPrice: 100,
    taxAccountId: account.id,
    taxPayments: [{ id: 'tax', label: 'Tax', percentage: 100, amount: 125, currency: 'EUR', dueDate: '2026-12-10', status: 'waived' }],
  };
  assert.deepEqual(warrantTaxBills([warrant], [], [account]), []);
  const archived = archivedWarrantTaxBills([warrant], [account]);
  assert.deepEqual(archived.map(bill => [bill.status, bill.amount, bill.currency]), [['waived', -125, 'EUR']]);
  const today = new Date(2026, 11, 9);
  assert.deepEqual(buildOccurrences({
    recurring: [], overrides: [], accounts: [account], transactions: [], bills: archived, today, from: today, to: new Date(2026, 11, 12),
  }), []);
  const restored = applyWarrantTaxBillUpdate([warrant], { ...archived[0], status: 'unpaid' });
  assert.equal(restored[0].taxPayments?.[0].status, 'pending');
  assert.equal(warrant.taxPayments?.[0].status, 'waived');
  assert.equal(warrantTaxBills(restored, [], [account])[0].amount, -125);
});
