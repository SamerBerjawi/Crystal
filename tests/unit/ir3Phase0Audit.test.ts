import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Category, FinancialGoal, Invoice, InvestmentTransaction, LoanPaymentOverrides, PriceHistoryEntry, Transaction, Warrant } from '../../types';
import { buildHoldingsOverview, realizedGains } from '../../utils/investments';
import { buildPerformance } from '../../utils/investmentMetrics';
import { buildPortfolioHistory } from '../../utils/portfolioHistory';
import { buildBenchmark } from '../../utils/benchmark';
import { buildReport, monthsInPeriod, NO_FILTERS } from '../../utils/reportsModel';
import { detectTrips } from '../../utils/trips';
import { buildTaxSummary, salesInRange } from '../../utils/taxPack';
import { TAX_COUNTRIES } from '../../utils/taxCountries';
import { debtsAndGoals } from '../../utils/challengesModel';
import { longestNoSpendStreak } from '../../utils/wrappedModel';
import { invoiceLedgerStatus, visibleDocuments } from '../../utils/invoicesModel';
import { actualAnalyticsTransactions, economicLoanTransactions } from '../../utils/balanceEngine';
import { exceedsAvailableShares } from '../../utils/saleQuantity';

// Synthetic test helpers only — zero real user data.
const makeAccount = (overrides: Partial<Account> & Pick<Account, 'id' | 'name' | 'type' | 'balance' | 'currency'>): Account => ({
  ...overrides,
});

const makeTx = (overrides: Partial<Transaction> & Pick<Transaction, 'id' | 'accountId' | 'amount' | 'date' | 'description'>): Transaction => ({
  category: 'General',
  type: overrides.amount < 0 ? 'expense' : 'income',
  currency: 'EUR',
  ...overrides,
});

describe('IR-3.0 Phase 0 — Prior Integrity Regression Gates', () => {
  it('excludes pending and future transactions from actualAnalyticsTransactions', () => {
    const txs: Transaction[] = [
      makeTx({ id: 't1', accountId: 'chk', amount: -50, date: '2026-06-10', description: 'Booked' }),
      makeTx({ id: 't2', accountId: 'chk', amount: -30, date: '2026-06-10', description: 'Pending', isPending: true }),
      makeTx({ id: 't3', accountId: 'chk', amount: -40, date: '2026-06-20', description: 'Future' }),
    ];
    const actual = actualAnalyticsTransactions(txs, '2026-06-15');
    assert.deepEqual(actual.map(t => t.id), ['t1']);
  });

  it('decomposes mortgage principal vs economic interest in economicLoanTransactions', () => {
    const accounts: Account[] = [
      makeAccount({ id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR' }),
      makeAccount({ id: 'loan1', name: 'Mortgage', type: 'Loan', balance: -200000, currency: 'EUR' }),
    ];
    const txs: Transaction[] = [
      makeTx({ id: 'p1', accountId: 'chk', amount: -1650, date: '2026-06-01', description: 'Mortgage', transferId: 'tr-1', type: 'expense', category: 'Housing' }),
      makeTx({ id: 'p2', accountId: 'loan1', amount: 1650, principalAmount: 1149, date: '2026-06-01', description: 'Mortgage', transferId: 'tr-1', type: 'income', category: 'Housing' }),
    ];
    const econ = economicLoanTransactions(txs, accounts);
    const interestRow = econ.find(t => t.accountId === 'chk');
    assert.ok(interestRow, 'expected economic interest leg on checking');
    assert.equal(Math.abs(interestRow.amount), 501);
  });

  it('clamps tiny fractional sale overshoot only within tolerance and flags real oversells', () => {
    assert.equal(exceedsAvailableShares(0.566, 0.565786), false);
    assert.equal(exceedsAvailableShares(11, 10), true);
  });

  it('invoiceLedgerStatus distinguishes manual paid flag from missing/partial ledger evidence', () => {
    const inv: Invoice = {
      id: 'inv-1',
      type: 'invoice',
      direction: 'sent',
      status: 'paid',
      number: 'INV-100',
      entityName: 'Client A',
      date: '2026-06-01',
      dueDate: '2026-06-15',
      items: [],
      subtotal: 100,
      globalDiscountValue: 0,
      taxRate: 0,
      taxAmount: 0,
      total: 100,
      currency: 'EUR',
      linkedTransactionId: 'tx-part',
    };
    const txs: Transaction[] = [
      makeTx({ id: 'tx-part', accountId: 'chk', amount: 40, date: '2026-06-10', description: 'Partial', linkedInvoiceId: 'inv-1' }),
    ];
    assert.equal(invoiceLedgerStatus(inv, txs, new Set(['tx-part'])), 'Partially settled');
  });
});

describe('IR-3.0 Phase 0 — Baseline Audit Characterization (INV-01..18 & RPT-01..20)', () => {
  it('INV-01/INV-11: historical returns currently convert at single toEur callback (no date-specific FX)', () => {
    const trades: InvestmentTransaction[] = [
      { id: 'b1', symbol: 'AAPL', name: 'Apple', quantity: 10, price: 100, date: '2025-01-10', type: 'buy', currency: 'USD' },
      { id: 's1', symbol: 'AAPL', name: 'Apple', quantity: 10, price: 100, date: '2025-06-10', type: 'sell', currency: 'USD' },
    ];
    // toEur only accepts (amount, currency) — no date parameter
    const res = realizedGains(trades, [], (amt, cur) => (cur === 'USD' ? amt * 0.95 : amt), () => 'USD', '2026-06-15');
    assert.equal(res.total, 0);
  });

  it('INV-02/INV-03: symbol-keyed holdings collapse across multiple broker accounts', () => {
    const accounts: Account[] = [
      makeAccount({ id: 'b1', name: 'Broker A VWCE', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE', subType: 'ETF' }),
      makeAccount({ id: 'b2', name: 'Broker B VWCE', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE', subType: 'ETF' }),
    ];
    const trades: InvestmentTransaction[] = [
      { id: 't1', symbol: 'VWCE', name: 'Vanguard', quantity: 40, price: 100, date: '2026-01-10', type: 'buy', currency: 'EUR' },
      { id: 't2', symbol: 'VWCE', name: 'Vanguard', quantity: 60, price: 110, date: '2026-02-10', type: 'buy', currency: 'EUR' },
    ];
    const overview = buildHoldingsOverview(accounts, trades, [], { VWCE: 120 }, { today: '2026-06-15' });
    // Baseline collapses into 1 holding keyed by symbol without per-account position tracking
    assert.equal(overview.holdings.length, 1);
    assert.equal(overview.holdings[0].quantity, 100);
  });

  it('INV-04/INV-05: portfolioHistory backfills current quantity for untraded holdings across history', () => {
    const history = buildPortfolioHistory({
      holdings: [{ symbol: 'PENS', type: 'Standard', quantity: 10, currentPrice: 100 }],
      warrants: [],
      investmentTransactions: [],
      allSegments: true,
      priceHistoryFor: (): PriceHistoryEntry[] => [
        { date: '2026-01-01', price: 90 },
        { date: '2026-06-01', price: 100 },
      ],
      prices: { PENS: 100 },
      nonSymbolAccounts: [],
      transactionsByAccount: {},
      toEur: v => v,
      currentValuation: 1000,
      today: '2026-06-15',
    });
    // Baseline assigns current quantity (10) back to Jan 1 without an opening snapshot
    assert.equal(history[0].price, 900);
  });

  it('INV-06: realizedGains flags oversells in invalidSaleIds and omits them from sales', () => {
    const trades: InvestmentTransaction[] = [
      { id: 'b1', symbol: 'XYZ', name: 'XYZ', quantity: 10, price: 10, date: '2026-01-10', type: 'buy', currency: 'EUR' },
      { id: 's1', symbol: 'XYZ', name: 'XYZ', quantity: 11, price: 12, date: '2026-02-10', type: 'sell', currency: 'EUR' },
    ];
    const res = realizedGains(trades, [], v => v, () => 'EUR', '2026-06-15');
    assert.deepEqual(res.invalidSaleIds, ['s1']);
    assert.equal(res.sales.length, 0);
  });

  it('INV-08/INV-13: buildPerformance computes XIRR from security trades only and has no TWR field', () => {
    const accounts = [makeAccount({ id: 'a1', name: 'ABC', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'ABC', subType: 'Stock' })];
    const trades: InvestmentTransaction[] = [
      { id: 'b1', symbol: 'ABC', name: 'ABC', quantity: 10, price: 100, date: '2025-01-01', type: 'buy', currency: 'EUR' },
    ];
    const overview = buildHoldingsOverview(accounts, trades, [], { ABC: 110 }, { today: '2026-06-15' });
    const perf = buildPerformance({
      trades,
      holdings: overview.holdings,
      totalPortfolioValue: overview.totalValue,
      today: new Date(2026, 5, 15),
    });
    assert.equal('twr' in perf.portfolio, false);
    assert.equal(perf.portfolio.flows.length, 1);
  });

  it('INV-12: buildBenchmark flags startsBeforeData and prices pre-coverage flows at first quote', () => {
    const bm = buildBenchmark({
      flows: [{ date: '2025-01-01', amount: -1000 }],
      series: [
        { date: '2025-06-01', close: 100 },
        { date: '2026-06-01', close: 120 },
      ],
      yourValue: 1300,
      yourXirr: 0.2,
    });
    assert.ok(bm);
    assert.equal(bm.startsBeforeData, true);
    assert.equal(bm.indexValue, 1200);
  });

  it('RPT-02: monthsInPeriod uses 30.44 average-month days for partial months', () => {
    const months = monthsInPeriod('2026-06-01', '2026-06-15');
    assert.ok(Math.abs(months - 15 / 30.44) < 1e-6);
  });

  it('RPT-04/RPT-06: detectTrips uses date-keyed trip:<start> id and ignores refunds', () => {
    const txs: Transaction[] = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeTx({ id: `be-${i}`, accountId: 'chk', amount: -20, date: `2026-01-0${i + 1}`, description: 'Local', country: 'Belgium', merchant: `Shop ${i}` }),
      ),
      makeTx({ id: 'fr-1', accountId: 'chk', amount: -100, date: '2026-06-10', description: 'Hotel', country: 'France', city: 'Paris', merchant: 'Hotel Paris' }),
      makeTx({ id: 'fr-2', accountId: 'chk', amount: -50, date: '2026-06-11', description: 'Dinner', country: 'France', city: 'Paris', merchant: 'Bistro' }),
      makeTx({ id: 'fr-refund', accountId: 'chk', amount: 40, date: '2026-06-12', description: 'Refund', country: 'France', city: 'Paris', merchant: 'Hotel Paris', type: 'income', category: 'Travel' }),
    ];
    const trips = detectTrips(txs);
    assert.equal(trips.length, 1);
    assert.equal(trips[0].id, 'trip:2026-06-10');
    assert.equal(trips[0].spend, 150); // refund ignored
  });

  it('RPT-08/RPT-09/RPT-10/RPT-11: invoices mix sent/received, taxPack oversale skips and uses regex income detection', () => {
    const docs: Invoice[] = [
      { id: '1', type: 'invoice', direction: 'sent', status: 'sent', number: 'S-1', entityName: 'Client', date: '2026-06-01', items: [], subtotal: 100, globalDiscountValue: 0, taxRate: 0, taxAmount: 0, total: 100, currency: 'EUR' },
      { id: '2', type: 'invoice', direction: 'received', status: 'sent', number: 'R-1', entityName: 'Vendor', date: '2026-06-02', items: [], subtotal: 50, globalDiscountValue: 0, taxRate: 0, taxAmount: 0, total: 50, currency: 'EUR' },
    ];
    assert.equal(visibleDocuments(docs, 'invoice', 'all', '', '2026-06-15').length, 2);

    const sales = salesInRange(
      [
        { id: 'b1', symbol: 'X', name: 'X', quantity: 5, price: 10, date: '2026-01-01', type: 'buy', currency: 'EUR' },
        { id: 's1', symbol: 'X', name: 'X', quantity: 8, price: 20, date: '2026-03-01', type: 'sell', currency: 'EUR' },
      ],
      '2026-01-01',
      '2026-12-31',
      v => v,
      'fifo',
    );
    assert.equal(sales.length, 0);

    const be = TAX_COUNTRIES.find(c => c.code === 'BE')!;
    const summary = buildTaxSummary({
      year: 2026,
      country: be,
      transactions: [
        makeTx({ id: 'div1', accountId: 'chk', amount: 100, date: '2026-05-01', description: 'Quarterly dividend payout', category: 'Salary', type: 'income' }),
      ],
      investmentTransactions: [],
      toMain: v => v,
    });
    assert.equal(summary.investmentIncomeTotal, 100); // matched by description regex
  });

  it('RPT-12/RPT-17: challenges subtracts interest from totalCost and wrapped counts empty history as no-spend', () => {
    const accounts: Account[] = [
      makeAccount({
        id: 'loan1',
        name: 'Home Loan',
        type: 'Loan',
        balance: -10000,
        currency: 'EUR',
        principalAmount: 10000,
        interestRate: 6,
        duration: 12,
        loanStartDate: '2026-01-01',
      }),
    ];
    const txs: Transaction[] = [
      makeTx({ id: 'lp1', accountId: 'loan1', amount: 860.66, principalAmount: 810.66, interestAmount: 50, date: '2026-02-01', description: 'Installment 1', type: 'income', category: 'Housing' }),
    ];
    const res = debtsAndGoals(accounts, txs, [], {});
    assert.equal(res.debts.length, 1);
    assert.ok(res.debts[0].paidInterest > 0);
    // Baseline subtracts paidPrincipal AND paidInterest from total schedule cost (P+I)
    assert.ok(res.debts[0].remaining < res.debts[0].total);

    const streak = longestNoSpendStreak(new Set<string>(), new Date(2026, 0, 1), new Date(2026, 0, 31));
    assert.equal(streak.noSpendDays, 31);
  });
});
