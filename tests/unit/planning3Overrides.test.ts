import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, LoanPaymentOverrides, RecurringTransaction, RecurringTransactionOverride, Transaction, Warrant } from '../../types';
import { buildOccurrences, makeConverter } from '../../utils/scheduleModel';
import { forecastFromData, mergeWarrantTaxBills } from '../../utils/forecastModel';
import { applyOccurrenceAction, orphanOverrides, type OccurrenceAction } from '../../utils/occurrenceOverrides';

/* Planning 3.0 Phase 1 (P1-03, P1-05): persistent occurrence overrides. Acceptance IDs from the roadmap §6. */

const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(y, m - 1, day); };
const NOW = new Date('2026-12-08T10:00:00Z');
const eur = makeConverter('EUR', { EUR: 1 });
const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true };
const joint: Account = { id: 'joint', name: 'Joint', type: 'Checking', balance: 0, currency: 'EUR' };
const weekly: RecurringTransaction = {
  id: 'groceries', accountId: 'chk', description: 'Groceries estimate', amount: 200, type: 'expense', currency: 'EUR',
  frequency: 'weekly', startDate: '2026-11-02', nextDueDate: '2026-12-14', weekendAdjustment: 'on',
};

/** Applies an action the way the app does: the result replaces the stored override (or deletes it). */
const act = (store: RecurringTransactionOverride[], o: { sourceId: string; originalDate: string; amount: number; date: string; accountId?: string }, action: OccurrenceAction, expectedRevision?: number) => {
  const current = store.find(x => x.recurringTransactionId === o.sourceId && x.originalDate === o.originalDate);
  const r = applyOccurrenceAction(current, { sourceId: o.sourceId, originalDate: o.originalDate, source: { amount: o.amount, date: o.date, accountId: o.accountId } }, action, NOW, expectedRevision);
  if (!r.ok) return { store, r };
  const rest = store.filter(x => x !== current);
  return { store: r.override ? [...rest, r.override] : rest, r };
};
const occ = (overrides: RecurringTransactionOverride[], recurring = [weekly], bills: BillPayment[] = []) =>
  buildOccurrences({ recurring, overrides, bills, accounts: [chk, joint], transactions: [], from: d('2026-12-08'), to: d('2027-01-31'), today: d('2026-12-08'), includeSynthetic: false });
// A round trip through JSON is what the server blob does: survives reload (A17).
const reload = (x: RecurringTransactionOverride[]) => JSON.parse(JSON.stringify(x)) as RecurringTransactionOverride[];

test('A17 overriding amount, date and account of one week changes only that week and survives reload', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-21')!;
  let { store } = act([], { ...target, amount: target.amount }, { type: 'edit', amount: 123.45, date: '2026-12-23', accountId: 'joint' });
  store = reload(store);
  const list = occ(store);
  const changed = list.find(o => o.originalDate === '2026-12-21')!;
  assert.deepEqual([changed.amount, changed.date, changed.accountId], [123.45, '2026-12-23', 'joint']);
  assert.deepEqual(changed.sourceValues, { amount: 200, date: '2026-12-21', accountId: 'chk' });
  for (const o of list.filter(x => x.originalDate !== '2026-12-21')) assert.deepEqual([o.amount, o.accountId, o.isOverride], [200, 'chk', false]);
});

test('A23 a source change under an amount lock keeps the override, flags the conflict and refreshes other fields', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-28')!;
  const { store } = act([], target, { type: 'edit', amount: 150 });
  const repriced = { ...weekly, amount: 220, description: 'Groceries (new name)' };
  const o = occ(store, [repriced]).find(x => x.originalDate === '2026-12-28')!;
  assert.equal(o.amount, 150);
  assert.deepEqual(o.conflicts, ['amount']);
  assert.equal(o.description, 'Groceries (new name)');
  assert.equal(o.sourceValues?.amount, 220);
});

test('A24 deleting the source leaves the override as a visible orphan, never re-attached', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-14')!;
  const { store } = act([], target, { type: 'edit', amount: 99 });
  const liveKeys = new Set(occ(store, []).map(o => o.key));
  assert.deepEqual(orphanOverrides(store, liveKeys, new Set()).map(x => x.reason), ['source-deleted']);
  assert.equal(occ(store, [{ ...weekly, id: 'other' }]).some(o => o.amount === 99), false);
});

test('A74 an undo with a stale revision is a conflict and writes nothing', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-14')!;
  let { store } = act([], target, { type: 'edit', amount: 180 });
  ({ store } = act(store, target, { type: 'edit', amount: 170 }));
  const undo = act(store, target, { type: 'edit', amount: 200 }, 1);
  assert.equal(undo.r.ok, false);
  assert.equal(undo.store, store);
  assert.equal(store[0].amount, 170);
  assert.equal(store[0].revision, 2);
});

test('A20 reset returns to the current source value and removes an empty override', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-14')!;
  let { store } = act([], target, { type: 'edit', amount: 180, date: '2026-12-15' });
  ({ store } = act(store, target, { type: 'reset', fields: ['amount'] }));
  assert.equal(store[0].amount, undefined);
  assert.equal(store[0].date, '2026-12-15');
  ({ store } = act(store, target, { type: 'reset' }));
  assert.equal(store.length, 0);
  assert.equal(occ(store).find(o => o.originalDate === '2026-12-14')!.amount, 200);
});

test('A27 marking paid without a transaction closes the item with no cash movement and no ledger row', () => {
  const target = occ([]).find(o => o.originalDate === '2026-12-14')!;
  const { store } = act([], target, { type: 'resolve', reason: 'Paid in cash' });
  const o = occ(store).find(x => x.originalDate === '2026-12-14')!;
  assert.equal(o.status, 'paid');
  assert.equal(o.manualResolution, true);
  assert.equal(o.matchedTransactionId, undefined);
  const p = forecastFromData({ recurring: [weekly], overrides: store, bills: [], accounts: [chk], transactions: [] }, [chk], [], [], d('2026-12-08'), d('2026-12-20'), eur);
  assert.equal(p.events.length, 0);
  assert.equal(p.days.at(-1)!.total, p.start);
});

const mortgageFixture = () => {
  const mortgage: Account = {
    id: 'mtg', name: 'Mortgage', type: 'Loan', balance: -100000, currency: 'EUR',
    principalAmount: 100000, interestRate: 5.4, duration: 120, loanStartDate: '2026-10-01', monthlyPayment: 1200, paymentDayOfMonth: 1, linkedAccountId: 'chk',
  };
  const loanOverrides: LoanPaymentOverrides = { mtg: { 1: { totalPayment: 1200, principal: 750, interest: 450 } } };
  const run = (overrides: RecurringTransactionOverride[]) => forecastFromData(
    { recurring: [], overrides, bills: [], accounts: [chk, mortgage], transactions: [], loanPaymentOverrides: loanOverrides },
    [chk, mortgage], [], [], d('2026-10-15'), d('2026-11-15'), eur,
  );
  return { run, loanOverrides };
};

test('A19 suppressing a derived mortgage installment removes it from the projection; the contract is untouched', () => {
  const { run, loanOverrides } = mortgageFixture();
  const before = run([]);
  const inst = before.events.find(e => e.kind === 'loan')!.occurrence!;
  const { store } = act([], { ...inst, amount: inst.amount }, { type: 'suppress', reason: 'Payment holiday agreed' });
  const after = run(reload(store));
  assert.equal(after.events.filter(e => e.kind === 'loan').length, 0);
  assert.equal(after.days.at(-1)!.byAccount.chk, 10000);
  assert.deepEqual(loanOverrides.mtg[1], { totalPayment: 1200, principal: 750, interest: 450 });
  // Regeneration (another run, same inputs) cannot resurrect it.
  assert.equal(run(reload(store)).events.filter(e => e.kind === 'loan').length, 0);
  // A20 restore brings the authoritative values back.
  const restored = run(act(store, inst, { type: 'reset', fields: ['suppress'] }).store);
  assert.equal(restored.days.find(x => x.date === '2026-11-02')!.byAccount.mtg, -99250);
});

test('A35 / override: a lower forecast amount on a mortgage installment pays the €450 interest first and retires €50 principal', () => {
  const { run } = mortgageFixture();
  const inst = run([]).events.find(e => e.kind === 'loan')!.occurrence!;
  const p = run(act([], inst, { type: 'edit', amount: 500 }).store);
  const day = p.days.find(x => x.date === '2026-11-02')!;
  assert.equal(day.byAccount.chk, 9500);
  assert.equal(day.byAccount.mtg, -99950);
  assert.equal(day.total, -90450); // -90,000 start: net worth falls by the €450 interest only
});

test('A21 deferring a warrant tax instalment keeps its due date and changes only the expected date', () => {
  const w = { id: 'w1', name: 'Options', isin: 'X', taxAccountId: 'chk', taxPayments: [{ id: 't1', label: 'Tax', percentage: 100, amount: 1000, dueDate: '2026-12-20', status: 'pending' }] } as unknown as Warrant;
  const bills = mergeWarrantTaxBills([], [w], [chk], [chk]);
  const target = occ([], [], bills)[0];
  const { store } = act([], target, { type: 'edit', date: '2027-01-15', reason: 'Payment arrangement' });
  const o = occ(store, [], bills)[0];
  assert.deepEqual([o.originalDate, o.date, o.sourceValues?.date, o.amount], ['2026-12-20', '2027-01-15', '2026-12-20', 1000]);
  assert.equal(w.taxPayments![0].dueDate, '2026-12-20');
});

test('A22 / A33 editing a derived amount is forecast-only, and a later real payment still reconciles', () => {
  const bill: BillPayment = { id: 'b1', description: 'Insurance', amount: -100, type: 'payment', currency: 'EUR', dueDate: '2026-12-10', status: 'unpaid', accountId: 'chk' };
  const target = occ([], [], [bill])[0];
  const { store } = act([], target, { type: 'edit', amount: 120 });
  assert.equal(occ(store, [], [bill])[0].amount, 120);
  assert.equal(bill.amount, -100);
  const paid: Transaction = { id: 'p1', accountId: 'chk', date: '2026-12-08', description: 'Insurance', merchant: 'Insurance', amount: -120, category: 'Insurance', type: 'expense', currency: 'EUR' } as Transaction;
  const list = buildOccurrences({ recurring: [], overrides: store, bills: [{ ...bill, linkedTransactionId: 'p1' }], accounts: [chk], transactions: [paid], from: d('2026-12-08'), to: d('2027-01-31'), today: d('2026-12-08'), includeSynthetic: false });
  assert.equal(list[0].status, 'paid');
});

test('invalid edits are refused, not saved', () => {
  const target = occ([])[0];
  assert.equal(applyOccurrenceAction(undefined, { sourceId: target.sourceId, originalDate: target.originalDate, source: { amount: 200, date: target.date } }, { type: 'edit', amount: -5 }, NOW).ok, false);
  assert.equal(applyOccurrenceAction(undefined, { sourceId: target.sourceId, originalDate: target.originalDate, source: { amount: 200, date: target.date } }, { type: 'edit', date: '15/01/2027' }, NOW).ok, false);
});

test('P1-01 forecast events carry source, certainty, lifecycle and override state', () => {
  const { run } = mortgageFixture();
  const loan = run([]).events.find(e => e.kind === 'loan')!;
  assert.deepEqual([loan.certainty, loan.lifecycle, loan.sourceDomain, loan.overridden], ['contractual', 'open', 'loan', false]);
  assert.ok(loan.sourceId?.startsWith('loan-pmt-'));
  const edited = run(act([], loan.occurrence!, { type: 'edit', amount: 1300 }).store).events.find(e => e.kind === 'loan')!;
  assert.equal(edited.overridden, true);
  const weeklyEvent = forecastFromData({ recurring: [weekly], overrides: [], bills: [], accounts: [chk], transactions: [] }, [chk], [], [], d('2026-12-08'), d('2026-12-20'), eur).events[0];
  assert.deepEqual([weeklyEvent.certainty, weeklyEvent.sourceDomain, weeklyEvent.sourceId], ['scheduled', 'recurring', 'groceries']);
});
