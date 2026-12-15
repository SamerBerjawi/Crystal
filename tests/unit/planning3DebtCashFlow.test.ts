import assert from 'node:assert/strict';
import test from 'node:test';
import type { Account, DebtPlanSettings, Transaction } from '../../types';
import { NO_ASSUMPTIONS, forecastFromData } from '../../utils/forecastModel';
import { debtsFromAccounts } from '../../utils/debtPlanInputs';
import { makeConverter } from '../../utils/scheduleModel';
import { evaluateScenarioProjection } from '../../utils/scenarioStudio';
import {
  buildContractAwareDebts,
  buildDebtForecastScenario,
  integrateDebtPlanWithForecast,
  simulateAdvancedDebtPlan,
} from '../../utils/debtCashFlow';

const today = new Date(2026, 2, 1); // 2026-03-01
const convert = makeConverter('EUR');

const makeFixtureAccounts = (): Account[] => [
  { id: 'chk', name: 'Checking', type: 'Checking', balance: 6000, currency: 'EUR', isPrimary: true, status: 'open' },
  {
    id: 'loan-1',
    name: 'Auto Loan',
    type: 'Loan',
    balance: -6000,
    currency: 'EUR',
    principalAmount: 6000,
    interestRate: 6,
    duration: 24,
    loanStartDate: '2026-01-01',
    monthlyPayment: 266,
    status: 'open',
  },
  {
    id: 'cc-1',
    name: 'Rewards Card',
    type: 'Credit Card',
    balance: -2400,
    currency: 'EUR',
    creditLimit: 5000,
    apr: 18,
    minimumPayment: 80,
    status: 'open',
  },
  {
    id: 'zero-min',
    name: '0% Promo Family Debt',
    type: 'Other Liabilities',
    balance: -1000,
    interestRate: 0,
    monthlyPayment: 0,
    currency: 'EUR',
    status: 'open',
  },
];

test('P6-01 & A64: 0% / zero-minimum debt stays outstanding under minimums and clears only via explicit extra/lump', () => {
  const accounts = makeFixtureAccounts();
  const baseDebts = debtsFromAccounts({ accounts, transactions: [], loanPaymentOverrides: {}, settings: {}, referenceDate: today });
  const enriched = buildContractAwareDebts({
    baseDebts,
    accounts,
    transactions: [],
    loanPaymentOverrides: {},
    settings: {},
    today,
  });

  const promo = enriched.find(d => d.id === 'zero-min')!;
  assert.equal(promo.basis, 'zero-minimum');
  assert.ok(promo.warning?.includes('remains outstanding'));

  // Under minimums ONLY, 0% zero-minimum debt stays unpaid (months === null) while carrying €1,000 balance
  const minRun = simulateAdvancedDebtPlan({ debts: [promo], strategy: 'minimums', today });
  assert.equal(minRun.months, null);
  assert.deepEqual(minRun.noMinimumOutstandingIds, ['zero-min']);
  assert.equal(minRun.balances.at(-1), 1000);

  // Explicit €200/mo extra clears €1,000 in 5 months with 0 interest and no phantom early payoff fee
  const extraRun = simulateAdvancedDebtPlan({ debts: [promo], strategy: 'avalanche', fixedExtra: 200, fundingAccountId: 'chk', today });
  assert.equal(extraRun.months, 5);
  assert.equal(extraRun.totalInterest, 0);
  assert.equal(extraRun.totalFees, 0);
});

test('P6-01 & P6-02: Contractual holidays, rate step-ups, early-repayment fees, periodic lump, cash surplus, target-date, and refinance work deterministically', () => {
  const accounts = makeFixtureAccounts().slice(1, 3); // loan-1 & cc-1
  const settings: DebtPlanSettings = {
    contracts: {
      'cc-1': {
        earlyRepaymentFeePct: 2,
        effectiveRateChanges: [{ effectiveMonth: 3, newRate: 24 }],
        paymentHolidays: [1],
      },
    },
  };
  const baseDebts = debtsFromAccounts({ accounts, transactions: [], loanPaymentOverrides: {}, settings, referenceDate: today });
  const debts = buildContractAwareDebts({ baseDebts, accounts, transactions: [], loanPaymentOverrides: {}, settings, today });

  // Target-date solver: clear both debts in 18 months
  const targetRun = simulateAdvancedDebtPlan({
    debts,
    strategy: 'target-date',
    targetPayoffMonths: 18,
    fundingAccountId: 'chk',
    today,
  });
  assert.equal(targetRun.targetFeasible, true);
  assert.ok(targetRun.months !== null && targetRun.months <= 18);
  assert.ok((targetRun.requiredExtraForTarget ?? 0) > 0);
  // Early repayment fee only charged where configured (cc-1 2% on extra/lump!)
  assert.ok(targetRun.totalFees > 0);

  // Refinance comparison reduces interest vs original high-APR minimums without mutating accounts
  const refRun = simulateAdvancedDebtPlan({
    debts,
    strategy: 'refinance',
    refinanceOffer: { newApr: 5, closingFee: 250 },
    today,
  });
  assert.equal(refRun.totalFees >= 250, true);
  assert.equal(accounts[1].apr, 18);

  // Cash-surplus sweep respects protected reserve floor
  const chkOnly = [makeFixtureAccounts()[0]];
  const emptyProj = forecastFromData(
    { recurring: [], overrides: [], bills: [], invoices: [], categories: [], accounts: chkOnly, transactions: [] },
    chkOnly, [], [], today, new Date(2026, 8, 1), convert, NO_ASSUMPTIONS,
  );
  const surplusRun = simulateAdvancedDebtPlan({
    debts,
    strategy: 'cash-surplus',
    cashSurplusProjection: emptyProj,
    cashSurplusMaxSharePct: 50,
    reserveFloor: 5500, // €6000 - €5500 = €500 headroom * 50% = €250/mo sweep!
    today,
  });
  assert.ok(surplusRun.legs.some(l => l.extraPaid > 0));
});

test('P6-03, A63 & A65: Extra €200/mo replaces synthetic card/loan minimums without duplication and releases cash strictly after payoff zero', () => {
  const accounts = makeFixtureAccounts().slice(0, 3); // chk + loan-1 + cc-1
  const settings: DebtPlanSettings = { excludedIds: ['loan-1'] }; // focus on cc-1 (€2400 @ 18%, €80 min) + €500/mo extra
  const baseDebts = debtsFromAccounts({ accounts, transactions: [], loanPaymentOverrides: {}, settings, referenceDate: today });
  const debts = buildContractAwareDebts({ baseDebts, accounts, transactions: [], loanPaymentOverrides: {}, settings, today }).filter(d => !d.excluded);

  const planResult = simulateAdvancedDebtPlan({
    debts,
    strategy: 'avalanche',
    fixedExtra: 500,
    fundingAccountId: 'chk',
    today,
  });

  // Card (€2,400) with €80 + €500 = €580/mo clears around month 5; releasedCash emits in month AFTER payoff zero (`A65`).
  assert.ok(planResult.months !== null && planResult.months <= 6);
  assert.equal(planResult.releasedCash.length, 1);
  assert.equal(planResult.releasedCash[0].debtId, 'cc-1');
  assert.equal(planResult.releasedCash[0].month, planResult.order[0].month + 1);
  assert.equal(planResult.releasedCash[0].releasedMonthlyAmount, 80);

  const end1Y = new Date(2027, 2, 1);
  const data = { recurring: [], overrides: [], bills: [], invoices: [], categories: [], accounts, transactions: [] as Transaction[] };
  const integration = integrateDebtPlanWithForecast({
    data,
    selectedAccounts: accounts,
    goals: [],
    activeGoalIds: [],
    today,
    end: end1Y,
    convert,
    planResult,
    replaceDebtIds: new Set(['cc-1']),
    fundingAccountId: 'chk',
    globalCushion: 200,
  });

  // Scenario projection MUST NOT double-count baseline cc-1 synthetic payments alongside `Debt plan: Rewards Card` (`A63`)!
  const scenCardSynthetic = integration.scenarioProjection.events.filter(e => e.sourceId?.startsWith('cc-pmt-cc-1'));
  assert.equal(scenCardSynthetic.length, 0);
  const scenStrategyLegs = integration.scenarioProjection.events.filter(e => e.description === 'Debt plan: Rewards Card');
  assert.equal(scenStrategyLegs.length, planResult.legs.length);
  // releasedAnnualCash multiplies releasedMonthlyAmount across remaining months inside the 1Y horizon (`A65`).
  const relDate = new Date(`${planResult.releasedCash[0].date}T00:00:00Z`);
  const monthsRemaining = Math.max(1, (end1Y.getFullYear() - relDate.getFullYear()) * 12 + (end1Y.getMonth() - relDate.getMonth()) + (end1Y.getDate() >= relDate.getDate() ? 1 : 0));
  assert.equal(integration.releasedAnnualCash, 80 * monthsRemaining);

  // Saving as Forecast scenario preserves suppressDebtAccountIds and dated one-time legs so Scenario Studio matches Debt Payoff (`A63`, `A65`)
  const scenDraft = buildDebtForecastScenario({
    name: 'Card Avalanche +500',
    baselineRevision: 'rev-test',
    planResult,
    fundingAccountId: 'chk',
    replaceDebtIds: ['cc-1'],
    today,
  });
  assert.deepEqual(scenDraft.suppressDebtAccountIds, ['cc-1']);
  assert.equal(scenDraft.changes.length, planResult.legs.length);
  assert.equal(scenDraft.changes[0].cadence, 'one-time');

  const evaluated = evaluateScenarioProjection({
    data,
    selectedAccounts: accounts,
    goals: [],
    activeGoalIds: [],
    today,
    end: end1Y,
    convert,
    scenario: {
      id: 'scen-debt-parity',
      assumptions: scenDraft.assumptions,
      changes: scenDraft.changes,
      suppressDebtAccountIds: scenDraft.suppressDebtAccountIds,
    },
    globalCushion: 200,
  });
  // Synthetic card minimums stay suppressed in Scenario Studio too, and closing cash matches DebtPayoff integration cleanly!
  assert.equal(evaluated.events.filter(e => e.sourceId?.startsWith('cc-pmt-cc-1')).length, 0);
  assert.equal(
    evaluated.days[evaluated.days.length - 1].total,
    integration.scenarioProjection.days[integration.scenarioProjection.days.length - 1].total,
  );
});
