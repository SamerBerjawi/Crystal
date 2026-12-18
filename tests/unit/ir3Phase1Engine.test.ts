import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Category, FinancialData, InvestmentLibrary, InvestmentTransaction, PriceHistoryEntry, Transaction, Warrant } from '../../types';
import { emptyFinancialData } from '../../demoData';
import { setMainCurrency } from '../../utils';
import {
  consolidateByInstrument,
  createInstrument,
  createListing,
  detectInstrumentCollisions,
  emptyInvestmentLibrary,
  resolveInstrumentForSymbol,
} from '../../utils/investmentInstruments';
import { replayInvestmentPositions } from '../../utils/investmentEngine';
import { buildHoldingsOverview, realizedGains } from '../../utils/investments';
import { salesInRange } from '../../utils/taxPack';
import { ecbHistoricalSeriesFrom } from '../../src/services/exchangeRates';
import {
  convertHistoricalAmount,
  emptyHistoricalFxStore,
  mergeEcbHistoricalRates,
  resolveHistoricalFx,
  upsertManualFxOverride,
} from '../../utils/historicalFx';
import {
  effectiveSplitAdjustment,
  resetManualPriceLock,
  resolveQuoteOnDate,
  upsertHistoricalPriceEntry,
} from '../../utils/investmentValuations';
import { buildPortfolioHistoryDetailed } from '../../utils/portfolioHistory';
import { computeFinancialMetric, computeFinancialMetricsSnapshot } from '../../utils/financialMetricsRegistry';
import { buildInvestmentCashLeg, classifyPortfolioBoundaryFlow, validateInvestmentConservation } from '../../utils/investmentRelationships';
import { dataQualityIssues } from '../../utils/dataQuality';
import { migrateInvestmentsAndReportsData } from '../../utils/ir3Migration';
import { buildReport, NO_FILTERS } from '../../utils/reportsModel';
import { economicLoanTransactions } from '../../utils/balanceEngine';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { validateFinancialDataPayload } = require('../../server/src/schemas') as typeof import('../../server/src/schemas');

const makeAcc = (over: Partial<Account> & Pick<Account, 'id' | 'name' | 'type' | 'balance' | 'currency'>): Account => ({ ...over });

describe('IR-3.0 Phase 1 — Canonical Instruments, Listings, Lots & FX', () => {
  it('AT-001: same ETF held in two brokers (40 + 60) consolidates to 100 while preserving independent positions and lots', () => {
    const library: InvestmentLibrary = {
      ...emptyInvestmentLibrary(),
      instruments: [createInstrument({ id: 'inst:vwce', name: 'Vanguard FTSE All-World', isin: 'IE00BK5BQT80', assetClass: 'etf', subType: 'ETF', aliases: ['VWCE'] })],
      listings: [createListing({ id: 'lst:vwce:xetr', instrumentId: 'inst:vwce', ticker: 'VWCE', exchangeMic: 'XETR', quoteCurrency: 'EUR' })],
    };
    const accounts = [
      makeAcc({ id: 'b1', name: 'Broker 1', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE', subType: 'ETF' }),
      makeAcc({ id: 'b2', name: 'Broker 2', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE', subType: 'ETF' }),
    ];
    const trades: InvestmentTransaction[] = [
      { id: 't1', accountId: 'b1', instrumentId: 'inst:vwce', symbol: 'VWCE', name: 'VWCE', quantity: 40, price: 100, date: '2026-01-10', type: 'buy', currency: 'EUR' },
      { id: 't2', accountId: 'b2', instrumentId: 'inst:vwce', symbol: 'VWCE', name: 'VWCE', quantity: 60, price: 110, date: '2026-02-10', type: 'buy', currency: 'EUR' },
    ];
    const replay = replayInvestmentPositions({ accounts, trades, library, today: '2026-06-15', positionGrouping: 'account_and_instrument' });
    assert.equal(replay.positions.length, 2);
    assert.equal(replay.positions.find(p => p.accountId === 'b1')!.quantity, 40);
    assert.equal(replay.positions.find(p => p.accountId === 'b2')!.quantity, 60);

    const consolidated = consolidateByInstrument(replay.positions, library);
    assert.equal(consolidated.length, 1);
    assert.equal(consolidated[0].totalQuantity, 100);
    assert.equal(consolidated[0].consolidated, true);
  });

  it('AT-002 / AT-003: same ticker on two exchanges and same ISIN on two currency listings remain distinct', () => {
    const library: InvestmentLibrary = {
      ...emptyInvestmentLibrary(),
      instruments: [
        createInstrument({ id: 'inst:abc-xetr', name: 'ABC Europe', assetClass: 'equity', aliases: ['ABC'] }),
        createInstrument({ id: 'inst:abc-nyse', name: 'ABC US', assetClass: 'equity', aliases: ['ABC'] }),
        createInstrument({ id: 'inst:world', name: 'World ETF', isin: 'IE00B4L5Y983', assetClass: 'etf', subType: 'ETF', aliases: ['IWDA', 'SWDA'] }),
      ],
      listings: [
        createListing({ id: 'lst:abc:xetr', instrumentId: 'inst:abc-xetr', ticker: 'ABC', exchangeMic: 'XETR', quoteCurrency: 'EUR' }),
        createListing({ id: 'lst:abc:xnys', instrumentId: 'inst:abc-nyse', ticker: 'ABC', exchangeMic: 'XNYS', quoteCurrency: 'USD' }),
        createListing({ id: 'lst:iwda:xams', instrumentId: 'inst:world', ticker: 'IWDA', exchangeMic: 'XAMS', quoteCurrency: 'EUR' }),
        createListing({ id: 'lst:swda:xlon', instrumentId: 'inst:world', ticker: 'SWDA', exchangeMic: 'XLON', quoteCurrency: 'GBP' }),
      ],
    };

    const eu = resolveInstrumentForSymbol(library, 'ABC', { exchangeMic: 'XETR' });
    const us = resolveInstrumentForSymbol(library, 'ABC', { exchangeMic: 'XNYS' });
    assert.equal(eu.instrument?.id, 'inst:abc-xetr');
    assert.equal(us.instrument?.id, 'inst:abc-nyse');
    assert.notEqual(eu.listing?.id, us.listing?.id);

    const isinEur = resolveInstrumentForSymbol(library, 'IWDA', { isin: 'IE00B4L5Y983', currency: 'EUR' });
    const isinGbp = resolveInstrumentForSymbol(library, 'SWDA', { isin: 'IE00B4L5Y983', currency: 'GBP' });
    assert.equal(isinEur.instrument?.id, 'inst:world');
    assert.equal(isinGbp.instrument?.id, 'inst:world');
    assert.equal(isinEur.listing?.quoteCurrency, 'EUR');
    assert.equal(isinGbp.listing?.quoteCurrency, 'GBP');
  });

  it('AT-004: legacy ambiguous symbol across brokers/currencies is flagged and never destructively merged', () => {
    const accounts = [
      makeAcc({ id: 'a1', name: 'Broker 1 ABC', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'ABC' }),
      makeAcc({ id: 'a2', name: 'Broker 2 ABC', type: 'Investment', balance: 0, currency: 'USD', symbol: 'ABC' }),
    ];
    const collisions = detectInstrumentCollisions(accounts, [], []);
    assert.equal(collisions.length, 1);
    assert.equal(collisions[0].symbol, 'ABC');
    assert.equal(collisions[0].reason, 'multiple_currencies');

    const replay = replayInvestmentPositions({
      accounts,
      trades: [
        { id: 't1', accountId: 'a1', symbol: 'ABC', name: 'ABC EU', quantity: 5, price: 10, date: '2026-01-10', type: 'buy', currency: 'EUR' },
        { id: 't2', accountId: 'a2', symbol: 'ABC', name: 'ABC US', quantity: 7, price: 12, date: '2026-01-10', type: 'buy', currency: 'USD' },
      ],
      today: '2026-06-01',
      positionGrouping: 'account_and_instrument',
    });
    const consolidated = consolidateByInstrument(replay.positions, { ...emptyInvestmentLibrary(), unresolvedCollisions: collisions });
    assert.equal(consolidated.length, 2);
    assert.equal(consolidated[0].consolidated, false);
  });

  it('AT-005 / AT-017 / AT-018: opening position dated June never invents January holding; future excluded; closed history kept', () => {
    const accounts = [
      makeAcc({ id: 'p1', name: 'Pension', type: 'Investment', balance: 1200, currency: 'EUR', symbol: 'PENS', subType: 'Pension Fund', openingDate: '2026-06-01', openingQuantity: 10, openingCostBasis: 1000 }),
    ];
    const trades: InvestmentTransaction[] = [
      { id: 'b1', accountId: 'b', symbol: 'XYZ', name: 'XYZ', quantity: 5, price: 100, date: '2026-02-01', type: 'buy', currency: 'EUR' },
      { id: 's1', accountId: 'b', symbol: 'XYZ', name: 'XYZ', quantity: 5, price: 130, date: '2026-04-01', type: 'sell', currency: 'EUR' },
      { id: 'f1', accountId: 'b', symbol: 'XYZ', name: 'XYZ', quantity: 10, price: 140, date: '2026-08-01', type: 'buy', currency: 'EUR' },
    ];
    const replay = replayInvestmentPositions({ accounts, trades, today: '2026-06-15' });
    assert.deepEqual(replay.excludedFutureEventIds, ['f1']);
    const xyz = replay.positions.find(p => p.symbol === 'XYZ')!;
    assert.equal(xyz.quantity, 0);
    assert.equal(xyz.status, 'closed');

    const detailed = buildPortfolioHistoryDetailed({
      holdings: [{ symbol: 'PENS', type: 'Standard', quantity: 10, currentPrice: 120, openingDate: '2026-06-01' }],
      warrants: [],
      investmentTransactions: trades,
      allSegments: true,
      priceHistoryFor: sym => sym === 'PENS'
        ? [{ date: '2026-01-01', price: 95 }, { date: '2026-06-01', price: 110 }, { date: '2026-06-15', price: 120 }]
        : [{ date: '2026-02-01', price: 100 }, { date: '2026-03-01', price: 120 }, { date: '2026-04-01', price: 130 }],
      prices: { PENS: 120, XYZ: 0 },
      nonSymbolAccounts: [],
      transactionsByAccount: {},
      toEur: v => v,
      currentValuation: 1200,
      today: '2026-06-15',
      strictOpeningEvidence: true,
    });
    const jan = detailed.points.find(p => p.date === '2026-01-01')!;
    const mar = detailed.points.find(p => p.date === '2026-03-01')!;
    const jun = detailed.points.find(p => p.date === '2026-06-01')!;
    assert.equal(jan.price, 0); // PENS opened June 1 -> zero in January
    assert.equal(mar.price, 600); // 5 XYZ * 120 before April disposal
    assert.equal(jun.price, 1100); // PENS 10 * 110 on June 1, XYZ closed = 0
  });

  it('AT-006 / AT-007 / AT-091: missing basis yields incomplete gain (never 0 cost); oversell flagged without clamping', () => {
    const trades: InvestmentTransaction[] = [
      { id: 'op', symbol: 'UNKN', name: 'Unknown', quantity: 10, price: 0, date: '2026-01-01', type: 'buy', eventType: 'opening_position', basisKnown: false, currency: 'EUR' },
      { id: 'sl', symbol: 'UNKN', name: 'Unknown', quantity: 4, price: 50, date: '2026-03-01', type: 'sell', currency: 'EUR' },
      { id: 'b2', symbol: 'OVR', name: 'Over', quantity: 10, price: 10, date: '2026-01-01', type: 'buy', currency: 'EUR' },
      { id: 's2', symbol: 'OVR', name: 'Over', quantity: 11, price: 15, date: '2026-02-01', type: 'sell', currency: 'EUR' },
    ];
    const replay = replayInvestmentPositions({ trades, today: '2026-06-15', method: 'fifo' });
    const unknSale = replay.disposals.find(d => d.symbol === 'UNKN')!;
    assert.equal(unknSale.basisComplete, false);
    assert.equal(unknSale.costBasisReporting, null);
    assert.equal(unknSale.gainReporting, null);

    const oversell = replay.unresolvedEvents.find(u => u.symbol === 'OVR' && u.reason === 'oversell')!;
    assert.ok(oversell);
    assert.equal(oversell.shortfallQuantity, 1);
    assert.equal(replay.positions.find(p => p.symbol === 'OVR')!.quantity, 10);
  });

  it('AT-008..AT-011: historical FX uses date-specific/settlement/weekend rates, never silent 1:1, preserves native cash', () => {
    const parsedEcb = ecbHistoricalSeriesFrom({
      rates: {
        '2025-01-10': { USD: 1 / 0.90 },
        '2025-06-12': { USD: 1 / 0.95 }, // Thursday before weekend
      },
    });
    let fxStore = mergeEcbHistoricalRates(emptyHistoricalFxStore(), parsedEcb, '2026-01-01T00:00:00Z');
    fxStore = upsertManualFxOverride(fxStore, '2025-03-01', 'GBP', 1.18, '2026-01-01T00:00:00Z', 'Broker statement');

    // AT-008: exact-date USD conversion
    const buyConv = convertHistoricalAmount(1000, { from: 'USD', to: 'EUR', date: '2025-01-10', store: fxStore });
    assert.ok(buyConv.amount !== null && Math.abs(buyConv.amount - 900) < 1e-6);
    assert.equal(buyConv.fx.source, 'exact_date');

    // AT-010: weekend (Saturday 2025-06-14) uses Thursday 2025-06-12 observation
    const weekendRes = resolveHistoricalFx({ from: 'USD', to: 'EUR', date: '2025-06-14', store: fxStore });
    assert.ok(weekendRes.rate !== null && Math.abs(weekendRes.rate - 0.95) < 1e-6);
    assert.equal(weekendRes.source, 'prior_observation');
    assert.equal(weekendRes.effectiveDate, '2025-06-12');
    assert.equal(weekendRes.ageDays, 2);

    // Manual override survives ECB merge
    fxStore = mergeEcbHistoricalRates(fxStore, { '2025-03-01': { GBP: 1 / 1.15 } }, '2026-02-01T00:00:00Z');
    const manualRes = resolveHistoricalFx({ from: 'GBP', to: 'EUR', date: '2025-03-01', store: fxStore });
    assert.equal(manualRes.source, 'manual_override');
    assert.equal(manualRes.rate, 1.18);

    // AT-009: missing FX returns unavailable (never silent 1:1)
    const missingRes = resolveHistoricalFx({ from: 'JPY', to: 'EUR', date: '2025-06-14', store: fxStore });
    assert.equal(missingRes.rate, null);
    assert.equal(missingRes.source, 'unavailable');

    // AT-011: native settled values unchanged under reporting currency switch
    const settleRes = resolveHistoricalFx({
      from: 'USD',
      to: 'EUR',
      date: '2025-06-14',
      settlementAmount: 945,
      nativeAmount: 1000,
    });
    assert.equal(settleRes.source, 'settlement');
    assert.equal(settleRes.rate, 0.945);
  });

  it('AT-012..AT-016: historical valuation order, zero terminal price vs missing, manual lock & split non-double-adjust', () => {
    // AT-012: inserting old price does not displace latest valuation
    let log: PriceHistoryEntry[] = [{ date: '2026-06-15', price: 150, source: 'twelvedata', status: 'verified' }];
    log = upsertHistoricalPriceEntry(log, { date: '2026-01-10', price: 90, source: 'manual' }).entries;
    assert.equal(resolveQuoteOnDate(log, '2026-06-15').price, 150);

    // AT-013 / AT-014: zero terminal price stays 0; missing falls back only when estimate allowed
    const zeroLog: PriceHistoryEntry[] = [{ date: '2026-06-01', price: 0, source: 'zero_terminal', status: 'zero_valued' }];
    const zeroQ = resolveQuoteOnDate(zeroLog, '2026-06-15', { allowEstimateFallback: { averageCost: 50 } });
    assert.equal(zeroQ.price, 0);
    assert.equal(zeroQ.status, 'zero_valued');

    const missingQ = resolveQuoteOnDate([], '2026-06-15', { allowEstimateFallback: { averageCost: 50 } });
    assert.equal(missingQ.price, 50);
    assert.equal(missingQ.status, 'estimated_cost');

    // AT-015: manual lock survives provider refresh and reset restores source
    let lockedLog: PriceHistoryEntry[] = [{ date: '2026-06-15', price: 125, source: 'manual', status: 'locked', locked: true }];
    const refresh = upsertHistoricalPriceEntry(lockedLog, { date: '2026-06-15', price: 130, source: 'twelvedata', status: 'verified' });
    assert.equal(refresh.preservedLock, true);
    assert.equal(resolveQuoteOnDate(refresh.entries, '2026-06-15').price, 125);
    const unlocked = resetManualPriceLock(refresh.entries, '2026-06-15');
    const afterReset = upsertHistoricalPriceEntry(unlocked, { date: '2026-06-15', price: 130, source: 'twelvedata', status: 'verified' });
    assert.equal(afterReset.preservedLock, false);
    assert.equal(resolveQuoteOnDate(afterReset.entries, '2026-06-15').price, 130);

    // AT-016: adjusted provider quote does not double-adjust split
    assert.equal(effectiveSplitAdjustment({ adjusted: true }, 2), 1);
    assert.equal(effectiveSplitAdjustment({ adjusted: false }, 2), 2);
  });

  it('AT-019..AT-026 & AT-092: exact fee precision, FIFO vs Average sharing canonical events, splits, transfers, broker cash models', () => {
    // AT-019: Buy 10 at 120 + 2.50 fee -> cash requirement 1202.50
    const cashAcc = makeAcc({ id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR' });
    const brokerCash = makeAcc({ id: 'brk-cash', name: 'Broker Cash', type: 'Checking', balance: 0, currency: 'EUR' });
    const buyEv: InvestmentTransaction = { id: 'b1', symbol: 'ETF1', name: 'ETF 1', quantity: 10, price: 120, fee: 2.5, date: '2026-01-10', type: 'buy', currency: 'EUR' };
    const leg = buildInvestmentCashLeg(buyEv, cashAcc);
    assert.equal(leg.cashImpactNative, -1202.5);
    assert.equal(leg.cashTransaction?.amount, -1202.5);

    // AT-022 / AT-023 / AT-024: portfolio boundary classification
    const depEv: InvestmentTransaction = { id: 'd1', symbol: 'CASH', name: 'Broker Deposit', quantity: 1, price: 1000, date: '2026-01-05', type: 'buy', eventType: 'deposit', currency: 'EUR' };
    const depLeg = buildInvestmentCashLeg(depEv, cashAcc, { brokerageCashAccount: brokerCash, transferId: 'tr-dep' });
    assert.ok(depLeg.transferLegs);
    assert.equal(depLeg.transferLegs![0].amount, -1000);
    assert.equal(depLeg.transferLegs![1].amount, 1000);
    assert.equal(classifyPortfolioBoundaryFlow(depEv, 'cash_account'), 'external_contribution');
    assert.equal(classifyPortfolioBoundaryFlow(buyEv, 'cash_account'), 'internal_trade');
    assert.equal(classifyPortfolioBoundaryFlow(buyEv, 'direct_settlement'), 'external_contribution');

    // AT-021 & AT-092: Buy 10@100, Buy 10@200, Sell 5@300 -> FIFO cost 500 (gain 1000), Average cost 750 (gain 750)
    const lotTrades: InvestmentTransaction[] = [
      { id: 'l1', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 100, date: '2026-01-01', type: 'buy', currency: 'EUR' },
      { id: 'l2', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 200, date: '2026-02-01', type: 'buy', currency: 'EUR' },
      { id: 'l3', symbol: 'VWCE', name: 'VWCE', quantity: 5, price: 300, date: '2026-03-01', type: 'sell', currency: 'EUR' },
    ];
    const fifoRes = replayInvestmentPositions({ trades: lotTrades, method: 'fifo', today: '2026-06-01' });
    const avgRes = replayInvestmentPositions({ trades: lotTrades, method: 'average', today: '2026-06-01' });
    assert.equal(fifoRes.disposals[0].costBasisReporting, 500);
    assert.equal(fifoRes.disposals[0].gainReporting, 1000);
    assert.equal(avgRes.disposals[0].costBasisReporting, 750);
    assert.equal(avgRes.disposals[0].gainReporting, 750);
    // TaxPack & investments share exact same engine
    assert.equal(salesInRange(lotTrades, '2026-01-01', '2026-06-01', v => v, 'fifo')[0].costBasis, 500);
    assert.equal(salesInRange(lotTrades, '2026-01-01', '2026-06-01', v => v, 'average')[0].costBasis, 750);
    assert.equal(realizedGains(lotTrades, [], v => v, () => 'EUR', '2026-06-01').total, 750);

    // AT-020: Fractional buy/sell preserves native fractional units
    const fracOverview = buildHoldingsOverview([], [
      { id: 'fr1', symbol: 'BTC', name: 'Bitcoin', quantity: 0.123456, price: 50000, date: '2026-01-01', type: 'buy', currency: 'EUR' },
      { id: 'fr2', symbol: 'BTC', name: 'Bitcoin', quantity: 0.023456, price: 60000, date: '2026-02-01', type: 'sell', currency: 'EUR' },
    ], [], { BTC: 60000 }, { today: '2026-06-01' });
    assert.equal(fracOverview.holdings[0].quantity, 0.1);

    // AT-025 & AT-026: In-kind transfer preserves basis; 2-for-1 split doubles quantity & halves unit basis
    const splitAndTransfer = replayInvestmentPositions({
      accounts: [
        makeAcc({ id: 'b1', name: 'B1', type: 'Investment', balance: 0, currency: 'EUR' }),
        makeAcc({ id: 'b2', name: 'B2', type: 'Investment', balance: 0, currency: 'EUR' }),
      ],
      trades: [
        { id: 'tb', accountId: 'b1', symbol: 'NVDA', name: 'Nvidia', quantity: 10, price: 100, date: '2026-01-01', type: 'buy', currency: 'EUR' },
        { id: 'tsp', accountId: 'b1', symbol: 'NVDA', name: 'Nvidia', quantity: 0, price: 0, date: '2026-02-01', type: 'buy', eventType: 'split', splitRatio: 2, currency: 'EUR' },
        { id: 'txf', accountId: 'b1', targetAccountId: 'b2', symbol: 'NVDA', name: 'Nvidia', quantity: 20, price: 0, date: '2026-03-01', type: 'sell', eventType: 'transfer_out', currency: 'EUR' },
      ],
      today: '2026-06-01',
    });
    assert.equal(splitAndTransfer.disposals.length, 0);
    const b2Pos = splitAndTransfer.positions.find(p => p.accountId === 'b2')!;
    assert.equal(b2Pos.quantity, 20);
    assert.equal(b2Pos.totalCostReporting, 1000);
    assert.equal(b2Pos.lots[0].unitCostReporting, 50);
    assert.equal(b2Pos.lots[0].acquiredDate, '2026-01-01');
  });
});

describe('IR-3.0 Phase 1 — Shared Financial Metrics Registry, Conservation & Idempotent Migration', () => {
  it('AT-053..AT-058: Shared Financial Metrics Registry agrees with reportsModel across split, mortgage, card, transfer & joint scope', () => {
    setMainCurrency('EUR');
    const categories: Category[] = [
      { id: 'cat-food', name: 'Food', color: '#10b981', classification: 'expense', subCategories: [{ id: 'cat-groc', name: 'Groceries', color: '#10b981', classification: 'expense', subCategories: [] }] },
      { id: 'cat-house', name: 'Housing', color: '#6366f1', classification: 'expense', subCategories: [] },
      { id: 'cat-sal', name: 'Salary', color: '#22c55e', classification: 'income', subCategories: [] },
    ];
    const accounts: Account[] = [
      makeAcc({ id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', bankObservation: { amount: 5250, currency: 'EUR', observedAt: '2026-06-15T00:00:00Z' } }),
      makeAcc({ id: 'sav', name: 'Joint Savings', type: 'Savings', balance: 10000, currency: 'EUR', ownershipShare: 100 }),
      makeAcc({ id: 'card', name: 'Visa', type: 'Credit Card', balance: -200, currency: 'EUR' }),
      makeAcc({ id: 'loan', name: 'Mortgage', type: 'Loan', balance: -150000, currency: 'EUR', principalAmount: 150000, interestRate: 3.5, duration: 240, loanStartDate: '2026-01-01' }),
    ];
    const transactions: Transaction[] = [
      // Salary 5000
      { id: 'inc1', accountId: 'chk', date: '2026-06-01', description: 'Salary', category: 'Salary', type: 'income', amount: 5000, currency: 'EUR' },
      // Split 100 -> 80 + 20 (AT-053)
      { id: 'sp-p', accountId: 'chk', date: '2026-06-02', description: 'Supermarket', category: 'Food', type: 'expense', amount: -100, currency: 'EUR', isSplitParent: true },
      { id: 'sp-c1', accountId: 'chk', date: '2026-06-02', description: 'Groceries', category: 'Groceries', type: 'expense', amount: -80, currency: 'EUR', parentTransactionId: 'sp-p' },
      { id: 'sp-c2', accountId: 'chk', date: '2026-06-02', description: 'Household', category: 'Food', type: 'expense', amount: -20, currency: 'EUR', parentTransactionId: 'sp-p' },
      // Mortgage 1650 (1149 principal, 501 interest) (AT-054)
      { id: 'mtg-c', accountId: 'chk', date: '2026-06-05', description: 'Mortgage', category: 'Housing', type: 'expense', amount: -1650, currency: 'EUR', transferId: 'tr-mtg' },
      { id: 'mtg-l', accountId: 'loan', date: '2026-06-05', description: 'Mortgage', category: 'Housing', type: 'income', amount: 1650, principalAmount: 1149, currency: 'EUR', transferId: 'tr-mtg' },
      // Card purchase 200 + settlement 200 (AT-055)
      { id: 'cc-buy', accountId: 'card', date: '2026-06-06', description: 'Shop', category: 'Groceries', type: 'expense', amount: -200, currency: 'EUR' },
      { id: 'cc-set1', accountId: 'chk', date: '2026-06-10', description: 'Card payment', category: 'Transfer', type: 'expense', amount: -200, currency: 'EUR', transferId: 'tr-cc' },
      { id: 'cc-set2', accountId: 'card', date: '2026-06-10', description: 'Card payment', category: 'Transfer', type: 'income', amount: 200, currency: 'EUR', transferId: 'tr-cc' },
      // Internal transfer 500 (AT-056)
      { id: 't-out', accountId: 'chk', date: '2026-06-11', description: 'Move', category: 'Transfer', type: 'expense', amount: -500, currency: 'EUR', transferId: 'tr-int' },
      { id: 't-in', accountId: 'sav', date: '2026-06-11', description: 'Move', category: 'Transfer', type: 'income', amount: 500, currency: 'EUR', transferId: 'tr-int' },
    ];

    const data: FinancialData = {
      ...emptyFinancialData,
      accounts,
      transactions,
      expenseCategories: categories.filter(c => c.classification === 'expense'),
      incomeCategories: categories.filter(c => c.classification === 'income'),
    };
    const scope = { asOfDate: '2026-06-15', startDate: '2026-06-01', endDate: '2026-06-30', reportingCurrency: 'EUR' };
    const snap = computeFinancialMetricsSnapshot(data, scope);

    // 100 split + 501 mortgage interest + 200 card purchase = 801 economic spending
    assert.equal(snap.metrics.economic_income.value, 5000);
    assert.equal(snap.metrics.economic_net_expense.value, 801);
    assert.equal(snap.metrics.economic_savings.value, 4199);

    // Cross-module agreement with buildReport
    const report = buildReport(economicLoanTransactions(transactions, accounts), [], { ...NO_FILTERS, startDate: '2026-06-01', endDate: '2026-06-30' }, false, 'merchant', '2026-06-15', categories);
    assert.equal(report.totalSpend, snap.metrics.economic_gross_expense.value);
    assert.equal(report.income, snap.metrics.economic_income.value);

    // Duplicate account row in household array does not double-count net worth (AT-057)
    const dupSnap = computeFinancialMetricsSnapshot({ ...data, accounts: [...accounts, accounts[1]] }, scope);
    assert.equal(dupSnap.metrics.net_worth.value, snap.metrics.net_worth.value);

    // AT-105: Bank observation differs from Crystal effective balance (5250 vs 5000) -> ZERO discrepancy warning
    const issues = dataQualityIssues(data, new Date(2026, 5, 15), { EUR: 1 });
    assert.equal(issues.length, 0);
  });

  it('AT-040 / AT-108 / AT-111: deleted cash leg surfaces orphan link; migration is idempotent and offline-ready', () => {
    const data: FinancialData = {
      ...emptyFinancialData,
      accounts: [
        makeAcc({ id: 'brk1', name: 'VWCE Broker', type: 'Investment', balance: 0, currency: 'EUR', symbol: 'VWCE', subType: 'ETF' }),
      ],
      investmentTransactions: [
        { id: 'inv-1', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 100, date: '2026-02-01', type: 'buy', currency: 'EUR', linkedTransactionId: 'deleted-tx' },
      ],
      preferences: {
        ...emptyFinancialData.preferences,
        investmentPriceConfigs: { VWCE: { currency: 'EUR', ticker: 'VWCE', exchange: 'XETR' } },
      },
    };

    const issues = dataQualityIssues(data, new Date(2026, 5, 15), { EUR: 1 });
    assert.ok(issues.some(i => i.kind === 'investment_orphan_link'));

    const firstRun = migrateInvestmentsAndReportsData(data);
    assert.equal(firstRun.report.changed, true);
    assert.equal(firstRun.report.addedInstruments, 1);
    assert.equal(firstRun.report.addedListings, 1);
    assert.equal(firstRun.report.addedPositions, 1);
    assert.equal(firstRun.report.backfilledTrades, 1);

    // Idempotent second run (AT-108)
    const secondRun = migrateInvestmentsAndReportsData(firstRun.data);
    assert.equal(secondRun.report.changed, false);
    assert.deepEqual(secondRun.data, firstRun.data);

    // Schema validation accepts migrated payload
    const schemaCheck = validateFinancialDataPayload(firstRun.data);
    assert.equal(schemaCheck.success, true);

    // AT-111: zero external provider keys configured still computes metric & overview cleanly
    const val = computeFinancialMetric('investment_cost_basis', firstRun.data, {
      asOfDate: '2026-06-15',
      startDate: '2026-01-01',
      endDate: '2026-06-15',
      reportingCurrency: 'EUR',
    });
    assert.equal(val.value, 1000);
  });
});
