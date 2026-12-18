import test from 'node:test';
import assert from 'node:assert/strict';

import type {
  Account,
  BillPayment,
  HoldingSummary,
  InvestmentInstrument,
  InvestmentTransaction,
  RecurringTransaction,
  Warrant,
} from '../../types';
import {
  buildWealthCommandSummary,
  computeAllocationDrift,
  computeEtfLookthrough,
  computeExposureBreakdown,
} from '../../utils/portfolioAllocation';
import {
  addWatchlistItem,
  buildHoldingsWorkspaceRows,
  exportHoldingsWorkspaceCsv,
  removeWatchlistItem,
} from '../../utils/holdingsWorkspace';
import {
  buildWarrantSummaries,
  deferWarrantTaxInstallment,
} from '../../utils/warrantWorkspace';
import {
  proposeInvestmentContributionCommitment,
  summarizeApprovedInvestmentFunding,
} from '../../utils/investmentFunding';
import { warrantTaxBills } from '../../utils/forecastModel';

const EUR_IDENTITY = (amt: number) => amt;

test('IR-301 & IR-302 & AT-050 / AT-051: Wealth summary, honest unknown geo/sector, ETF look-through, and read-only allocation drift', () => {
  const holdings: HoldingSummary[] = [
    {
      symbol: 'VWCE',
      name: 'Vanguard FTSE All-World',
      quantity: 100,
      totalCost: 10000,
      currentValue: 12000,
      currentPrice: 120,
      currency: 'EUR',
      type: 'Standard',
      subType: 'ETF',
      accountId: 'acc-degiro',
    },
    {
      symbol: 'PRIVATE',
      name: 'Private Note',
      quantity: 10,
      totalCost: 5000,
      currentValue: 5000,
      currentPrice: 500,
      currency: 'USD',
      type: 'Standard',
      subType: 'Other',
      priceUnavailable: true,
    },
  ];

  const instruments: InvestmentInstrument[] = [
    {
      id: 'inst-vwce',
      name: 'Vanguard FTSE All-World',
      assetClass: 'etf',
      aliases: ['VWCE'],
      geographyExposure: { 'North America': 60, Europe: 20 },
      fundDisclosures: {
        asOfDate: '2026-03-31',
        underlyingHoldings: { AAPL: 5, MSFT: 4 },
      },
    },
  ];

  const accounts: Account[] = [
    { id: 'acc-degiro', name: 'Degiro', financialInstitution: 'Degiro', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE' },
  ];

  const geo = computeExposureBreakdown({
    dimension: 'geography',
    holdings,
    accounts,
    instruments,
  });
  // Must NOT infer USD -> United States for PRIVATE or remainder of VWCE (20% of 12000 = 2400 + 5000 = 7400 Unknown)
  const unknownSlice = geo.find(s => s.isUnknown);
  assert.ok(unknownSlice, 'Unverified geography placed into Unknown / Unclassified');
  assert.equal(unknownSlice!.value, 7400);

  const lookthrough = computeEtfLookthrough({ holdings, instruments });
  assert.ok(lookthrough.unknownWeightPct > 50, 'No invented constituent look-through for missing disclosures');
  assert.equal(lookthrough.disclosureDates.VWCE, '2026-03-31');

  const drift = computeAllocationDrift(geo, { 'North America': 50, Europe: 30 }, 17000);
  assert.ok(drift.every(row => row.isHypothetical === true), 'AT-050: Drift calculations are strictly hypothetical');

  const command = buildWealthCommandSummary({
    holdings,
    accounts,
    warrants: [],
    investmentTransactions: [],
    prices: { VWCE: 120 },
    priceHistory: { VWCE: [{ date: '2026-04-01', price: 120, source: 'manual', status: 'manual' }] },
    realizedTotal: 250,
    asOfDate: '2026-04-01',
    reportingCurrency: 'EUR',
  });
  assert.equal(command.marketValue, 17000);
  assert.equal(command.unrealizedGain, 2000); // Priced 12000 - priced cost 10000
  assert.equal(command.coverage.unpricedCount, 1);
});

test('IR-303: Consolidated vs by-account holdings preserve quantity & basis conservation, watchlist stays excluded, CSV is formula-safe', () => {
  const accounts: Account[] = [
    { id: 'acc-1', name: 'Broker A', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE' },
    { id: 'acc-2', name: 'Broker B', type: 'Investment', balance: 0, currency: 'EUR' },
  ];
  const trades: InvestmentTransaction[] = [
    { id: 't1', accountId: 'acc-1', symbol: 'VWCE', name: 'VWCE ETF', quantity: 40, price: 100, currency: 'EUR', date: '2026-01-10', type: 'buy', eventType: 'buy' },
    { id: 't2', accountId: 'acc-2', symbol: 'VWCE', name: '=CMD()', quantity: 60, price: 110, currency: 'EUR', date: '2026-02-10', type: 'buy', eventType: 'buy' },
  ];
  const consolidatedHoldings: HoldingSummary[] = [
    { symbol: 'VWCE', name: '=CMD()', quantity: 100, totalCost: 10600, currentValue: 12000, currentPrice: 120, currency: 'EUR', type: 'Standard', subType: 'ETF' },
  ];

  const byAccRows = buildHoldingsWorkspaceRows({
    holdings: consolidatedHoldings,
    accounts,
    investmentTransactions: trades,
    warrants: [],
    prices: { VWCE: 120 },
    priceHistory: {},
    asOfDate: '2026-04-01',
    toEur: EUR_IDENTITY,
    currencyOf: () => 'EUR',
    viewMode: 'by_account',
  });
  assert.equal(byAccRows.length, 2);
  const sumQty = byAccRows.reduce((s, r) => s + r.quantity, 0);
  const sumCost = byAccRows.reduce((s, r) => s + r.costBasis, 0);
  assert.equal(sumQty, 100);
  assert.equal(sumCost, 10600);

  const csv = exportHoldingsWorkspaceCsv(byAccRows, 'EUR');
  assert.ok(csv.includes(`"'=CMD()`), 'CSV formula neutralized');

  let watchlist = addWatchlistItem([], { symbol: 'msft', name: 'Microsoft', currency: 'USD' }, '2026-04-01');
  assert.equal(watchlist[0].excludedFromNetWorth, true);
  assert.equal(watchlist[0].symbol, 'MSFT');
  watchlist = removeWatchlistItem(watchlist, 'MSFT');
  assert.equal(watchlist.length, 0);
});

test('IR-305 & IR-306 & AT-031..AT-035: Warrants distinguish grant FMV vs personal cost, partial sales, partial/expired/deferred tax terms', () => {
  const checking: Account = { id: 'chk-1', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR' };
  const grant: Warrant = {
    id: 'w-1',
    isin: 'ACME-W',
    name: '=ACME Warrants 2025',
    grantDate: '2025-01-15',
    quantity: 100,
    grantPrice: 10,
    grantCurrency: 'EUR',
    personalCost: 0,
    taxType: 'percentage',
    taxValue: 20,
    taxAmount: 200,
    taxAccountId: 'chk-1',
    taxPayments: [
      { id: 'tp-partial', label: 'Tranche 1', percentage: 50, amount: 100, paidAmount: 40, dueDate: '2026-03-01', status: 'partial', currency: 'EUR' },
      { id: 'tp-expired', label: 'Tranche 2 Expired', percentage: 25, amount: 50, dueDate: '2025-12-31', status: 'expired', currency: 'EUR' },
      { id: 'tp-deferred', label: 'Tranche 3 Deferred', percentage: 25, amount: 50, dueDate: '2026-06-01', status: 'pending', currency: 'EUR' },
    ],
  };

  // AT-035: defer installment 3 without altering contractual dueDate
  const deferredGrant = deferWarrantTaxInstallment(grant, 'tp-deferred', '2026-09-01');

  // AT-032: partial sale of 30 units at 15 EUR
  const warrantSell: InvestmentTransaction = {
    id: 'ws-1',
    symbol: 'ACME-W',
    name: 'ACME Warrants 2025',
    quantity: 30,
    price: 15,
    currency: 'EUR',
    date: '2026-02-15',
    type: 'sell',
    eventType: 'sell',
  };

  const summaries = buildWarrantSummaries({
    warrants: [deferredGrant],
    investmentTransactions: [warrantSell],
    accounts: [checking],
    prices: { 'ACME-W': 16 },
    toEur: EUR_IDENTITY,
    currencyOf: () => 'EUR',
    asOfDate: '2026-04-01',
  });

  assert.equal(summaries.length, 1);
  const s = summaries[0];
  // AT-031: Grant fair value (1000) distinct from personal cash cost (0)
  assert.equal(s.grantFairValueReporting, 1000);
  assert.equal(s.personalCashCostReporting, 0);
  // AT-032: Partial sale allocation (30 sold, 70 remaining, proceeds 450, remaining value 70 * 16 = 1120)
  assert.equal(s.soldQuantity, 30);
  assert.equal(s.remainingQuantity, 70);
  assert.equal(s.realizedProceedsReporting, 450);
  assert.equal(s.currentValueReporting, 1120);
  // AT-033: Partial settlement 40 settled, 60 remaining on tranche 1
  const t1 = s.installments.find(i => i.termId === 'tp-partial')!;
  assert.equal(t1.settledAmount, 40);
  assert.equal(t1.remainingAmount, 60);
  // AT-034: Expired installment does not project into forecast and explicitly warns not a legal waiver
  const t2 = s.installments.find(i => i.termId === 'tp-expired')!;
  assert.equal(t2.projectsIntoForecast, false);
  assert.ok(t2.legalNote?.includes('not a legal waiver'));
  // AT-035: Deferred installment preserves contractualDueDate while forecast bill uses effectiveForecastDate
  const t3 = s.installments.find(i => i.termId === 'tp-deferred')!;
  assert.equal(t3.contractualDueDate, '2026-06-01');
  assert.equal(t3.effectiveForecastDate, '2026-09-01');
  const generatedBills = warrantTaxBills([deferredGrant], [checking], [checking]);
  assert.equal(generatedBills.find(b => b.id === 'warrant-tax-w-1-tp-expired'), undefined);
  assert.equal(generatedBills.find(b => b.id === 'warrant-tax-w-1-tp-deferred')?.dueDate, '2026-09-01');
});

test('IR-307: Investment funding reflects only approved Planning obligations and requires approval to add commitments', () => {
  const accounts: Account[] = [
    { id: 'chk-1', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR' },
    { id: 'inv-1', name: 'Brokerage', type: 'Investment', balance: 0, currency: 'EUR' },
  ];
  const recurring: RecurringTransaction[] = [
    {
      id: 'rec-etf',
      description: 'Monthly VWCE DCA',
      amount: -500,
      type: 'transfer',
      category: 'Investments',
      accountId: 'chk-1',
      toAccountId: 'inv-1',
      frequency: 'monthly',
      startDate: '2026-01-01',
      nextDueDate: '2026-05-01',
      weekendAdjustment: 'on',
      currency: 'EUR',
    },
  ];

  const summary = summarizeApprovedInvestmentFunding({
    bills: [],
    recurringTransactions: recurring,
    accounts,
    toEur: EUR_IDENTITY,
  });
  assert.equal(summary.explicitApprovalRequired, true);
  assert.equal(summary.monthlyApprovedRecurringReporting, 500);

  assert.throws(() =>
    proposeInvestmentContributionCommitment(
      {
        id: 'dca-extra',
        description: 'Extra deposit',
        amount: 300,
        currency: 'EUR',
        dueDate: '2026-05-15',
        fromCashAccountId: 'chk-1',
        toInvestmentAccountId: 'inv-1',
        userApproved: false,
      },
      []
    )
  );

  const approved = proposeInvestmentContributionCommitment(
    {
      id: 'dca-extra',
      description: 'Extra deposit',
      amount: 300,
      currency: 'EUR',
      dueDate: '2026-05-15',
      fromCashAccountId: 'chk-1',
      toInvestmentAccountId: 'inv-1',
      userApproved: true,
    },
    []
  );
  assert.equal(approved.created, true);
  const deduped = proposeInvestmentContributionCommitment(
    {
      id: 'dca-extra',
      description: 'Extra deposit',
      amount: 300,
      currency: 'EUR',
      dueDate: '2026-05-15',
      fromCashAccountId: 'chk-1',
      toInvestmentAccountId: 'inv-1',
      userApproved: true,
    },
    approved.bills
  );
  assert.equal(deduped.created, false);
  const bills: BillPayment[] = deduped.bills;
  assert.equal(bills.length, 1);
});
