import test from 'node:test';
import assert from 'node:assert/strict';

import type { BillPayment, InvestmentTransaction } from '../../types';
import {
  buildInvestmentActivityRows,
  eventGroupOf,
  exportInvestmentActivityCsv,
  filterInvestmentActivity,
  groupInvestmentActivity,
} from '../../utils/investmentLedger';
import {
  duplicateInvestmentEventDraft,
  mergeInvestmentEventWithLocks,
  previewInvestmentEventImpact,
} from '../../utils/investmentEventEditor';
import {
  adjustQuoteForSplitIfNeeded,
  allocateSpinOffBasis,
  classifyCorporateAction,
  createInKindTransferEvents,
  createSplitEvent,
  previewSplitImpact,
} from '../../utils/corporateActions';
import {
  applyBrokerageImport,
  previewBrokerageCsvImport,
  undoBrokerageImport,
} from '../../utils/brokerageImport';
import {
  fetchQuoteWithFallback,
  ProviderBudgetTracker,
  withRetryBackoff,
} from '../../utils/marketDataProviders';
import {
  applyBatchQuotes,
  clearManualPriceOverride,
  setManualPriceOverride,
  summarizeQuoteCoverage,
} from '../../utils/quoteManager';
import {
  buildApprovedDividendCommitment,
  summarizeInvestmentIncome,
} from '../../utils/investmentIncome';
import { replayInvestmentPositions } from '../../utils/investmentEngine';

test('IR-201: Investment Ledger builds, filters, groups, and safely exports CSV', () => {
  const txs: InvestmentTransaction[] = [
    {
      id: 'tx-1',
      accountId: 'acc-1',
      symbol: 'VWCE',
      name: '=HYPERLINK("http://bad","Click")',
      quantity: 10,
      price: 100,
      fee: 2.5,
      currency: 'EUR',
      date: '2026-03-10',
      type: 'buy',
      eventType: 'buy',
      status: 'booked',
    },
    {
      id: 'tx-2',
      accountId: 'acc-1',
      symbol: 'VWCE',
      name: 'Vanguard FTSE All-World',
      quantity: 1,
      price: 45,
      withholding: 6.75,
      currency: 'EUR',
      date: '2026-03-15',
      type: 'buy',
      eventType: 'dividend',
      status: 'booked',
    },
    {
      id: 'tx-3',
      accountId: 'acc-2',
      symbol: 'AAPL',
      name: 'Apple Inc.',
      quantity: 2,
      price: 200,
      currency: 'USD',
      date: '2099-01-01',
      type: 'buy',
      eventType: 'buy',
      status: 'future',
    },
  ];

  const rows = buildInvestmentActivityRows({
    trades: txs,
    warrants: [],
    accounts: [{ id: 'acc-1', name: 'Degiro', type: 'Investment', balance: 0, currency: 'EUR' }],
    today: '2026-04-01',
  });
  assert.equal(rows[0].id, 'tx-3');
  assert.equal(eventGroupOf(rows[1].eventType), 'income');
  assert.equal(rows[2].netNative, 1002.5);

  const incomeOnly = filterInvestmentActivity(rows, { eventGroup: 'income' });
  assert.equal(incomeOnly.length, 1);
  assert.equal(incomeOnly[0].id, 'tx-2');

  const grouped = groupInvestmentActivity(rows, 'account');
  assert.equal(grouped.length, 2);

  const csv = exportInvestmentActivityCsv(rows, 'EUR');
  assert.ok(csv.includes(`"'=HYPERLINK`), 'CSV export neutralizes formula injection');
});

test('IR-202 & AT-019 / AT-038: Event editor computes exact cash/fees and protects locked fields', () => {
  const impact = previewInvestmentEventImpact({
    eventType: 'buy',
    quantity: 10,
    price: 120,
    fee: 2.5,
    currency: 'EUR',
  });
  assert.equal(impact.grossAmountNative, 1200);
  assert.equal(impact.netCashDeltaNative, -1202.5);
  assert.equal(impact.acquisitionBasisNative, 1202.5);

  const existing: InvestmentTransaction = {
    id: 'tx-locked',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    quantity: 10,
    price: 185.25,
    fee: 1.5,
    currency: 'USD',
    date: '2026-02-01',
    type: 'buy',
    eventType: 'buy',
    lockedFields: ['price', 'fee'],
  };

  const draft = duplicateInvestmentEventDraft(existing, '2026-03-01');
  assert.equal(draft.date, '2026-03-01');
  assert.equal((draft as Record<string, unknown>).id, undefined);

  const { merged, conflicts } = mergeInvestmentEventWithLocks(existing, {
    price: 190,
    fee: 5,
    notes: 'Synced memo',
  });
  assert.equal(merged.price, 185.25);
  assert.equal(merged.fee, 1.5);
  assert.equal(merged.notes, 'Synced memo');
  assert.equal(conflicts.length, 2);
});

test('IR-203 & AT-025 / AT-026 / AT-027 / AT-016: Corporate actions preserve basis and flag unsupported events', () => {
  const splitPreview = previewSplitImpact(10, 200, 2, 1);
  assert.equal(splitPreview.postSplitQuantity, 20);
  assert.equal(splitPreview.postSplitUnitCost, 100);
  assert.equal(splitPreview.totalCostPreserved, 2000);

  const splitEvt = createSplitEvent({
    symbol: 'NVDA',
    accountId: 'acc-1',
    date: '2026-04-01',
    numerator: 2,
    denominator: 1,
  });
  assert.equal(splitEvt.eventType, 'split');

  const transferPair = createInKindTransferEvents({
    symbol: 'VWCE',
    sourceAccountId: 'acc-a',
    targetAccountId: 'acc-b',
    quantity: 25,
    unitCostNative: 110,
    currency: 'EUR',
    date: '2026-05-01',
  });
  assert.equal(transferPair.transferOut.eventType, 'transfer_out');
  assert.equal(transferPair.transferIn.eventType, 'transfer_in');
  assert.equal(transferPair.transferOut.linkedTransferId, transferPair.transferIn.linkedTransferId);

  const spinOff = allocateSpinOffBasis({
    parentSymbol: 'GE',
    parentBasisTotal: 1000,
    childSymbol: 'GEV',
    childQuantity: 5,
    parentFairValueAllocationRatio: 0.75,
    currency: 'USD',
    date: '2026-04-02',
  });
  assert.equal(spinOff.parentRemainingBasis, 750);
  assert.equal(spinOff.childAllocatedBasis, 250);
  assert.equal(spinOff.childOpeningEvent.price, 50);

  const unsupported = classifyCorporateAction('complex_merger_with_boot');
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.normalizedType, 'correction');
  assert.equal((unsupported as { requiresManualReview: boolean }).requiresManualReview, true);

  assert.equal(adjustQuoteForSplitIfNeeded({ date: '2024-01-01', price: 100, adjusted: true }, 2), 100);
  assert.equal(adjustQuoteForSplitIfNeeded({ date: '2024-01-01', price: 200, adjusted: false }, 2), 100);
});

test('IR-204 & AT-036 / AT-037 / AT-039: Brokerage import deduplicates re-imports, keeps genuine identical trades, and protects edits on rollback', () => {
  const csvWithDuplicatesAndGenuinePairs = [
    'Date,Action,Symbol,Quantity,Price,Fee,Currency',
    '2026-03-01,Buy,VWCE,5,110.50,1.50,EUR',
    '2026-03-01,Buy,VWCE,5,110.50,1.50,EUR',
    '2026-03-02,Dividend,VWCE,1,12.00,0,EUR',
  ].join('\n');

  const firstPreview = previewBrokerageCsvImport(csvWithDuplicatesAndGenuinePairs, {
    defaultAccountId: 'acc-1',
  });
  assert.equal(firstPreview.readyCount, 3, 'Two identical genuine trades in one file both stay ready (AT-037)');
  assert.equal(firstPreview.duplicateCount, 0);

  const applied1 = applyBrokerageImport([], firstPreview, 'batch-1');
  assert.equal(applied1.added.length, 3);

  // AT-036: Re-importing exact same CSV flags all 3 as duplicates
  const secondPreview = previewBrokerageCsvImport(csvWithDuplicatesAndGenuinePairs, {
    defaultAccountId: 'acc-1',
    existingTransactions: applied1.transactions,
  });
  assert.equal(secondPreview.readyCount, 0);
  assert.equal(secondPreview.duplicateCount, 3);

  // AT-039: User edits/locks one row from batch-1, then triggers rollback
  const withUserEdit = applied1.transactions.map((tx, index) =>
    index === 0 ? { ...tx, notes: 'Verified lot', lockedFields: ['notes'] } : tx
  );
  const rolledBack = undoBrokerageImport(withUserEdit, 'batch-1');
  assert.equal(rolledBack.removedIds.length, 2);
  assert.equal(rolledBack.preservedEditedIds.length, 1);
  assert.equal(rolledBack.transactions.length, 1);
  assert.equal(rolledBack.transactions[0].notes, 'Verified lot');
});

test('IR-205 & AT-052: Provider budget tracker, retry/backoff, and offline cached fallback work deterministically', async () => {
  let clock = 10_000;
  const budget = new ProviderBudgetTracker(() => clock);
  for (let i = 0; i < 8; i++) {
    assert.equal(budget.canRequest('twelve_data').allowed, true);
    budget.recordRequest('twelve_data');
  }
  assert.equal(budget.canRequest('twelve_data').allowed, false);
  clock += 61_000;
  assert.equal(budget.canRequest('twelve_data').allowed, true);

  let attempts = 0;
  const result = await withRetryBackoff(
    async () => {
      attempts++;
      if (attempts < 2) throw new Error('Transient timeout');
      return 42;
    },
    { maxAttempts: 3, baseDelayMs: 1, sleepFn: async () => {} }
  );
  assert.equal(result, 42);
  assert.equal(attempts, 2);

  // Rate-limit failure -> cached fallback (AT-052)
  const fallback = await fetchQuoteWithFallback(
    {
      symbol: 'VWCE',
      date: '2026-04-10',
      currency: 'EUR',
      twelveDataApiKey: 'demo-key',
      cachedHistory: [{ date: '2026-04-08', price: 118.4, source: 'twelvedata', currency: 'EUR' }],
    },
    {
      twelveDataFetcher: async () => {
        throw new Error('Twelve Data rate limit reached: 429');
      },
      sleepFn: async () => {},
    }
  );
  assert.equal(fallback.status, 'cached_fallback');
  assert.equal(fallback.price, 118.4);
  assert.equal(fallback.observedAt, '2026-04-08');
});

test('IR-206 & AT-013 / AT-014 / AT-015: Batch quotes respect manual locks and preserve zero-valued vs missing quotes', () => {
  const manual = setManualPriceOverride(
    { NVDA: 120 },
    { NVDA: [] },
    { symbol: 'NVDA', date: '2026-04-10', price: 135, currency: 'USD', locked: true }
  );
  const afterRefresh = applyBatchQuotes(
    manual.prices,
    manual.history,
    [
      { symbol: 'NVDA', date: '2026-04-10', price: 142, currency: 'USD', source: 'twelvedata' },
      { symbol: 'BANKRUPT', date: '2026-04-10', price: 0, currency: 'EUR', source: 'zero_terminal' },
    ],
    '2026-04-10'
  );
  assert.equal(afterRefresh.prices.NVDA, 135, 'Locked manual price survives batch refresh');
  assert.deepEqual(afterRefresh.preservedLockedSymbols, ['NVDA']);
  assert.equal(afterRefresh.prices.BANKRUPT, 0, 'Valid zero price preserved');

  const coverage = summarizeQuoteCoverage(
    [
      { symbol: 'NVDA', name: 'NVIDIA', quantity: 5, currentPrice: 135, currency: 'USD', currentValue: 675, totalCost: 500, type: 'Standard' },
      { symbol: 'BANKRUPT', name: 'Zero Corp', quantity: 10, currentPrice: 0, currency: 'EUR', currentValue: 0, totalCost: 500, type: 'Standard' },
      { symbol: 'PRIVATE', name: 'Unquoted Startup', quantity: 10, currentPrice: 0, currency: 'EUR', currentValue: 0, totalCost: 200, type: 'Standard', priceUnavailable: true },
    ],
    afterRefresh.prices,
    afterRefresh.history,
    '2026-04-10'
  );
  assert.equal(coverage.manualLockedCount, 1);
  assert.equal(coverage.zeroValuedCount, 1);
  assert.equal(coverage.unpricedCount, 1);
  assert.deepEqual(coverage.unpricedSymbols, ['PRIVATE']);

  const unlocked = clearManualPriceOverride(afterRefresh.prices, afterRefresh.history, 'NVDA', {
    date: '2026-04-10',
    price: 142,
    source: 'twelvedata',
  });
  assert.equal(unlocked.prices.NVDA, 142);
});

test('IR-207 & AT-028 / AT-029 / AT-030: Dividends, DRIP, accumulating funds, and explicit dividend commitments', () => {
  const txs: InvestmentTransaction[] = [
    {
      id: 'buy-1',
      accountId: 'acc-1',
      symbol: 'DISTETF',
      name: 'Distributing ETF',
      quantity: 10,
      price: 100,
      currency: 'EUR',
      date: '2026-01-10',
      type: 'buy',
      eventType: 'buy',
    },
    {
      id: 'div-1',
      accountId: 'acc-1',
      symbol: 'DISTETF',
      name: 'Distributing ETF',
      quantity: 1,
      price: 100,
      withholding: 15,
      currency: 'EUR',
      date: '2026-03-20',
      type: 'buy',
      eventType: 'dividend',
    },
    {
      id: 'drip-1',
      accountId: 'acc-1',
      symbol: 'DISTETF',
      name: 'Distributing ETF',
      quantity: 0.5,
      price: 100,
      currency: 'EUR',
      date: '2026-03-21',
      type: 'buy',
      eventType: 'reinvestment',
    },
    {
      id: 'acc-buy',
      accountId: 'acc-1',
      symbol: 'IWDA',
      name: 'iShares Core MSCI World Acc',
      quantity: 10,
      price: 90,
      currency: 'EUR',
      date: '2026-01-15',
      type: 'buy',
      eventType: 'buy',
      sourceEvidence: { distributionPolicy: 'accumulating' },
    },
  ];

  const income = summarizeInvestmentIncome({ transactions: txs, reportingCurrency: 'EUR' });
  // AT-028: 100 gross less 15 withholding = 85 net cash
  assert.equal(income.grossDividendsReporting, 100);
  assert.equal(income.withholdingReporting, 15);
  assert.equal(income.netCashDividendsReporting, 85);
  // AT-029: DRIP tracked distinctly as reinvestedIncomeReporting (50), not double-added to netCashDividendsReporting
  assert.equal(income.reinvestedIncomeReporting, 50);
  // AT-030: Accumulating fund notice reports 0 personal dividend cash
  assert.equal(income.accumulatingFundNotices.length, 1);
  assert.equal(income.accumulatingFundNotices[0].reportedCashDividend, 0);

  // Confirm lot creation from DRIP (10 + 0.5 = 10.5 shares)
  const replay = replayInvestmentPositions({ trades: txs, reportingCurrency: 'EUR' });
  const distPos = replay.positions.find(p => p.symbol === 'DISTETF');
  assert.equal(distPos?.quantity, 10.5);

  // Dividend calendar commitment stays blocked unless approved, and creates idempotent single obligation
  assert.throws(() =>
    buildApprovedDividendCommitment(
      {
        id: 'cal-1',
        symbol: 'DISTETF',
        payDate: '2026-06-20',
        expectedGrossAmount: 100,
        expectedWithholdingAmount: 15,
        expectedNetAmount: 85,
        currency: 'EUR',
        status: 'estimated',
        approvedForPlanning: false,
      },
      []
    )
  );

  const approvedEntry = {
    id: 'cal-1',
    symbol: 'DISTETF',
    payDate: '2026-06-20',
    expectedGrossAmount: 100,
    expectedWithholdingAmount: 15,
    expectedNetAmount: 85,
    currency: 'EUR' as const,
    status: 'announced' as const,
    approvedForPlanning: true,
  };
  const firstCommit = buildApprovedDividendCommitment(approvedEntry, [], 'checking-1');
  assert.equal(firstCommit.created, true);
  assert.equal(firstCommit.bills.length, 1);
  assert.equal(firstCommit.commitment.amount, 85);

  const existingBills: BillPayment[] = firstCommit.bills;
  const secondCommit = buildApprovedDividendCommitment(approvedEntry, existingBills, 'checking-1');
  assert.equal(secondCommit.created, false);
  assert.equal(secondCommit.bills.length, 1);
});
