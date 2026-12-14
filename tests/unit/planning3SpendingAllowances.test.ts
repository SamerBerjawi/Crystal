import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransaction, RecurringTransactionOverride } from '../../types';
import {
  allowanceMonthlyTotals,
  allowancePeriodBounds,
  effectiveAllowanceAmount,
  splitAmountAcrossAllocations,
  validateAllowanceAllocations,
} from '../../utils/spendingAllowances';
import { applyOccurrenceAction } from '../../utils/occurrenceOverrides';
import { buildOccurrences, makeConverter, moveFuture, splitSeriesAt } from '../../utils/scheduleModel';
import { forecastFromData, lowestPoint } from '../../utils/forecastModel';

const d = (s: string) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
};

const eur = makeConverter('EUR', { EUR: 1, USD: 0.5 });

const checkingPersonal: Account = { id: 'chk-p', name: 'Personal Checking', type: 'Checking', balance: 1500, currency: 'EUR', isPrimary: true };
const checkingJoint: Account = { id: 'chk-j', name: 'Joint Checking', type: 'Checking', balance: 1000, currency: 'EUR' };

const weeklyAllowance = (over: Partial<RecurringTransaction> = {}): RecurringTransaction => ({
  id: 'allow-groceries',
  accountId: 'chk-p',
  description: 'Weekly groceries',
  amount: 200,
  category: 'Groceries',
  type: 'expense',
  currency: 'EUR',
  frequency: 'weekly',
  frequencyInterval: 1,
  startDate: '2026-12-07', // Monday
  nextDueDate: '2026-12-07',
  weekendAdjustment: 'on',
  spendingAllowance: {
    kind: 'allowance',
    mode: 'manual',
    carryPolicy: 'none',
  },
  ...over,
});

test('A04 / A05 confirming €200 weekly allowance produces 1 dated occurrence per week, exact 4/5-week monthly totals, and zero ledger entries', () => {
  const rt = weeklyAllowance({ startDate: '2026-11-02', nextDueDate: '2026-11-02' });
  // Nov 2026 Mondays: 2, 9, 16, 23, 30 -> 5 Mondays = €1,000
  const nov = allowanceMonthlyTotals(rt, [], 2026, 10);
  assert.equal(nov.occurrenceCount, 5);
  assert.equal(nov.exactTotal, 1000);
  assert.equal(nov.monthlyAverage, 866.67);

  // Dec 2026 Mondays: 7, 14, 21, 28 -> 4 Mondays = €800
  const dec = allowanceMonthlyTotals(rt, [], 2026, 11);
  assert.equal(dec.occurrenceCount, 4);
  assert.equal(dec.exactTotal, 800);
  assert.equal(dec.monthlyAverage, 866.67);

  // Forecast produces exact dated events and zero ledger rows
  const txs: never[] = [];
  const proj = forecastFromData(
    { accounts: [checkingPersonal], recurring: [rt], overrides: [], bills: [], transactions: txs },
    [checkingPersonal],
    [],
    [],
    d('2026-12-07'),
    d('2026-12-31'),
    eur,
  );
  assert.equal(proj.events.length, 4);
  assert.deepEqual(proj.events.map(e => e.date), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.ok(proj.events.every(e => e.certainty === 'estimated'));
  assert.equal(txs.length, 0);
});

test('A06 weekly anchor stays stable across DST transitions and year boundaries', () => {
  // EU DST change on 2026-10-25 (Sunday); weekly Monday anchor 2026-10-19 must stay Monday across Oct->Nov and Dec->Jan
  const rt = weeklyAllowance({ startDate: '2026-10-19', nextDueDate: '2026-10-19' });
  const occs = buildOccurrences({
    recurring: [rt],
    overrides: [],
    bills: [],
    accounts: [checkingPersonal],
    transactions: [],
    from: d('2026-10-19'),
    to: d('2027-01-18'),
    today: d('2026-10-19'),
    includeSynthetic: false,
  });
  for (const occ of occs) {
    assert.equal(d(occ.originalDate).getDay(), 1, `expected Monday for ${occ.originalDate}`);
  }
  assert.ok(occs.some(o => o.originalDate === '2026-12-28'));
  assert.ok(occs.some(o => o.originalDate === '2027-01-04'));

  const dstBounds = allowancePeriodBounds('2026-10-19', 'weekly', 1);
  assert.deepEqual(dstBounds, {
    periodStart: '2026-10-19',
    periodEndExclusive: '2026-10-26',
    periodEndInclusive: '2026-10-25',
  });
});

test('A07 legacy recurring estimate without spendingAllowance keeps identical baseline behavior', () => {
  const legacy: RecurringTransaction = {
    id: 'legacy-weekly',
    accountId: 'chk-p',
    description: 'Legacy weekly groceries',
    amount: 150,
    category: 'Groceries',
    type: 'expense',
    currency: 'EUR',
    frequency: 'weekly',
    startDate: '2026-12-07',
    nextDueDate: '2026-12-07',
    weekendAdjustment: 'on',
  };
  const proj = forecastFromData(
    { accounts: [checkingPersonal], recurring: [legacy], overrides: [], bills: [], transactions: [] },
    [checkingPersonal],
    [],
    [],
    d('2026-12-07'),
    d('2026-12-31'),
    eur,
  );
  assert.equal(proj.events.length, 4);
  assert.ok(proj.events.every(e => e.certainty === 'scheduled' && !e.occurrence?.allowanceState));
  assert.equal(proj.days.at(-1)?.cash, 900);
});

test('A14 split €200 allowance into €120 Personal + €80 Joint enforces exact legs and account minima', () => {
  const splitAllocations = [
    { accountId: 'chk-p', amount: 120 },
    { accountId: 'chk-j', amount: 80 },
  ];
  assert.equal(validateAllowanceAllocations(200, splitAllocations, [checkingPersonal, checkingJoint], 'EUR').ok, true);
  assert.equal(validateAllowanceAllocations(200, [{ accountId: 'chk-p', amount: 100 }, { accountId: 'chk-j', amount: 80 }]).ok, false);

  const unevenSplit = splitAmountAcrossAllocations(100, [
    { accountId: 'chk-p', amount: 66.67 },
    { accountId: 'chk-j', amount: 33.33 },
  ]);
  assert.equal(unevenSplit[0].amount + unevenSplit[1].amount, 100);

  const rt = weeklyAllowance({
    spendingAllowance: {
      kind: 'allowance',
      mode: 'manual',
      accountAllocations: splitAllocations,
    },
  });
  const proj = forecastFromData(
    { accounts: [checkingPersonal, checkingJoint], recurring: [rt], overrides: [], bills: [], transactions: [] },
    [checkingPersonal, checkingJoint],
    [],
    [],
    d('2026-12-07'),
    d('2026-12-28'),
    eur,
  );
  // 4 weeks: chk-p drops 4*120 = 480 (1500 -> 1020), chk-j drops 4*80 = 320 (1000 -> 680)
  const last = proj.days.at(-1)!;
  assert.equal(last.byAccount['chk-p'], 1020);
  assert.equal(last.byAccount['chk-j'], 680);
  assert.equal(last.cash, 1700);
  assert.equal(lowestPoint(proj.days)?.value, 1700);
});

test('A16 / A17 / A18 skip/close week creates no phantom overdue debt, single-week override stays isolated, and future split preserves overrides', () => {
  const rt = weeklyAllowance({
    startDate: '2026-12-01',
    nextDueDate: '2026-12-01', // Past week Dec 1..Dec 7
    spendingAllowance: {
      kind: 'allowance',
      mode: 'manual',
      carryPolicy: 'none',
      seasonalAmounts: [{ id: 's1', fromDate: '2026-12-22', toDate: '2026-12-28', amount: 320, label: 'Holiday' }],
    },
  });

  // Verify seasonal amount applies only to 2026-12-22
  assert.equal(effectiveAllowanceAmount(rt, '2026-12-15'), 200);
  assert.equal(effectiveAllowanceAmount(rt, '2026-12-22'), 320);

  // Override 2026-12-15 to €150, close 2026-12-08 via applyOccurrenceAction
  const editRes = applyOccurrenceAction(
    undefined,
    { sourceId: rt.id, originalDate: '2026-12-15', source: { amount: 200, date: '2026-12-15', accountId: 'chk-p' } },
    { type: 'edit', amount: 150, reason: 'Away for weekend' },
    d('2026-12-09'),
    0,
  );
  assert.equal(editRes.ok, true);
  const closeRes = applyOccurrenceAction(
    undefined,
    { sourceId: rt.id, originalDate: '2026-12-08', source: { amount: 200, date: '2026-12-08', accountId: 'chk-p' } },
    { type: 'close', reason: 'Week closed early' },
    d('2026-12-09'),
    0,
  );
  assert.equal(closeRes.ok, true);

  const overrides: RecurringTransactionOverride[] = [
    ...(editRes.ok && editRes.override ? [editRes.override] : []),
    ...(closeRes.ok && closeRes.override ? [closeRes.override] : []),
  ];

  // Today is 2026-12-10: Dec 1..7 is past-ended (no phantom debt), Dec 8 is manually closed, Dec 15 is €150, Dec 22 is €320
  const proj = forecastFromData(
    { accounts: [checkingPersonal], recurring: [rt], overrides, bills: [], transactions: [] },
    [checkingPersonal],
    [],
    [],
    d('2026-12-10'),
    d('2026-12-28'),
    eur,
  );
  assert.deepEqual(proj.events.map(e => [e.dueDate, Math.abs(e.amount)]), [
    ['2026-12-15', 150],
    ['2026-12-22', 320],
  ]);

  // A18: splitting future series preserves past occurrences on ended and starts new series at split date
  const { ended, started } = splitSeriesAt(rt, '2026-12-22', { ...rt, amount: 240 });
  assert.equal(ended.endDate, '2026-12-21');
  assert.equal(started.nextDueDate, '2026-12-22');
  assert.equal(started.amount, 240);
  const movedFuture = moveFuture(rt, '2026-12-22', '2026-12-23');
  assert.equal(movedFuture.ended.endDate, '2026-12-21');
  assert.equal(movedFuture.started.nextDueDate, '2026-12-23');
});
