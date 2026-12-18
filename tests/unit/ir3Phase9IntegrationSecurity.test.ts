import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Account, FinancialData, InvestmentTransaction, Transaction, Warrant } from '../../types';
import { calculateAccountTotals } from '../../utils';
import { dataQualityIssues } from '../../utils/dataQuality';
import { migrateInvestmentsAndReportsData } from '../../utils/ir3Migration';
import { computeFinancialMetricsSnapshot } from '../../utils/financialMetricsRegistry';
import { buildCustomAnalyticsReport } from '../../utils/reportsAnalytics';
import { challengeMetrics } from '../../utils/challengesModel';
import { buildWrapped } from '../../utils/wrappedModel';
import { buildEnhancedTaxPack } from '../../utils/taxPackEngine';

const require = createRequire(import.meta.url);
const urlGuard = require('../../server/src/urlGuard.ts');
const logRedaction = require('../../server/src/logRedaction.ts');

test('IR-901 & AT-105: Bank closing balance differing from Crystal balance never emits discrepancy warning or penalty', () => {
  const checking: Account = {
    id: 'chk-1',
    name: 'Checking',
    type: 'Checking',
    balance: 1450.25,
    currency: 'EUR',
    balanceObservation: undefined,
    bankObservation: { amount: 1520.00, currency: 'EUR', observedAt: '2026-04-01' },
  } as Account;

  const issues = dataQualityIssues(
    {
      accounts: [checking],
      transactions: [
        { id: 't1', accountId: 'chk-1', date: '2026-03-10', amount: -45, currency: 'EUR', description: 'Market', category: 'Groceries', type: 'expense' },
      ],
    },
    new Date('2026-04-01T00:00:00'),
  );

  assert.equal(
    issues.some(i => i.title.toLowerCase().includes('reconcil') || i.title.toLowerCase().includes('mismatch') || (i.kind as string).includes('divergence')),
    false,
    'Strict bank closing-balance reconciliation warnings must remain absent (AT-105)'
  );
});

test('IR-901: Canonical parity across Net Worth, Debt, Expenses, Reports, and Challenges', () => {
  const accounts: Account[] = [
    { id: 'chk-1', name: 'Main', type: 'Checking', balance: 5000, currency: 'EUR', ownershipShare: 100 },
    { id: 'loan-1', name: 'Car Loan', type: 'Loan', balance: -12000, principalAmount: 12000, currency: 'EUR' },
  ];
  const txs: Transaction[] = [
    { id: 'e1', accountId: 'chk-1', date: '2026-03-10', amount: -250, currency: 'EUR', description: 'Groceries', category: 'Groceries', type: 'expense' },
    { id: 'i1', accountId: 'chk-1', date: '2026-03-01', amount: 3000, currency: 'EUR', description: 'Payroll', category: 'Salary', type: 'income' },
  ];

  const today = new Date('2026-03-31T00:00:00');
  const totals = calculateAccountTotals(accounts, txs, {}, { referenceDate: today });
  const chal = challengeMetrics(accounts, txs, [], [], today);
  const snapshot = computeFinancialMetricsSnapshot(
    {
      accounts,
      transactions: txs,
      budgets: [],
      expenseCategories: [],
      incomeCategories: [],
      investmentTransactions: [],
      warrants: [],
      loanPaymentOverrides: {},
    },
    { asOfDate: '2026-03-31', startDate: '2026-03-01', endDate: '2026-03-31', reportingCurrency: 'EUR' }
  );
  const customReport = buildCustomAnalyticsReport({
    transactions: txs,
    accounts,
    categories: [],
    filters: { startDate: '2026-03-01', endDate: '2026-03-31', merchant: '', category: 'all', accountId: 'all' },
    todayIso: '2026-03-31',
    primaryDimension: 'category',
    convert: a => a,
    reportingCurrency: 'EUR',
  });

  assert.equal(snapshot.metrics.net_worth.value, totals.netWorth);
  assert.equal(chal.netWorth, totals.netWorth);
  assert.equal(snapshot.metrics.total_liabilities.value, totals.totalDebt);
  assert.equal(chal.totalDebt, totals.totalDebt);
  assert.equal(snapshot.metrics.economic_net_expense.value, customReport.totalAmount);
  assert.equal(customReport.totalAmount, 250);
});

test('IR-902 & AT-108: Repeat migration on synthetic legacy snapshot is idempotent and preserves manual locks & historical records', () => {
  const legacy: FinancialData = {
    accounts: [
      { id: 'inv-1', name: 'Broker', type: 'Investment', subType: 'ETF', balance: 0, currency: 'EUR', symbol: 'VWCE' },
    ],
    transactions: [],
    investmentTransactions: [
      { id: 'it-1', accountId: 'inv-1', symbol: 'VWCE', name: 'Vanguard', quantity: 10, price: 110, currency: 'EUR', date: '2025-05-01', type: 'buy', lockedFields: ['price'] },
    ],
    warrants: [
      { id: 'w-1', isin: 'ACME', name: 'ACME Grant', grantDate: '2025-02-01', quantity: 50, grantPrice: 10, grantCurrency: 'EUR' },
    ],
    manualWarrantPrices: { VWCE: 125 },
    priceHistory: { VWCE: [{ date: '2026-03-01', price: 125, locked: true, source: 'manual' }] },
    preferences: {
      savedReportViews: [{ id: 'v1', name: 'Food', groupBy: 'merchant', startDate: '2026-01-01', endDate: '2026-01-31', merchant: '', category: 'Groceries', accountId: 'all' }],
      investmentPriceConfigs: { VWCE: { currency: 'EUR', locked: true, lockedPrice: 125 } },
    },
  } as unknown as FinancialData;

  const first = migrateInvestmentsAndReportsData(legacy);
  const second = migrateInvestmentsAndReportsData(first.data);

  assert.equal(second.report.changed, false);
  assert.equal(second.report.addedInstruments, 0);
  assert.equal(second.report.addedPositions, 0);
  assert.deepEqual(second.data.investmentTransactions![0].lockedFields, ['price']);
  assert.equal(second.data.priceHistory!.VWCE[0].locked, true);
  assert.equal(second.data.manualWarrantPrices!.VWCE, 125);
  assert.equal(second.data.preferences?.investmentPriceConfigs?.VWCE?.locked, true);
  assert.equal(second.data.preferences?.savedReportViews?.length, 1);
});

test('IR-903 & AT-106 / AT-107 / AT-110: Endpoint authorization isolation, SSRF blocking, and credential log redaction', async () => {
  // AT-107: Private/loopback/metadata URLs rejected by urlGuard
  for (const dangerous of [
    'http://127.0.0.1:8080/secret',
    'http://localhost:3000/api/data',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'file:///etc/passwd',
  ]) {
    assert.throws(() => urlGuard.parsePublicHttpUrl(dangerous), urlGuard.UrlBlockedError, `Expected SSRF block for ${dangerous}`);
    await assert.rejects(() => urlGuard.safeFetchText(dangerous), urlGuard.UrlBlockedError);
  }

  // AT-106: Tax documents & Smart Fetch routes bind every query & encryption context to authenticated userId
  const taxDocsSrc = readFileSync(resolve('server/src/taxDocs.ts'), 'utf8');
  assert.ok(taxDocsSrc.includes('WHERE user_id = $1'), 'taxDocs scopes queries to req.user.id');
  assert.ok(taxDocsSrc.includes('`${userId}:${id}`'), 'taxDocs binds encryption context to userId:docId');
  const indexSrc = readFileSync(resolve('server/src/index.ts'), 'utf8');
  assert.ok(indexSrc.includes('/api/tax-docs') && indexSrc.includes('authenticateToken'), 'tax-docs router protected by auth');
  const smartFetchSrc = readFileSync(resolve('server/src/smartFetcher.ts'), 'utf8');
  assert.ok(smartFetchSrc.includes('authenticateToken') && smartFetchSrc.includes('safeFetchText'), 'smart-fetch requires auth + SSRF guard');

  // AT-110: Secret/credential redaction strips API keys, bearer tokens, and cookies
  const redacted = logRedaction.redactSecrets('Authorization: Bearer supersecret_token_value apikey=TD_SECRET_12345 cookie=sid=abc123');
  assert.ok(!redacted.includes('supersecret_token_value'));
  assert.ok(!redacted.includes('TD_SECRET_12345'));
  assert.ok(!redacted.includes('abc123'));
});

test('AT-111: Core reporting & manual investment analytics function with zero external providers configured', () => {
  const accounts: Account[] = [{ id: 'chk', name: 'Checking', type: 'Checking', balance: 2000, currency: 'EUR' }];
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk', date: '2026-03-01', amount: 2500, currency: 'EUR', description: 'Pay', category: 'Salary', type: 'income' },
    { id: 't2', accountId: 'chk', date: '2026-03-04', amount: -200, currency: 'EUR', description: 'Food', category: 'Groceries', type: 'expense' },
  ];
  const wrapped = buildWrapped(2026, txs, accounts, [], new Date('2026-04-01T00:00:00'), []);
  const tax = buildEnhancedTaxPack({
    year: 2026,
    countryCode: 'BE',
    userConfirmedCountryCode: 'BE',
    transactions: txs,
    investmentTransactions: [] as InvestmentTransaction[],
    warrants: [] as Warrant[],
    toMain: a => a,
    reportingCurrency: 'EUR',
  });
  assert.equal(wrapped.saved, 2300);
  assert.equal(tax.summary.incomeTotal, 2500);
});
