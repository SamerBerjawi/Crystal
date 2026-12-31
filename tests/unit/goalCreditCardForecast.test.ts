import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, FinancialGoal } from '../../types';
import { creditCardStatementDueDate } from '../../utils/creditCardModel';
import { goalAccounts } from '../../utils/goalsModel';
import { projectBalances } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};

const eur = makeConverter('EUR', { EUR: 1 });

test('creditCardStatementDueDate maps a charge date to the containing statement due date', () => {
  const standardCard: Account = {
    id: 'cc-std', name: 'Visa', type: 'Credit Card', balance: 0, currency: 'EUR',
    statementStartDate: 1, paymentDate: 20, settlementAccountId: 'chk',
  };
  assert.equal(creditCardStatementDueDate(standardCard, '2027-01-15'), '2027-02-20');
  assert.equal(creditCardStatementDueDate(standardCard, '2027-01-31'), '2027-02-20');
  assert.equal(creditCardStatementDueDate(standardCard, '2027-02-01'), '2027-03-20');

  const midMonthCard: Account = {
    id: 'cc-mid', name: 'Mastercard', type: 'Credit Card', balance: 0, currency: 'EUR',
    statementStartDate: 25, paymentDate: 15, settlementAccountId: 'chk',
  };
  assert.equal(creditCardStatementDueDate(midMonthCard, '2027-01-10'), '2027-02-15');
  assert.equal(creditCardStatementDueDate(midMonthCard, '2027-01-26'), '2027-03-15');

  const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' };
  assert.equal(creditCardStatementDueDate(checking, '2027-01-15'), null);
});

test('goalAccounts includes open credit cards and excludes closed cards and loans', () => {
  const accounts: Account[] = [
    { id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR' },
    { id: 'cc-open', name: 'Visa', type: 'Credit Card', balance: -200, currency: 'EUR' },
    { id: 'cc-closed', name: 'Old Card', type: 'Credit Card', balance: 0, currency: 'EUR', status: 'closed' },
    { id: 'loan', name: 'Mortgage', type: 'Loan', balance: -100000, currency: 'EUR' },
    { id: 'liab', name: 'Tax', type: 'Other Liabilities', balance: -500, currency: 'EUR' },
  ];
  assert.deepEqual(goalAccounts(accounts).map(a => a.id), ['chk', 'cc-open']);
});

test('forecast translates a credit-card goal to its settlement account on the statement due date', () => {
  const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 2000, currency: 'EUR' };
  const card: Account = {
    id: 'cc', name: 'Visa', type: 'Credit Card', balance: 0, currency: 'EUR',
    statementStartDate: 1, paymentDate: 20, settlementAccountId: 'chk',
  };
  const goal: FinancialGoal = {
    id: 'g-trip', name: 'Flights', type: 'one-time', goalCategory: 'expense', transactionType: 'expense',
    amount: 600, currentAmount: 0, currency: 'EUR', date: '2027-01-15', paymentAccountId: 'cc',
  };

  // Even when Forecast is filtered to Checking only, allAccounts resolves the card's settlement link.
  const proj = projectBalances({
    accounts: [checking],
    allAccounts: [checking, card],
    startBalances: { chk: 2000 },
    occurrences: [],
    goals: [goal],
    activeGoalIds: ['g-trip'],
    today: d('2026-12-31'),
    end: d('2027-03-31'),
    convert: eur,
  });

  // Checking is untouched on the purchase date (Jan 15) and charged on the statement due date (Feb 20).
  assert.equal(proj.days.find(day => day.date === '2027-01-15')!.total, 2000);
  assert.equal(proj.days.find(day => day.date === '2027-02-19')!.total, 2000);
  assert.equal(proj.days.find(day => day.date === '2027-02-20')!.total, 1400);

  const evt = proj.events.find(e => e.goalId === 'g-trip')!;
  assert.equal(evt.date, '2027-02-20');
  assert.equal(evt.dueDate, '2027-01-15');
  assert.equal(evt.accountId, 'chk');
  assert.equal(evt.description, 'Flights (via Visa)');
});
