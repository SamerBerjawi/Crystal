import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantTools, type AssistantData } from '../../utils/assistantTools';
import type { Account } from '../../types';
import { emptyFinancialData } from '../../demoData';

test('Ask Crystal refuses an affordability verdict when a selected balance needs a missing exchange rate', () => {
  const cash: Account = { id: 'eur', name: 'Euro cash', type: 'Checking', currency: 'EUR', balance: 1000, isPrimary: true };
  const foreign: Account = { ...cash, id: 'foreign', name: 'Synthetic foreign balance', currency: 'XOF', balance: -100000 };
  const data: AssistantData = {
    accounts: [cash, foreign], preferences: { ...emptyFinancialData.preferences, conversionRates: { EUR: 1 } }, today: new Date(2026, 11, 10),
    transactions: [], incomeCategories: [], expenseCategories: [], budgets: [], recurringTransactions: [],
    recurringOverrides: [], bills: [], loanPaymentOverrides: {}, warrants: [], goals: [],
  };
  const tools = buildAssistantTools(data);
  const affordability = tools.find(tool => tool.name === 'can_afford')!.run({ amount: 25 });
  assert.match(JSON.stringify(affordability), /Add exchange rates for XOF/);
  const forecast = tools.find(tool => tool.name === 'forecast')!.run({ days: 7 });
  assert.match(JSON.stringify(forecast), /Forecast coverage is incomplete/);
});
