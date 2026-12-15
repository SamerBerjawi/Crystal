import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, Transaction } from '../../types';
import { buildOccurrences } from '../../utils/scheduleModel';
import {
  cancelServiceAtPeriodEnd,
  detectSubscriptions,
  seriesFromDetected,
  simulateSubscriptionScenario,
  subscriptionAccountSummary,
  subscriptionCashProjection,
} from '../../utils/subscriptionsModel';

const eur = (n: number) => n;
const TODAY = new Date(2026, 11, 15);

const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 4000, currency: 'EUR', isPrimary: true };
const sav: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 2000, currency: 'EUR' };

const makeTx = (over: Partial<Transaction>): Transaction => ({
  id: `${over.date}-${over.merchant}-${over.amount}-${over.accountId ?? 'chk'}`,
  accountId: 'chk',
  date: '2026-11-01',
  description: over.merchant || 'Charge',
  merchant: over.merchant || 'Charge',
  amount: -10,
  category: 'Subscriptions',
  type: 'expense',
  currency: 'EUR',
  ...over,
});

test('P4-06 / A58: scoped candidate dismissal and sibling service separation across merchant/tiers/account change', () => {
  const txs: Transaction[] = [
    // Tier 1 & Tier 2 under same merchant prefix
    makeTx({ id: 's1', date: '2026-09-05', merchant: 'StreamCo', description: 'StreamCo Basic', amount: -4.99 }),
    makeTx({ id: 's2', date: '2026-10-05', merchant: 'StreamCo', description: 'StreamCo Basic', amount: -4.99 }),
    makeTx({ id: 's3', date: '2026-11-05', merchant: 'StreamCo', description: 'StreamCo Basic', amount: -4.99 }),
    makeTx({ id: 'p1', date: '2026-09-18', merchant: 'StreamCo', description: 'StreamCo Pro', amount: -19.99, accountId: 'chk' }),
    makeTx({ id: 'p2', date: '2026-10-18', merchant: 'StreamCo', description: 'StreamCo Pro', amount: -19.99, accountId: 'chk' }),
    makeTx({ id: 'p3', date: '2026-11-18', merchant: 'StreamCo', description: 'StreamCo Pro', amount: -19.99, accountId: 'sav' }),
    // Semiannual billing + pending/future/reversed noise
    makeTx({ id: 'q1', date: '2026-05-15', merchant: 'CloudVault', amount: -60 }),
    makeTx({ id: 'q2', date: '2026-11-14', merchant: 'CloudVault', amount: -60 }),
    makeTx({ id: 'noise-p', date: '2026-12-01', merchant: 'Ghost', amount: -12, isPending: true }),
    makeTx({ id: 'noise-r', date: '2026-11-01', merchant: 'Ghost', amount: -12, isReversed: true }),
    makeTx({ id: 'noise-f', date: '2027-01-01', merchant: 'Ghost', amount: -12 }),
  ];

  const found = detectSubscriptions(txs, [], [], TODAY);
  assert.equal(found.length, 3);
  const basic = found.find(c => Math.abs(c.amount - 4.99) < 0.01)!;
  const pro = found.find(c => Math.abs(c.amount - 19.99) < 0.01)!;
  const semi = found.find(c => c.merchant === 'CloudVault')!;
  assert.equal(pro.accountChangedFrom, 'chk');
  assert.equal(semi.frequency, 'monthly');
  assert.equal(semi.frequencyInterval, 6);

  // Scoped dismissal hides ONLY StreamCo Basic, leaving StreamCo Pro untouched
  const afterDismiss = detectSubscriptions(txs, [], [basic.key], TODAY);
  assert.ok(!afterDismiss.some(c => c.key === basic.key));
  assert.ok(afterDismiss.some(c => c.key === pro.key));

  const semiDraft = seriesFromDetected(semi, TODAY);
  assert.equal(semiDraft.frequency, 'monthly');
  assert.equal(semiDraft.frequencyInterval, 6);
});

test('P4-07 / A61: effective-dated price change leaves January unchanged and applies new price from February onward', () => {
  const service: RecurringTransaction = {
    id: 'sub-music',
    accountId: 'chk',
    description: 'Music Plus',
    merchant: 'Music Plus',
    amount: 10,
    type: 'expense',
    category: 'Subscriptions',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-10-15',
    nextDueDate: '2027-01-15',
    weekendAdjustment: 'on',
    subscriptionDetails: {
      priceHistory: [
        { id: 'rev-feb', effectiveDate: '2027-02-01', amount: 15, status: 'confirmed' },
      ],
    },
  };

  const occs = buildOccurrences({
    recurring: [service],
    overrides: [],
    bills: [],
    accounts: [chk],
    transactions: [],
    from: new Date(2027, 0, 1),
    to: new Date(2027, 2, 31),
    today: new Date(2027, 0, 1),
  });
  assert.deepEqual(
    occs.map(o => [o.date, o.amount]),
    [
      ['2027-01-15', 10],
      ['2027-02-15', 15],
      ['2027-03-15', 15],
    ],
  );
});

test('P4-07 / P4-08 / A62: cancelling prepaid annual service yields zero immediate fake savings, preserves access end date, and compares dated cash', () => {
  const monthlySub: RecurringTransaction = {
    id: 'sub-m',
    accountId: 'chk',
    description: 'Gym Membership',
    amount: 30,
    type: 'expense',
    category: 'Fitness',
    currency: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-20',
    nextDueDate: '2026-12-20',
    weekendAdjustment: 'on',
  };
  const prepaidAnnual: RecurringTransaction = {
    id: 'sub-annual',
    accountId: 'sav',
    description: 'Suite Annual Prepaid',
    amount: 120,
    type: 'expense',
    category: 'Software',
    currency: 'EUR',
    frequency: 'yearly',
    startDate: '2026-06-01',
    nextDueDate: '2027-06-01',
    weekendAdjustment: 'on',
    subscriptionDetails: {
      prepaidNonRefundable: true,
      accessEndsOn: '2027-05-31',
    },
  };

  const proj = subscriptionCashProjection([monthlySub, prepaidAnnual], TODAY, eur);
  assert.equal(proj.charges30d, 30);
  assert.equal(proj.charges365d, 12 * 30 + 120);
  assert.equal(proj.monthlyEquivalent, 40);

  const byAcc = subscriptionAccountSummary([monthlySub, prepaidAnnual], [chk, sav], TODAY, eur);
  assert.equal(byAcc.find(a => a.accountId === 'chk')?.charges365d, 360);
  assert.equal(byAcc.find(a => a.accountId === 'sav')?.charges365d, 120);

  // Cancelling prepaid annual stops the June 2027 renewal but does NOT invent an immediate refund/30d cash saving (A62)
  const cancelledPrepaid = cancelServiceAtPeriodEnd(prepaidAnnual, TODAY);
  assert.equal(cancelledPrepaid.subscriptionDetails?.accessEndsOn, '2027-05-31');
  assert.equal(cancelledPrepaid.endDate, '2027-05-31');

  const sim = simulateSubscriptionScenario(
    [monthlySub, prepaidAnnual],
    TODAY,
    eur,
    [{ serviceId: 'sub-annual', kind: 'cancel', prepaidNonRefundable: true }],
  );
  assert.equal(sim.datedCashSaved30d, 0);
  assert.equal(sim.datedCashSaved90d, 0);
  assert.equal(sim.datedCashSaved365d, 120);
  assert.equal(sim.prepaidNoticeCount, 1);
});
