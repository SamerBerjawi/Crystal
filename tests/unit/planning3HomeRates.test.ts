import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../types';
import { computeDashboardForecast } from '../../utils/dashboardModel';
import { getMainCurrency } from '../../utils';

test('Home recalculates its forecast from the supplied rate snapshot', () => {
  const account: Account = { id: 'foreign', name: 'Cash', currency: 'USD', type: 'Checking', balance: 100 };
  const input = {
    accounts: [account], selectedAccounts: [account], transactions: [], loanPaymentOverrides: {},
    recurringTransactions: [], financialGoals: [], activeGoalIds: [], billsAndPayments: [],
    warrants: [], recurringTransactionOverrides: [], forecastDuration: '3M' as const,
  };
  const forecastAt = (rate: number) => computeDashboardForecast({
    ...input, conversionRates: { [getMainCurrency()]: 1, USD: rate },
  });
  assert.equal(forecastAt(0.25).next30Raw.lowest?.value, 25);
  assert.equal(forecastAt(0.75).next30Raw.lowest?.value, 75);
});
