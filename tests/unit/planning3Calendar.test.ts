import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, FinancialGoal, RecurringTransaction, RecurringTransactionOverride, Transaction } from '../../types';
import { withOverride } from '../../utils/occurrenceOverrides';
import { moveFuture, moveSeries } from '../../utils/scheduleModel';
import { inStatusLayer, makeConverter, occurrenceDates, type Occurrence } from '../../utils/scheduleModel';
import { actualsByDay, actualsOnDay, defaultForecastAccounts, forecastFromData, projectionImpact, goalEventDays, projectedDay } from '../../utils/forecastModel';

/* Planning 3.0 Phase 2 (P2-01, PLN-23): Calendar reads Forecast's own projection. */

const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(y, m - 1, day); };
const eur = makeConverter('EUR', { EUR: 1 });
const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR', isPrimary: true };
const sav: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 0, currency: 'EUR' };
const brokerage: Account = { id: 'inv', name: 'Brokerage', type: 'Investment', balance: 5000, currency: 'EUR' };
const rent: RecurringTransaction = {
  id: 'rent', accountId: 'chk', description: 'Rent', amount: 300, type: 'expense', currency: 'EUR',
  frequency: 'monthly', startDate: '2026-12-15', nextDueDate: '2026-12-15', weekendAdjustment: 'on',
};
const booked: Transaction = { id: 'tx1', accountId: 'chk', date: '2026-12-15', description: 'Booked refund', amount: 50, category: 'Refund', type: 'income', currency: 'EUR' } as Transaction;
const goal: FinancialGoal = {
  id: 'g1', name: 'Holiday', type: 'one-time', transactionType: 'expense', amount: 200, currentAmount: 0, currency: 'EUR', date: '2026-12-20', paymentAccountId: 'chk',
} as FinancialGoal;

const project = (accounts: Account[]) => forecastFromData(
  { recurring: [rent], overrides: [], bills: [], accounts: [chk, sav, brokerage], transactions: [booked], loanPaymentOverrides: {} },
  accounts, [goal], ['g1'], d('2026-12-09'), d('2027-01-31'), eur,
);

test('default scope is primary accounts, else open liquid ones (shared by Forecast and Calendar)', () => {
  assert.deepEqual(defaultForecastAccounts([chk, sav, brokerage]).map(a => a.id), ['chk']);
  assert.deepEqual(defaultForecastAccounts([{ ...chk, isPrimary: false }, sav, brokerage, { ...sav, id: 'old', status: 'closed' }]).map(a => a.id), ['chk', 'sav']);
});

test('a day opens at the previous close and closes after its own events', () => {
  const p = project([chk]);
  const today = projectedDay(p, '2026-12-09')!;
  assert.equal(today.opening, p.start);
  const rentDay = projectedDay(p, '2026-12-15')!;
  // Rent −300 and the booked refund +50 land the same day; the refund is booked, so it is in `extra`.
  assert.equal(rentDay.closing, rentDay.opening - 300 + 50);
  assert.deepEqual(rentDay.extra.map(e => [e.kind, e.description]), [['ledger', 'Booked refund']]);
  assert.equal(projectedDay(p, '2026-12-16')!.opening, rentDay.closing);
  assert.equal(projectedDay(p, '2026-12-01'), null);
});

test('goal markers come from the projection, so they match Forecast scope', () => {
  const p = project([chk]);
  assert.deepEqual([...goalEventDays(p).entries()], [['2026-12-20', ['Holiday']]]);
  assert.equal(projectedDay(p, '2026-12-20')!.closing, projectedDay(p, '2026-12-20')!.opening - 200);
  // A goal paid from an account outside the scope moves nothing in it and shows no marker.
  assert.equal(goalEventDays(project([sav])).size, 0);
});

test('a day splits cash in, cash out and moves between in-scope accounts; closing − opening = in − out', () => {
  const toSavings: RecurringTransaction = { ...rent, id: 'save', description: 'To savings', amount: 100, type: 'transfer', toAccountId: 'sav', startDate: '2026-12-15', nextDueDate: '2026-12-15' };
  const p = forecastFromData(
    { recurring: [rent, toSavings], overrides: [], bills: [], accounts: [chk, sav], transactions: [booked], loanPaymentOverrides: {} },
    [chk, sav], [], [], d('2026-12-09'), d('2027-01-31'), eur,
  );
  const day = projectedDay(p, '2026-12-15')!;
  assert.deepEqual([day.in, day.out, day.moved], [50, 300, 100]);
  assert.equal(day.closing - day.opening, day.in - day.out);
  // With only checking in scope the same transfer is cash out.
  const narrow = projectedDay(forecastFromData(
    { recurring: [rent, toSavings], overrides: [], bills: [], accounts: [chk, sav], transactions: [booked], loanPaymentOverrides: {} },
    [chk], [], [], d('2026-12-09'), d('2027-01-31'), eur,
  ), '2026-12-15')!;
  assert.deepEqual([narrow.in, narrow.out, narrow.moved], [50, 400, 0]);
});

test('due, expected and paid dates stay separate on one occurrence', () => {
  const base = { key: 'rent|2026-12-15', source: 'recurring', sourceId: 'rent', originalDate: '2026-12-15', date: '2026-12-15', amount: 300, currency: 'EUR', flow: 'out', type: 'expense', description: 'Rent', status: 'upcoming', isOverride: false, isReadOnly: false } as Occurrence;
  assert.deepEqual(occurrenceDates(base), { due: '2026-12-15', expected: '2026-12-15', paid: undefined, partial: false });
  // Moved in the forecast: due date kept, expected date moves.
  const moved = { ...base, date: '2026-12-18', isOverride: true, sourceValues: { amount: 300, date: '2026-12-15' } } as Occurrence;
  assert.deepEqual([occurrenceDates(moved).due, occurrenceDates(moved).expected], ['2026-12-15', '2026-12-18']);
  // Weekend rule shifted the source date: due is the shifted source date, not the raw series date.
  const weekend = { ...base, originalDate: '2026-12-13', date: '2026-12-14', sourceValues: { amount: 300, date: '2026-12-14' } } as Occurrence;
  assert.equal(occurrenceDates(weekend).due, occurrenceDates(weekend).expected);
  // Same without an override (sourceValues is only attached to overridden occurrences): no false "moved" note.
  const shifted = { ...base, originalDate: '2026-12-13', date: '2026-12-14' } as Occurrence;
  assert.deepEqual([occurrenceDates(shifted).due, occurrenceDates(shifted).expected], ['2026-12-14', '2026-12-14']);
  const paid = { ...base, status: 'paid', matchedTransactionId: 'tx9' } as Occurrence;
  assert.equal(occurrenceDates(paid, id => (id === 'tx9' ? '2026-12-14T00:00:00' : undefined)).paid, '2026-12-14');
  assert.equal(occurrenceDates({ ...base, allocatedAmount: 100 } as Occurrence).partial, true);
  assert.equal(occurrenceDates({ ...paid, allocatedAmount: 300 } as Occurrence).partial, false);
});

test('status layers filter only what is shown', () => {
  const o = (status: Occurrence['status']) => ({ status } as Occurrence);
  const all = [o('overdue'), o('today'), o('upcoming'), o('paid'), o('skipped')];
  assert.equal(all.filter(x => inStatusLayer(x, 'all')).length, 5);
  assert.deepEqual(all.filter(x => inStatusLayer(x, 'open')).map(x => x.status), ['overdue', 'today', 'upcoming']);
  assert.deepEqual(all.filter(x => inStatusLayer(x, 'paid')).map(x => x.status), ['paid']);
  assert.deepEqual(all.filter(x => inStatusLayer(x, 'skipped')).map(x => x.status), ['skipped']);
});

test('actual layer: booked rows follow the balance engine, pending kept apart, scope respected', () => {
  const tx = (id: string, extra: Partial<Transaction> = {}) => ({ id, accountId: 'chk', date: '2026-12-05', description: id, amount: -10, category: 'X', type: 'expense', currency: 'EUR', ...extra } as Transaction);
  const rows = [
    tx('plain'),
    tx('pend', { isPending: true }),
    tx('parent', { isSplitParent: true, amount: -30 }),
    tx('child', { parentTransactionId: 'parent', amount: -15 }),
    tx('combined', { isCombinedParent: true }),
    tx('other-day', { date: '2026-12-06' }),
    tx('joint', { accountId: 'joint' }),
    tx('pending-child', { parentTransactionId: 'parent', isPending: true }),
  ];
  const { booked, pending } = actualsOnDay(rows, new Set(['chk']), '2026-12-05');
  assert.deepEqual(booked.map(t => t.id), ['plain', 'parent']);
  assert.deepEqual(pending.map(t => t.id), ['pend']);
  assert.deepEqual(actualsOnDay(rows, new Set(['joint']), '2026-12-05').booked.map(t => t.id), ['joint']);
});

test('actualsByDay groups a date range in one pass and agrees with actualsOnDay', () => {
  const tx = (id: string, date: string, extra: Partial<Transaction> = {}) => ({ id, accountId: 'chk', date, description: id, amount: -10, category: 'X', type: 'expense', currency: 'EUR', ...extra } as Transaction);
  const rows = [tx('a', '2026-12-01'), tx('b', '2026-12-03'), tx('c', '2026-12-03', { isPending: true }), tx('d', '2026-12-08'), tx('e', '2026-11-30')];
  const map = actualsByDay(rows, new Set(['chk']), '2026-12-01', '2026-12-07');
  assert.deepEqual([...map.keys()], ['2026-12-01', '2026-12-03']);
  assert.deepEqual(map.get('2026-12-03'), actualsOnDay(rows, new Set(['chk']), '2026-12-03'));
  assert.deepEqual([map.get('2026-12-03')!.booked.length, map.get('2026-12-03')!.pending.length], [1, 1]);
});

test('editor preview: a draft override changes lowest point and closing cash by exactly its amount, nothing saved', () => {
  const data = (overrides: RecurringTransactionOverride[]) => ({ recurring: [rent], overrides, bills: [], accounts: [chk], transactions: [], loanPaymentOverrides: {} });
  const saved: RecurringTransactionOverride[] = [];
  const before = forecastFromData(data(saved), [chk], [], [], d('2026-12-09'), d('2027-01-31'), eur);
  const draft = { recurringTransactionId: 'rent', originalDate: '2026-12-15', amount: 350 };
  const after = forecastFromData(data(withOverride(saved, 'rent', '2026-12-15', draft)), [chk], [], [], d('2026-12-09'), d('2027-01-31'), eur);
  const impact = projectionImpact(before, after);
  assert.equal(impact.endBefore - impact.endAfter, 50);
  assert.equal(impact.lowestBefore!.value - impact.lowestAfter!.value, 50);
  assert.equal(saved.length, 0);
  // Removing the draft (null) gives back the saved list.
  assert.deepEqual(withOverride([draft], 'rent', '2026-12-15', null), []);
});

test('move chooser preview: just this one, this and later, whole series differ as expected', () => {
  const run = (recurring: RecurringTransaction[], overrides: RecurringTransactionOverride[] = []) =>
    forecastFromData({ recurring, overrides, bills: [], accounts: [chk], transactions: [], loanPaymentOverrides: {} }, [chk], [], [], d('2026-12-09'), d('2027-01-31'), eur);
  const before = run([rent]);
  // Move the Dec 15 rent past the horizon end (Jan 31).
  const to = '2027-02-05';
  const single = projectionImpact(before, run([rent], [{ recurringTransactionId: 'rent', originalDate: '2026-12-15', date: to }]));
  const { ended, started } = moveFuture(rent, '2026-12-15', to);
  const future = projectionImpact(before, run([ended, { ...started, id: 'rent-preview' } as RecurringTransaction]));
  const series = projectionImpact(before, run([moveSeries(rent, '2026-12-15', to)]));
  assert.equal(single.endAfter - single.endBefore, 300);
  assert.equal(future.endAfter - future.endBefore, 600);
  assert.equal(series.endAfter - series.endBefore, 600);
  assert.equal(rent.nextDueDate, '2026-12-15');
});

test('P2-04 register shows one older recurring exposure per series and keeps dated bills separate from forecast cash', async () => {
  const { buildCommitmentsRegister } = await import('../../utils/scheduleModel');
  const today = d('2026-12-09');
  const earlyRent = { ...rent, startDate: '2026-08-15', nextDueDate: '2026-08-15' };
  const input = {
    recurring: [earlyRent], overrides: [{ recurringTransactionId: rent.id, originalDate: '2026-08-15', isSkipped: true }],
    bills: [{ id: 'tax', description: 'Property tax', amount: -200, type: 'payment' as const, currency: 'EUR', dueDate: '2026-10-01', status: 'unpaid' as const, accountId: chk.id }],
    accounts: [chk], transactions: [], today, to: d('2027-01-31'),
  };
  const register = buildCommitmentsRegister(input);
  assert.deepEqual(register.find(group => group.id === 'older')?.items.map(item => [item.occurrence.originalDate, item.exposureOnly]), [
    ['2026-09-15', true], ['2026-10-01', true],
  ]);
  assert.equal(register.find(group => group.id === 'upcoming')?.items.length, 2);
  const projection = forecastFromData(input, [chk], [], [], today, input.to, eur);
  assert.equal(projection.events.some(event => event.dueDate < '2026-12-02'), false);
});

test('P2-04 Archive search finds terminal bills by text, status, due date and account', async () => {
  const { searchArchivedBills } = await import('../../utils/scheduleModel');
  const bills = [
    { id: 'tax', description: 'Warrant tax', type: 'payment' as const, amount: -200, accountId: chk.id, status: 'withheld' as const, currency: 'EUR', dueDate: '2026-09-10' },
    { id: 'membership', description: 'Membership', type: 'payment' as const, amount: -100, status: 'expired' as const, currency: 'USD', dueDate: '2026-08-03' },
  ];
  const accountName = (id?: string) => id === chk.id ? chk.name : undefined;
  assert.deepEqual(searchArchivedBills(bills, 'CHECKING withheld', accountName).map(bill => bill.id), ['tax']);
  assert.deepEqual(searchArchivedBills(bills, '2026-08 expired', accountName).map(bill => bill.id), ['membership']);
  assert.deepEqual(searchArchivedBills(bills, '  ', accountName), bills);
  assert.deepEqual(searchArchivedBills(bills, 'no match', accountName), []);
});

test('P2-04 undated commitments show native exposure without assigning a forecast date', async () => {
  const { undatedBillCommitments } = await import('../../utils/scheduleModel');
  const bill = { id: 'tax', description: 'Undated tax', amount: -200, accountId: chk.id, currency: 'EUR', type: 'payment' as const, dueDate: '', status: 'partial' as const, paidAmount: 50 };
  const rows = undatedBillCommitments([
    bill,
    { ...bill, id: 'dated', dueDate: '2026-12-10' },
    { ...bill, id: 'archived', status: 'expired' },
    { ...bill, id: 'fully-covered', paidAmount: 200 },
    { ...bill, id: 'income', amount: 200, type: 'deposit' },
  ], []);
  assert.deepEqual(rows.map(row => [row.bill.id, row.amount, row.bill.dueDate]), [['tax', 150, '']]);
  assert.deepEqual(undatedBillCommitments([bill], [{ recurringTransactionId: bill.id, originalDate: '', date: '2026-12-10' }]), []);
});
