import test from 'node:test';
import assert from 'node:assert/strict';

import type { Account, Transaction } from '../../types';
import { calculateAccountTotals } from '../../utils';
import {
  computeCanonicalChallengeIndicators,
  computeDebtReductionProgress,
  evaluateNoSpendEligibility,
  migrateLegacyBadgesPreservingHistory,
} from '../../utils/challengesAnalytics';
import { buildWrapped } from '../../utils/wrappedModel';
import {
  buildYearbookExportPayload,
  buildYearbookWealthBridge,
} from '../../utils/wrappedYearbook';

test('IR-801 & IR-802 & AT-099 / AT-100 / AT-101 / AT-102: Debt principal vs interest, canonical metrics, missing-coverage no-spend block, badge migration', () => {
  const mortgage: Account = {
    id: 'loan-1',
    name: 'Home Mortgage',
    type: 'Loan',
    principalAmount: 200000,
    totalAmount: 200000,
    balance: -195000, // 5,000 principal repaid
    currency: 'EUR',
  };
  const checking: Account = {
    id: 'chk-1',
    name: 'Checking',
    type: 'Checking',
    balance: 15000,
    currency: 'EUR',
  };

  const txs: Transaction[] = [
    // Total cash paid to loan = 1650 (1149 principal + 501 interest) -> interest NEVER shrinks remainingPrincipal (AT-099)
    {
      id: 'lp-1-chk',
      accountId: 'chk-1',
      transferId: 'tr-loan-1',
      date: '2026-03-01',
      amount: -1650,
      currency: 'EUR',
      description: 'Mortgage payment out',
      category: 'Housing',
      type: 'expense',
    },
    {
      id: 'lp-1-loan',
      accountId: 'loan-1',
      transferId: 'tr-loan-1',
      date: '2026-03-01',
      amount: 1650,
      currency: 'EUR',
      description: 'Mortgage payment in',
      category: 'Housing',
      type: 'income',
      principalAmount: 1149,
      interestAmount: 501,
    },
    {
      id: 'inc-1',
      accountId: 'chk-1',
      date: '2026-03-01',
      amount: 4000,
      currency: 'EUR',
      description: 'Salary',
      category: 'Salary',
      type: 'income',
    },
    {
      id: 'exp-1',
      accountId: 'chk-1',
      date: '2026-03-05',
      amount: -1200,
      currency: 'EUR',
      description: 'Groceries',
      category: 'Groceries',
      type: 'expense',
    },
  ];

  const debtProgress = computeDebtReductionProgress(mortgage, txs);
  assert.equal(debtProgress.remainingPrincipal, 195000);
  assert.equal(debtProgress.principalReduced, 5000);
  assert.equal(debtProgress.lifetimeCashPaid, 1650);
  assert.equal(debtProgress.interestPaidCumulative, 501);

  // AT-100: Canonical metrics match Crystal's authoritative calculateAccountTotals identically
  const canonical = calculateAccountTotals([checking, mortgage], txs, {}, { referenceDate: new Date('2026-03-31T00:00:00') });
  const indicators = computeCanonicalChallengeIndicators({
    accounts: [checking, mortgage],
    transactions: txs,
    todayIso: '2026-03-31',
    startDate: '2026-03-01',
    endDate: '2026-03-31',
    convertToEur: a => a,
    reportingCurrency: 'EUR',
  });
  assert.equal(indicators.totalDebt, canonical.totalDebt);
  assert.equal(indicators.netWorth, canonical.netWorth);
  assert.equal(indicators.missingDataPolicy, 'exclude_and_disclose');

  // AT-101: Window starting before first recorded transaction coverage cannot unlock a no-spend achievement
  const ineligible = evaluateNoSpendEligibility(txs, '2026-02-01', '2026-03-10');
  assert.equal(ineligible.eligibleForAchievement, false);
  assert.ok(ineligible.unverifiedDays > 0);

  const eligible = evaluateNoSpendEligibility(txs, '2026-03-02', '2026-03-04', '2026-03-01');
  assert.equal(eligible.eligibleForAchievement, true);
  assert.equal(eligible.verifiedNoSpendDays, 3);

  // AT-102: Historical badges preserved across migration
  const merged = migrateLegacyBadgesPreservingHistory(['legacy-badge-1', 'starter'], ['starter', 'sprint-master']);
  assert.deepEqual(merged, ['legacy-badge-1', 'starter', 'sprint-master']);
});

test('IR-803..IR-805 & AT-103 / AT-104: Wrapped wealth bridge transfer-neutrality and complete private redaction', () => {
  // AT-103: Paying down 1000 debt principal or buying 2000 ETF is transfer-neutral in net worth bridge
  const bridge = buildYearbookWealthBridge({
    reportingCurrency: 'EUR',
    openingNetWorth: 50000,
    netOperatingSavings: 12000,
    investmentValuationChange: 3500,
    fxTranslationEffect: -500,
    debtPrincipalRepaidInformational: 6000,
    investmentPurchasesInformational: 10000,
    closingNetWorth: 65000,
  });
  assert.equal(bridge.residual, 0, 'Principal repayments & investment purchases must never double-count in Net Worth change (AT-103)');

  const wrapped = buildWrapped(
    2026,
    [
      { id: 'w1', accountId: 'chk', date: '2026-03-01', amount: 4500, currency: 'EUR', description: 'ACME Payroll', merchant: 'ACME Corp', category: 'Salary', type: 'income' },
      { id: 'w2', accountId: 'chk', date: '2026-03-03', amount: -850, currency: 'EUR', description: 'Secret Gourmet Bistro', merchant: 'Secret Gourmet Bistro', category: 'Dining', type: 'expense' },
    ],
    [{ id: 'chk', name: 'Personal Vault', type: 'Checking', balance: 10000, currency: 'EUR' }],
    [],
    new Date('2026-12-17T00:00:00'),
    []
  );

  // AT-104: Private redacted export removes exact amounts, merchant names, and category names from every string/datum
  const redacted = buildYearbookExportPayload({
    wrapped,
    bridge,
    privacy: {
      hideAmounts: true,
      hideNames: true,
      hideMerchants: true,
      hideAccounts: true,
    },
    reportingCurrency: 'EUR',
    generatedAtIso: '2026-12-17T18:00:00Z',
  });
  assert.equal(redacted.publicShareEnabled, false);
  assert.equal(redacted.metadata.redacted, true);
  const serialized = JSON.stringify(redacted);
  assert.ok(!serialized.includes('4500'), 'Redacted export hides income numbers');
  assert.ok(!serialized.includes('850'), 'Redacted export hides expense numbers');
  assert.ok(!serialized.includes('Secret Gourmet Bistro'), 'Redacted export hides merchant names');
  assert.ok(!serialized.includes('65000'), 'Redacted export hides net worth amounts');
});
