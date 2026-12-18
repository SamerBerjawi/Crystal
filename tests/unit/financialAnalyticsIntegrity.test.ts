import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { computeAccount90dSparkline, computeCashSegmentNetFlow } from '../../utils/accountsModel';

test('a split purchase moves cash once in account history and rolling cash flow', () => {
  const account: Account = { id: 'cash', type: 'Checking', name: 'Cash', currency: 'EUR', balance: 900 };
  const parent: Transaction = { id: 'purchase', accountId: 'cash', type: 'expense', amount: -100, currency: 'EUR', date: '2026-12-01', description: 'Purchase', category: 'Shopping', isSplitParent: true };
  const rows = [parent, ...[-60, -40].map((amount, i) => ({ ...parent, id: String(i), amount, isSplitParent: false, parentTransactionId: parent.id }))];
  const options = { referenceDate: new Date(2026, 11, 3) };
  const { sparklineData } = computeAccount90dSparkline(account, rows, undefined, options);
  assert.equal(sparklineData[0].value, 1000);
  assert.equal(sparklineData.at(-1)?.value, 900);
  assert.equal(computeCashSegmentNetFlow([account], rows, 30, options), -100);
});

import { actualAnalyticsTransactions, economicLoanTransactions } from '../../utils/balanceEngine';
import { buildReport, reportCashFlow, NO_FILTERS } from '../../utils/reportsModel';
import { buildHoldingsOverview, realizedGains } from '../../utils/investments';
import { buildPortfolioHistory } from '../../utils/portfolioHistory';
import { valuedAssetAt } from '../../utils/accountPagesModel';
import { invoiceLedgerStatus } from '../../utils/invoicesModel';
import type { Budget, Invoice, InvestmentTransaction } from '../../types';

const today = '2026-03-04';
const period = { ...NO_FILTERS, startDate: '2026-03-01', endDate: '2026-03-31' };
function row(id: string, amount: number, extra: Partial<Transaction> = {}): Transaction {
  return { id, date: today, accountId: 'cash', currency: 'EUR', category: 'Shopping', description: id, amount, type: amount < 0 ? 'expense' : 'income', ...extra };
}

test('booked mortgage interest reaches the report once and the stored cash leg keeps its full amount', () => {
  const loan: Account = { id: 'mortgage', type: 'Loan', name: 'Mortgage', currency: 'EUR', balance: -100000 };
  const rows = [row('salary', 5000), row('purchases', -2000), row('payment', -1200, { transferId: 'pair' }),
    row('receipt', 1200, { accountId: loan.id, transferId: 'pair', principalAmount: 750, interestAmount: 450 }),
    row('pending', -300, { isPending: true }), row('tomorrow', -200, { date: '2026-03-05' })];
  const actual = actualAnalyticsTransactions(rows, today);
  const report = buildReport(economicLoanTransactions(actual, [loan]), [], period, false, 'category', today);
  assert.equal(reportCashFlow(actual, new Set(['cash']), period, []).net, 1800);
  assert.equal(report.totalSpend, 2450);
  assert.equal(report.income - report.totalSpend, 2550);
  assert.equal(report.savingsRate, 51);
  assert.equal(actual.filter(tx => tx.accountId === 'cash').reduce((sum, tx) => sum + tx.amount, 0), 1800);
  const cash: Account = { id: 'cash', type: 'Checking', name: 'Cash', balance: 1800, currency: 'EUR' };
  assert.equal(computeCashSegmentNetFlow([cash], rows, 30, { referenceDate: new Date(2026, 2, 4) }), 1800);
  assert.equal(rows[3].principalAmount, 750);
});

test('budget consumption nets refunds and honours the purchase exclusion', () => {
  const rows = [row('ordinary', -400), row('refund', 50), row('one-off', -100, { excludeFromBudget: true })];
  const budget: Budget = { id: 'b', categoryName: 'Shopping', period: 'monthly', amount: 500, currency: 'EUR' };
  const report = buildReport(rows, [budget], period, false, 'category', today, [{ id: 's', classification: 'expense', name: 'Shopping', color: '', subCategories: [] }]);
  assert.equal(report.netSpending, 450);
  assert.equal(report.income, 0);
  assert.equal(report.totalSpend, 500);
  assert.equal(report.budget[0].actualEur, 350);
  assert.equal(report.budget[0].varianceEur, 150);
});

const trade = (date: string, quantity: number, price: number, type: 'buy' | 'sell'): InvestmentTransaction =>
  ({ id: date, symbol: 'S', name: 'Security', date, quantity, price, type });

test('average basis, realised and unrealised gains use the same dated trades', () => {
  const trades = [trade('2026-01-01', 10, 100, 'buy'), trade('2026-02-01', 10, 120, 'buy'), trade(today, 5, 150, 'sell')].reverse();
  const view = buildHoldingsOverview([], trades, [], { S: 140 }, { today });
  assert.equal(view.holdings[0].quantity, 15);
  assert.equal(view.totalCostBasis, 1650);
  assert.equal(view.totalValue, 2100);
  assert.equal(realizedGains(trades, [], undefined, undefined, today).total, 200);
});

test('a sold holding retains its trade and quote values before sale', () => {
  const trades = [trade('2026-01-01', 10, 100, 'buy'), trade('2026-07-01', 10, 130, 'sell')];
  const today = '2026-08-01';
  const view = buildHoldingsOverview([], trades, [], {}, { today });
  const points = buildPortfolioHistory({ holdings: view.holdings, warrants: [], investmentTransactions: trades, allSegments: true,
    priceHistoryFor: () => [{ date: '2026-03-01', price: 120 }], prices: {}, nonSymbolAccounts: [], transactionsByAccount: {},
    currentValuation: view.totalValue, today, toEur: v => v });
  assert.deepEqual(points.map(p => p.price), [1000, 1200, 0, 0]);
  assert.equal(realizedGains(trades, [], undefined, undefined, today).total, 300);
});

test('valuation before property acquisition does not establish ownership', () => {
  const house = { balance: 240000, purchaseDate: '2026-06-01', purchasePrice: 220000, priceHistory: [{ date: '2026-01-01', price: 200000 }] };
  assert.equal(valuedAssetAt(house, today), 0);
  assert.equal(valuedAssetAt(house, '2026-07-01'), 220000);
});

test('invoice document status survives linked amount edits, reversal and deletion', () => {
  const invoice = { id: 'inv', direction: 'sent', status: 'paid', total: 100, currency: 'EUR', linkedTransactionId: 'receipt' } as Invoice;
  const receipt = row('receipt', 100, { linkedInvoiceId: 'inv' });
  assert.equal(invoiceLedgerStatus(invoice, [receipt], new Set(['receipt'])), 'Settled in ledger');
  assert.equal(invoiceLedgerStatus(invoice, [{ ...receipt, amount: 25 }], new Set(['receipt'])), 'Partially settled');
  assert.equal(invoiceLedgerStatus(invoice, [receipt], new Set()), 'No booked payment');
  assert.equal(invoiceLedgerStatus(invoice, [], new Set()), 'Linked payment missing');
  assert.equal(invoice.status, 'paid');
});

import { buildPerformance } from '../../utils/investmentMetrics';
import { buildRecap, weekOf } from '../../utils/weeklyRecap';
import { buildWrapped } from '../../utils/wrappedModel';

test('performance coverage measures priced holdings against the entire estimated portfolio', () => {
  const trades = [trade('2026-01-01', 650, 100, 'buy'), { ...trade('2026-02-01', 50, 100, 'buy'), symbol: 'U' }];
  const holdings = buildHoldingsOverview([], trades, [], { S: 100 }, { today }).holdings;
  const report = buildPerformance({ trades, holdings, today: new Date(2026, 2, 4), totalPortfolioValue: 100000 });
  assert.equal(report.portfolio.coverage, 0.65);
  assert.equal(report.portfolio.value, 65000);
  assert.equal(report.portfolio.excluded, 1);
});

test('Wednesday actuals and comparison periods exclude later spending', () => {
  const date = new Date(2026, 2, 4);
  const transactions = [row('wed', -50), row('fri', -90, { date: '2026-03-06' }),
    row('previous-wed', -20, { date: '2026-02-25' }), row('previous-fri', -70, { date: '2026-02-27' }),
    row('prior-year', -15, { date: '2025-03-04' }), row('prior-december', -150, { date: '2025-12-01' })];
  const recap = buildRecap({ transactions, accounts: [], categories: [], budgets: [], recurring: [], convert: v => v, week: weekOf(date), today: date });
  assert.equal(recap.spent, 50);
  assert.equal(recap.prevSpent, 20);
  const wrapped = buildWrapped(2026, transactions, [], [], date);
  assert.equal(wrapped.expense, 140);
  assert.equal(wrapped.prevYear?.expense, 15);
});

test('card settlement moves checking by 200 while the purchase counts once as spending', () => {
  const cash: Account = { id: 'cash', type: 'Checking', name: 'Cash', currency: 'EUR', balance: 4800 };
  const card: Account = { id: 'card', type: 'Credit Card', name: 'Card', currency: 'EUR', balance: 0 };
  const txs = [row('purchase', -200, { accountId: card.id }), row('payment', -200, { transferId: 'settlement' }),
    row('receipt', 200, { transferId: 'settlement', accountId: card.id })];
  const report = buildReport(economicLoanTransactions(txs, [cash, card]), [], period, false, 'category', today);
  assert.equal(report.totalSpend, 200);
  assert.equal(reportCashFlow(txs, new Set([cash.id]), period, []).net, -200);
  const options = { referenceDate: new Date(2026, 2, 4) };
  assert.equal(computeAccount90dSparkline(cash, txs, undefined, options).sparklineData[0].value, 5000);
});

test('native grant and legacy EUR purchase retain their denominations under a USD quote', () => {
  const grant = { id: 'g', isin: 'W', name: 'Grant', grantDate: '2026-01-01', quantity: 10, grantPrice: 20, grantCurrency: 'EUR' };
  const txs = [trade('2026-01-01', 10, 100, 'buy')];
  const options = { today, currencyOf: () => 'USD', toEur: (value: number, currency: string) => currency === 'USD' ? value / 2 : value };
  const view = buildHoldingsOverview([], txs, [grant], { S: 200, W: 40 }, options);
  assert.equal(view.investedCapital, 1000);
  assert.equal(view.grantedCapital, 200);
  assert.equal(view.totalValue, 1200);
  const result = buildPerformance({ trades: txs, grants: [grant], holdings: view.holdings, today: new Date(2026, 2, 4), toEur: options.toEur, currencyOf: options.currencyOf });
  assert.equal(result.contributions.net, 1000);
  assert.equal(result.contributions.grants, 200);
  assert.equal(result.contributions.growth, 0);
});
