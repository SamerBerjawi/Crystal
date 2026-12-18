import test from 'node:test';
import assert from 'node:assert/strict';

import type { InvestmentTransaction } from '../../types';
import {
  buildInvestmentIncomeReport,
  computeFlowAdjustedRiskMetrics,
  computePortfolioAttributionBridge,
  computeTimeWeightedReturn,
  evaluateRobustXirr,
  simulateInvestmentScenario,
} from '../../utils/performanceLab';
import { buildAlignedBenchmarkComparison } from '../../utils/benchmark';

test('IR-401 & AT-041..AT-045: TWR, flow invariance, XIRR multi-root & short-period handling', () => {
  // AT-041: 100 -> 110 with no external flows => TWR = 10%
  const simpleTwr = computeTimeWeightedReturn([
    { date: '2026-01-01', marketValue: 100, externalFlow: 0 },
    { date: '2026-04-01', marketValue: 110, externalFlow: 0 },
  ]);
  assert.equal(simpleTwr.twr, 0.1);
  assert.equal(simpleTwr.methodology, 'exact_twr');
  assert.equal(simpleTwr.annualizedReliable, true);

  // AT-042: Pure external deposit +50 (100 -> 150) => 0% return
  const depositOnly = computeTimeWeightedReturn([
    { date: '2026-01-01', marketValue: 100, externalFlow: 0 },
    { date: '2026-02-01', marketValue: 150, externalFlow: 50 },
  ]);
  assert.equal(depositOnly.twr, 0);

  // AT-045: Incomplete intermediate valuation labels approximate TWR
  const approx = computeTimeWeightedReturn([
    { date: '2026-01-01', marketValue: 100, externalFlow: 0 },
    { date: '2026-02-01', marketValue: 105, externalFlow: 0, valuationComplete: false },
    { date: '2026-03-01', marketValue: 110, externalFlow: 0 },
  ]);
  assert.equal(approx.methodology, 'approximate_twr');
  assert.equal(approx.incompletePointsCount, 1);

  // AT-043: No sign change => explicit status
  const noSign = evaluateRobustXirr([
    { date: '2026-01-01', amount: -100 },
    { date: '2026-02-01', amount: -50 },
  ]);
  assert.equal(noSign.rate, null);
  assert.equal(noSign.status, 'no_sign_change');

  // AT-043: Multiple NPV roots (pump +huge withdrawal +huge late outlay) => ambiguous_multiple_roots
  const multiRoot = evaluateRobustXirr([
    { date: '2024-01-01', amount: -1000 },
    { date: '2025-01-01', amount: 3000 },
    { date: '2026-01-01', amount: -2200 },
  ]);
  assert.equal(multiRoot.rate, null);
  assert.equal(multiRoot.status, 'ambiguous_multiple_roots');

  // AT-044: Short holding period (< 90 days) marks annualizedReliable: false
  const shortXirr = evaluateRobustXirr([
    { date: '2026-01-01', amount: -1000 },
    { date: '2026-02-15', amount: 1050 },
  ]);
  assert.equal(shortXirr.status, 'valid');
  assert.equal(shortXirr.annualizedReliable, false);
  assert.ok(shortXirr.warning?.includes('90 days'));
});

test('IR-402 & AT-048: Portfolio attribution bridge reconciles opening to closing with exact residual', () => {
  const bridge = computePortfolioAttributionBridge({
    reportingCurrency: 'EUR',
    openingValue: 10000,
    externalDeposits: 2000,
    externalWithdrawals: 500,
    grantAdditions: 1000,
    priceEffect: 850,
    fxEffect: -120,
    netCashIncome: 150,
    fees: 25,
    withholdingTaxes: 30,
    reinvestedIncomeInformational: 80,
    closingValue: 13350,
  });
  const reconstructed =
    bridge.openingValue +
    bridge.externalDeposits -
    bridge.externalWithdrawals +
    bridge.grantAdditions +
    bridge.priceEffect +
    bridge.fxEffect +
    bridge.netCashIncome -
    bridge.fees -
    bridge.withholdingTaxes +
    bridge.residual;
  assert.equal(Math.round(reconstructed * 100) / 100, bridge.closingValue);
  assert.equal(bridge.residual, 25);
});

test('IR-403 & AT-046 / AT-047: Benchmark alignment discloses pre-history without fabricating and separates price vs total return', () => {
  const series = [
    { date: '2026-02-01', close: 100 },
    { date: '2026-03-01', close: 110 },
  ];
  const flows = [
    { date: '2026-01-10', amount: -1000 }, // before benchmark starts
    { date: '2026-02-15', amount: -1000 },
  ];
  const aligned = buildAlignedBenchmarkComparison({
    flows,
    series,
    yourValue: 1150,
    yourXirr: 0.12,
    benchmarkReturnType: 'price_return',
    portfolioReturnType: 'total_return',
    restrictToCommonCoverage: true,
  });
  assert.ok(aligned);
  assert.equal(aligned!.startsBeforeData, true);
  assert.equal(aligned!.commonCoverageStart, '2026-02-01');
  assert.equal(aligned!.coverageMode, 'common_window');
  assert.ok(aligned!.comparabilityWarning?.includes('price return'));
});

test('IR-404 & AT-049: Drawdown computed on flow-adjusted index is unaffected by pure external withdrawal', () => {
  const twrWithWithdrawal = computeTimeWeightedReturn([
    { date: '2026-01-01', marketValue: 1000, externalFlow: 0 },
    { date: '2026-02-01', marketValue: 1100, externalFlow: 0 },
    // Pure external withdrawal of 600 with no market loss (1100 - 600 = 500, plus +50 growth = 550)
    { date: '2026-03-01', marketValue: 550, externalFlow: -600 },
    // Second pure withdrawal with zero market change (550 - 300 = 250)
    { date: '2026-04-01', marketValue: 250, externalFlow: -300 },
  ]);
  assert.ok(twrWithWithdrawal.twr !== null && twrWithWithdrawal.twr > 0.14);

  const risk = computeFlowAdjustedRiskMetrics(twrWithWithdrawal.growthIndexSeries, { minVolatilityObservations: 10 });
  assert.equal(risk.maxDrawdown, 0, 'Pure withdrawal must not create an artificial drawdown (AT-049)');
  assert.equal(risk.reliable, false);
  assert.equal(risk.annualizedVolatility, null);
});

test('IR-405 & IR-406: Income report grouping by month/symbol and pure hypothetical scenario simulations', () => {
  const txs: InvestmentTransaction[] = [
    { id: 'd1', symbol: 'VWRL', name: 'Vanguard', quantity: 1, price: 100, withholding: 15, fee: 1, currency: 'EUR', date: '2026-03-10', type: 'buy', eventType: 'dividend' },
    { id: 'd2', symbol: 'VWRL', name: 'Vanguard', quantity: 0.5, price: 100, currency: 'EUR', date: '2026-03-11', type: 'buy', eventType: 'reinvestment' },
  ];
  const report = buildInvestmentIncomeReport({ transactions: txs, reportingCurrency: 'EUR' });
  assert.equal(report.byMonth.length, 1);
  assert.equal(report.byMonth[0].netCashDividends, 84);
  assert.equal(report.byMonth[0].reinvested, 50);

  const shock = simulateInvestmentScenario({
    kind: 'market_shock',
    currentPortfolioValue: 50000,
    shockPct: -20,
    reportingCurrency: 'EUR',
  });
  assert.equal(shock.projectedValueDelta, -10000);
  assert.equal(shock.isHypothetical, true);
  assert.equal(shock.createsLedgerTransaction, false);
  assert.equal(shock.injectsIntoForecast, false);

  const sale = simulateInvestmentScenario({
    kind: 'hypothetical_sale',
    symbol: 'VWCE',
    quantityToSell: 10,
    salePriceNative: 120,
    unitBasisReporting: 100,
    feeReporting: 5,
    reportingCurrency: 'EUR',
  });
  assert.equal(sale.grossProceeds, 1200);
  assert.equal(sale.preTaxEconomicGain, 195);
});
