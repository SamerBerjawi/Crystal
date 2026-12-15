import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Category, RecurringTransaction, RecurringTransactionOverride, Transaction } from '../../types';
import { buildOccurrences, makeConverter } from '../../utils/scheduleModel';
import { batchReconcileAllowanceAmount } from '../../utils/spendingAllowances';
import { forecastFromData } from '../../utils/forecastModel';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};

const TODAY = d('2026-12-10');
const END = d('2026-12-13'); // Single active week 2026-12-07..2026-12-13
const eur = makeConverter('EUR', { EUR: 1, GBP: 1.15 });

const categories: Category[] = [
  {
    id: 'food',
    name: 'Food',
    color: '#2F5C50',
    classification: 'expense',
    subCategories: [
      { id: 'groc', name: 'Groceries', color: '#2F5C50', classification: 'expense', subCategories: [], parentId: 'food' },
      { id: 'rest', name: 'Restaurants', color: '#2F5C50', classification: 'expense', subCategories: [], parentId: 'food' },
    ],
  },
];

const personalChecking: Account = { id: 'chk-p', name: 'Personal Checking', type: 'Checking', balance: 1000, currency: 'EUR', isPrimary: true };
const jointChecking: Account = { id: 'chk-j', name: 'Joint Checking', type: 'Checking', balance: 800, currency: 'EUR' };
const creditCard: Account = { id: 'cc-1', name: 'Credit Card', type: 'Credit Card', balance: -200, currency: 'EUR', statementStartDate: 1, paymentDate: 20, settlementAccountId: 'chk-p' };

const makeAllowance = (id: string, over: Partial<RecurringTransaction> = {}): RecurringTransaction => ({
  id,
  accountId: 'chk-p',
  description: 'Weekly groceries',
  amount: 200,
  category: 'Groceries',
  type: 'expense',
  currency: 'EUR',
  frequency: 'weekly',
  startDate: '2026-12-07',
  nextDueDate: '2026-12-07',
  weekendAdjustment: 'on',
  spendingAllowance: {
    kind: 'allowance',
    mode: 'auto',
    carryPolicy: 'none',
    ...(over.spendingAllowance ?? {}),
  },
  ...over,
});

test('A08 manual mode preserves full €200 estimate and flags overlap warning when spending occurred', () => {
  const manual = makeAllowance('allow-manual', { spendingAllowance: { kind: 'allowance', mode: 'manual' } });
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk-p', date: '2026-12-08', description: 'Market', amount: -135, category: 'Groceries', type: 'expense', currency: 'EUR' },
  ];
  const occs = buildOccurrences({
    recurring: [manual], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txs, from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(occs.length, 1);
  assert.equal(occs[0].amount, 200);
  assert.equal(occs[0].allowanceState?.actualSpent, 135);
  assert.equal(occs[0].allowanceState?.remainingEstimate, 200);
  assert.equal(occs[0].allowanceState?.overlapWarning, true);
});

test('A09 / A10 / A11 auto allowance reconciles €135->€65 remaining, €250->€0 remaining + €50 overrun, and recomputes on refund/reversal', () => {
  const auto = makeAllowance('allow-auto');
  const txsA09: Transaction[] = [
    { id: 't1', accountId: 'chk-p', date: '2026-12-08', description: 'Supermarket', amount: -135, category: 'Groceries', type: 'expense', currency: 'EUR' },
    { id: 't-pend', accountId: 'chk-p', date: '2026-12-10', description: 'Bakery pending', amount: -15, category: 'Groceries', type: 'expense', currency: 'EUR', isPending: true },
  ];
  const proj09 = forecastFromData(
    { accounts: [personalChecking], recurring: [auto], overrides: [], bills: [], categories, transactions: txsA09 },
    [personalChecking], [], [], TODAY, END, eur,
  );
  // Balance starts at €1000 (which already reflects €135 spent), remaining €65 projects closing cash €935; pending €15 stays evidence only
  assert.equal(proj09.events.length, 1);
  assert.equal(proj09.events[0].amount, -65);
  assert.equal(proj09.events[0].occurrence?.allowanceState?.pendingAmount, 15);
  assert.equal(proj09.days.at(-1)?.cash, 935);

  // A10: €250 booked -> €0 remaining, €50 over, zero negative future expense
  const txsA10: Transaction[] = [
    ...txsA09,
    { id: 't2', accountId: 'chk-p', date: '2026-12-09', description: 'Butcher', amount: -115, category: 'Groceries', type: 'expense', currency: 'EUR' },
  ];
  const proj10 = forecastFromData(
    { accounts: [personalChecking], recurring: [auto], overrides: [], bills: [], categories, transactions: txsA10 },
    [personalChecking], [], [], TODAY, END, eur,
  );
  assert.equal(proj10.events.length, 0);
  assert.equal(proj10.days.at(-1)?.cash, 1000);
  const occ10 = buildOccurrences({
    recurring: [auto], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txsA10, from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(occ10[0].allowanceState?.overrun, 50);
  assert.equal(occ10[0].allowanceState?.remainingEstimate, 0);

  // A11: €70 refund reduces actualSpent from 250 to 180 -> remaining becomes €20; reversal is ignored
  const txsA11: Transaction[] = [
    ...txsA10,
    { id: 't-ref', accountId: 'chk-p', date: '2026-12-10', description: 'Return', amount: 70, category: 'Groceries', type: 'income', currency: 'EUR' },
    { id: 't-rev', accountId: 'chk-p', date: '2026-12-10', description: 'Reversed spend', amount: -50, category: 'Groceries', type: 'expense', currency: 'EUR', isReversed: true },
  ];
  const occ11 = buildOccurrences({
    recurring: [auto], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txsA11, from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(occ11[0].allowanceState?.actualSpent, 180);
  assert.equal(occ11[0].allowanceState?.remainingEstimate, 20);
  assert.equal(occ11[0].allowanceState?.overrun, 0);
});

test('A12 / A13 / A15 exclusive allocation across competing allowances, unselected joint account exclusion, and card separation', () => {
  const allowA = makeAllowance('allow-a', { description: 'Food allowance A', category: 'Food' });
  const allowB = makeAllowance('allow-b', { description: 'Groceries allowance B', category: 'Groceries' });
  const txs: Transaction[] = [
    { id: 't-personal', accountId: 'chk-p', date: '2026-12-08', description: 'Personal grocer', amount: -80, category: 'Groceries', type: 'expense', currency: 'EUR' },
    // A13: unselected joint account spending must NOT reduce Personal allowance
    { id: 't-joint', accountId: 'chk-j', date: '2026-12-08', description: 'Joint grocer', amount: -90, category: 'Groceries', type: 'expense', currency: 'EUR' },
    // A15: credit card purchase & card settlement transfer must NOT offset checking cash allowance
    { id: 't-card', accountId: 'cc-1', date: '2026-12-08', description: 'Card restaurant', amount: -60, category: 'Restaurants', type: 'expense', currency: 'EUR' },
    { id: 't-xfer-out', accountId: 'chk-p', date: '2026-12-09', description: 'Card settlement', amount: -60, category: 'Food', type: 'expense', currency: 'EUR', transferId: 'tr-1' },
    { id: 't-xfer-in', accountId: 'cc-1', date: '2026-12-09', description: 'Card settlement', amount: 60, category: 'Food', type: 'income', currency: 'EUR', transferId: 'tr-1' },
  ];

  const occs = buildOccurrences({
    recurring: [allowA, allowB], overrides: [], bills: [], categories,
    accounts: [personalChecking, jointChecking, creditCard], transactions: txs,
    from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  const stateA = occs.find(o => o.sourceId === 'allow-a')!.allowanceState!;
  const stateB = occs.find(o => o.sourceId === 'allow-b')!.allowanceState!;

  // Exactly one allowance consumes €80 (`t-personal`), never €160 total; both flag collision
  assert.equal(stateA.actualSpent + stateB.actualSpent, 80);
  assert.deepEqual(stateA.collisionAllowanceIds, ['allow-b']);
  assert.deepEqual(stateB.collisionAllowanceIds, ['allow-a']);
  // Card spending flagged separately on Food allowance without offsetting checking cash
  assert.equal(stateA.cardFundedWarning, true);
  // Joint spending ignored
  assert.ok(!stateA.evidenceTxIds.includes('t-joint') && !stateB.evidenceTxIds.includes('t-joint'));
});

test('A86 manual lock on remaining amount persists across new actuals, flags conflict, and reset recalculates', () => {
  const auto = makeAllowance('allow-lock');
  const txs: Transaction[] = [
    { id: 't1', accountId: 'chk-p', date: '2026-12-08', description: 'Supermarket', amount: -100, category: 'Groceries', type: 'expense', currency: 'EUR' },
  ];
  const lockedOverride: RecurringTransactionOverride = {
    recurringTransactionId: 'allow-lock',
    originalDate: '2026-12-07',
    amount: 140, // user locked remaining at €140 even though auto suggests €100
    revision: 1,
  };

  const lockedOccs = buildOccurrences({
    recurring: [auto], overrides: [lockedOverride], bills: [], categories,
    accounts: [personalChecking], transactions: txs, from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(lockedOccs[0].amount, 140);
  assert.equal(lockedOccs[0].allowanceState?.remainingEstimate, 140);
  assert.equal(lockedOccs[0].allowanceState?.autoSuggestedRemaining, 100);
  assert.equal(lockedOccs[0].allowanceState?.lockConflict, true);

  // Reset recalculates to €100
  const unlockedOccs = buildOccurrences({
    recurring: [auto], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txs, from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(unlockedOccs[0].amount, 100);
  assert.equal(unlockedOccs[0].allowanceState?.lockConflict, false);
});

test('P3-04 carry-unused rolls unused remainder forward to next active period without creating overdue past debt', () => {
  // Week 1: 2026-11-30..2026-12-06 (ended relative to TODAY 2026-12-10); spent €135 -> €65 unused!
  // Week 2: 2026-12-07..2026-12-13 (active week containing TODAY 2026-12-10); spent €25 -> carriedIn €65 -> €265 pool - €25 = €240 remaining!
  const carryAllowance = makeAllowance('allow-carry', {
    startDate: '2026-11-30',
    nextDueDate: '2026-11-30',
    spendingAllowance: { kind: 'allowance', mode: 'auto', carryPolicy: 'carry-unused' },
  });
  const txs: Transaction[] = [
    { id: 't-w1', accountId: 'chk-p', date: '2026-12-02', description: 'Week 1 spend', amount: -135, category: 'Groceries', type: 'expense', currency: 'EUR' },
    { id: 't-w2', accountId: 'chk-p', date: '2026-12-08', description: 'Week 2 spend', amount: -25, category: 'Groceries', type: 'expense', currency: 'EUR' },
  ];

  const occs = buildOccurrences({
    recurring: [carryAllowance], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txs,
    from: d('2026-11-30'), to: d('2026-12-20'), today: TODAY, overdueDays: 14, includeSynthetic: false,
  });

  const w1 = occs.find(o => o.originalDate === '2026-11-30')!;
  const w2 = occs.find(o => o.originalDate === '2026-12-07')!;
  const w3 = occs.find(o => o.originalDate === '2026-12-14')!;
  assert.equal(w1.allowanceState?.closedPeriod, true);
  assert.equal(w1.allowanceState?.remainingEstimate, 0); // no phantom overdue from ended week
  assert.equal(w2.allowanceState?.carriedIn, 65);
  assert.equal(w2.allowanceState?.remainingEstimate, 240);
  assert.equal(w2.amount, 240);
  assert.equal(w3.allowanceState?.carriedIn ?? 0, 0);
  assert.equal(w3.amount, 200);

  // Manual close on week 1 cancels carry-forward
  const manualClosedW1: RecurringTransactionOverride = {
    recurringTransactionId: 'allow-carry',
    originalDate: '2026-11-30',
    closedPeriod: true,
    revision: 1,
  };
  const closedOccs = buildOccurrences({
    recurring: [carryAllowance], overrides: [manualClosedW1], bills: [], categories,
    accounts: [personalChecking], transactions: txs,
    from: d('2026-11-30'), to: d('2026-12-20'), today: TODAY, overdueDays: 14, includeSynthetic: false,
  });
  const w2AfterClose = closedOccs.find(o => o.originalDate === '2026-12-07')!;
  assert.equal(w2AfterClose.allowanceState?.carriedIn ?? 0, 0);
  assert.equal(w2AfterClose.allowanceState?.remainingEstimate, 175);
});

test('P3-04 configurable includePendingInAuto policy and batchReconcileAllowanceAmount', () => {
  const withPending = makeAllowance('allow-pend', {
    spendingAllowance: { kind: 'allowance', mode: 'auto', carryPolicy: 'none', includePendingInAuto: true },
  });
  const txs: Transaction[] = [
    { id: 't-book', accountId: 'chk-p', date: '2026-12-08', description: 'Market', amount: -80, category: 'Groceries', type: 'expense', currency: 'EUR' },
    { id: 't-pend', accountId: 'chk-p', date: '2026-12-09', description: 'Pending hold', amount: -35, category: 'Groceries', type: 'expense', currency: 'EUR', isPending: true },
  ];

  const occs = buildOccurrences({
    recurring: [withPending], overrides: [], bills: [], categories,
    accounts: [personalChecking], transactions: txs,
    from: d('2026-12-07'), to: END, today: TODAY, includeSynthetic: false,
  });
  assert.equal(occs[0].allowanceState?.actualSpent, 80);
  assert.equal(occs[0].allowanceState?.pendingDeducted, 35);
  assert.equal(occs[0].allowanceState?.remainingEstimate, 85);

  const batch = batchReconcileAllowanceAmount(200, [-42.5, -37.25]);
  assert.equal(batch.deductedTotal, 79.75);
  assert.equal(batch.remainingAmount, 120.25);
});
