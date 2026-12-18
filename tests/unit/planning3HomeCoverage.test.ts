import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment } from '../../types';
import { computeDashboardForecast } from '../../utils/dashboardModel';
import { getMainCurrency, toLocalISOString } from '../../utils';

test('Home identifies excluded cash movements when exchange rates are unavailable', () => {
  const account: Account = { id: 'cash', name: 'Cash', currency: getMainCurrency(), type: 'Checking', balance: 100 };
  const payment: BillPayment = { id: 'payment', accountId: account.id, description: 'Payment', currency: 'XOF',
    type: 'payment', status: 'unpaid', amount: -80, dueDate: toLocalISOString(new Date()) };
  const { next30Raw } = computeDashboardForecast({
    accounts: [account], selectedAccounts: [account], transactions: [], loanPaymentOverrides: {},
    recurringTransactions: [], financialGoals: [], activeGoalIds: [], billsAndPayments: [payment],
    warrants: [], recurringTransactionOverrides: [], forecastDuration: '3M', conversionRates: { [account.currency]: 1 },
  });
  assert.deepEqual(next30Raw.coverage?.missingRates, ['XOF']);
  assert.equal(next30Raw.lowest?.value, 100);
});
