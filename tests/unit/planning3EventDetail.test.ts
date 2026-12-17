import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecurringTransaction } from '../../types';
import type { Occurrence } from '../../utils/scheduleModel';
import { describeOccurrence } from '../../utils/eventDetail';

/* Planning 3.0 P2-02: the shared event sheet's facts. */

const base = {
  key: 'rent|2026-12-15', source: 'recurring', sourceId: 'rent', originalDate: '2026-12-15', date: '2026-12-15', amount: 300, currency: 'EUR',
  flow: 'out', type: 'expense', description: 'Rent', status: 'upcoming', isOverride: false, isReadOnly: false,
  sourceValues: { amount: 300, date: '2026-12-15', accountId: 'chk' }, accountId: 'chk',
} as Occurrence;

test('an untouched series payment: scheduled, open, source and expected agree', () => {
  const d = describeOccurrence(base);
  assert.deepEqual([d.sourceLabel, d.certainty, d.status, d.sourceAmount, d.expectedAmount, d.paidAmount, d.changed], ['Recurring series', 'scheduled', 'open', 300, 300, 0, []]);
});

test('a forecast-only change keeps the source amount and date beside the new ones (A21, A22)', () => {
  const o = { ...base, amount: 250, date: '2026-12-18', accountId: 'joint', isOverride: true, override: { recurringTransactionId: 'rent', originalDate: '2026-12-15', amount: 250, date: '2026-12-18', accountId: 'joint', reason: 'Landlord agreed', updatedAt: '2026-12-09T10:00:00Z' } } as Occurrence;
  const d = describeOccurrence(o);
  assert.deepEqual(d.changed, ['amount', 'date', 'account']);
  assert.deepEqual([d.sourceAmount, d.expectedAmount, d.dates.due, d.dates.expected, d.reason], [300, 250, '2026-12-15', '2026-12-18', 'Landlord agreed']);
});

test('statuses: part paid, paid with date, left out, resolved without a transaction, overdue', () => {
  assert.equal(describeOccurrence({ ...base, amount: 200, originalAmount: 300, allocatedAmount: 100 } as Occurrence).status, 'part paid');
  const paid = describeOccurrence({ ...base, status: 'paid', matchedTransactionId: 't1' } as Occurrence, () => '2026-12-14');
  assert.deepEqual([paid.status, paid.dates.paid], ['paid', '2026-12-14']);
  assert.equal(describeOccurrence({ ...base, status: 'skipped', suppressed: true } as Occurrence).status, 'left out');
  assert.equal(describeOccurrence({ ...base, status: 'skipped' } as Occurrence).status, 'skipped');
  assert.equal(describeOccurrence({ ...base, status: 'paid', manualResolution: true } as Occurrence).status, 'resolved without transaction');
  assert.equal(describeOccurrence({ ...base, status: 'overdue' } as Occurrence).status, 'overdue');
});

test('derived and tax payments are contractual and point at their source', () => {
  const loanSeries = { id: 'loan-pmt-mortgage', isSynthetic: true, accountId: 'chk', toAccountId: 'mortgage', description: 'Mortgage', amount: 500, type: 'transfer', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-01', nextDueDate: '2026-12-15' } as RecurringTransaction;
  const loan = describeOccurrence({ ...base, source: 'loan', isReadOnly: true, series: loanSeries, principalAmount: 400, interestAmount: 100 } as Occurrence);
  assert.deepEqual([loan.sourceLabel, loan.certainty, loan.sourceAccountId, loan.principal, loan.interest], ['Loan schedule', 'contractual', 'mortgage', 400, 100]);
  const tax = describeOccurrence({ ...base, source: 'bill', bill: { id: 'warrant-tax-w1-0' } } as Occurrence);
  assert.deepEqual([tax.sourceLabel, tax.certainty], ['Tax payment term', 'contractual']);
});

test('subscription renewals carry the engine occurrence, so the sheet shows the same facts and overrides', async () => {
  const { renewals } = await import('../../utils/subscriptionsModel');
  const { makeConverter } = await import('../../utils/scheduleModel');
  const service = { id: 'music', accountId: 'chk', description: 'Music', merchant: 'Music', amount: 10, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-20', nextDueDate: '2026-12-20', isSubscription: true } as unknown as RecurringTransaction;
  const override = { recurringTransactionId: 'music', originalDate: '2026-12-20', amount: 12.5 };
  const [first] = renewals([service], new Date(2026, 11, 9), makeConverter('EUR', { EUR: 1 }), 30, { overrides: [override], accounts: [], transactions: [] });
  assert.equal(first.occurrence?.key, 'music|2026-12-20');
  const d = describeOccurrence(first.occurrence!);
  assert.deepEqual([d.expectedAmount, d.sourceAmount, d.changed], [12.5, 10, ['amount']]);
  assert.equal(first.amount, 12.5);
});

test('P2-02 a card row opens the first applicable recurring occurrence with its effective values', async () => {
  const { nextCardRecurringEvents } = await import('../../utils/eventDetail');
  const first = { ...base, accountId: 'card', amount: 25.75, date: '2026-12-18' };
  const later = { ...first, key: 'rent|2027-01-15', date: '2027-01-15' };
  const moved = { ...base, key: 'move', sourceId: 'move' };
  const rows = nextCardRecurringEvents([
    { occurrence: moved }, { occurrence: first }, { occurrence: later }, {},
  ], 'card');
  assert.equal(rows.size, 1);
  const event = rows.get('rent');
  assert.equal(event?.occurrence, first);
  assert.deepEqual(describeOccurrence(event!.occurrence!).dates, { due: '2026-12-15', expected: '2026-12-18', paid: undefined, partial: false });
});
