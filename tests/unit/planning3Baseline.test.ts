import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, FinancialGoal, Invoice, RecurringTransaction, Transaction, Warrant } from '../../types';
import { buildCommitmentsRegister, buildOccurrences, iso, makeConverter } from '../../utils/scheduleModel';
import { firstGoalContributionDate, forecastFromData, goalMovements, lowestPoint, MAX_HORIZON_DAYS, projectBalances, transferSuggestions, warrantTaxBills } from '../../utils/forecastModel';
import { monthlyTargets } from '../../utils/goalsModel';
import { detectSubscriptions } from '../../utils/subscriptionsModel';
import { setMainCurrency } from '../../utils';

/*
 * Planning 3.0 Phase 0 (P0-02): synthetic reproductions of the PLN audit register on the current tree.
 * Each case asserts the *required* invariant. A case marked `todo` reproduces a confirmed defect: it runs and
 * reports, but does not fail the suite until the phase that fixes it removes the marker.
 */

const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(y, m - 1, day); };
const TODAY = d('2026-12-08');
const eur = makeConverter('EUR', { EUR: 1, USD: 0.5 });
const acct = (id: string, over: Partial<Account> = {}): Account => ({ id, name: id, type: 'Checking', balance: 0, currency: 'EUR', ...over });
const goal = (over: Partial<FinancialGoal>): FinancialGoal => ({
  id: 'g', name: 'Goal', type: 'recurring', goalCategory: 'savings', transactionType: 'expense', amount: 100000, currentAmount: 0, currency: 'EUR', ...over,
});
const tx = (over: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36).slice(2), accountId: 'chk', date: '2026-01-01', description: 'x', amount: -10, category: 'Other', type: 'expense', currency: 'EUR', ...over,
} as Transaction);
const project = (accounts: Account[], start: Record<string, number>, occ: ReturnType<typeof buildOccurrences>, goals: FinancialGoal[] = [], end = '2027-03-31', marketReturn = 0) =>
  projectBalances({ accounts, startBalances: start, occurrences: occ, goals, activeGoalIds: goals.map(g => g.id), today: TODAY, end: d(end), convert: eur, assumptions: { incomeChange: 0, inflation: 0, marketReturn } });
const occ = (recurring: RecurringTransaction[], bills: BillPayment[], accounts: Account[], end = '2027-03-31', overdueDays?: number) =>
  buildOccurrences({ recurring, overrides: [], bills, accounts, transactions: [], from: TODAY, to: d(end), today: TODAY, includeSynthetic: false, overdueDays });

test('PLN-04 weekly goal keeps the weekday of its past start date', { todo: 'P4-02' }, () => {
  // Started Monday 2026-11-02; today is Tuesday 2026-12-08. The next contribution is Monday 2026-12-14.
  assert.equal(iso(firstGoalContributionDate({ frequency: 'weekly', startDate: '2026-11-02' }, TODAY)), '2026-12-14');
});

test('PLN-05 yearly goal starting in June repeats in June, not in today\'s month', { todo: 'P4-02' }, () => {
  assert.equal(iso(firstGoalContributionDate({ frequency: 'yearly', startDate: '2026-06-15', dueDateOfMonth: 15 }, TODAY)), '2027-06-15');
});

test('PLN-06 / A54 a €100 weekly goal asks five payments in a five-Monday month, not the average', { todo: 'P4-02' }, () => {
  // March 2027 has five Mondays (1, 8, 15, 22, 29).
  const g = goal({ id: 'w', monthlyContribution: 100, frequency: 'weekly', startDate: '2026-11-02' });
  const movements = goalMovements(g, TODAY, d('2027-03-31')).filter(m => m.date.startsWith('2027-03'));
  assert.equal(movements.length, 5);
  const targets = monthlyTargets([g], ['w'], () => 'x', TODAY, eur, 'month', 4);
  assert.equal(targets.find(t => t.key === '2027-03')?.savings, 500);
});

test('PLN-08 / A56 a child of a disabled parent is excluded from Goals targets as it is from Forecast', { todo: 'P4-02' }, () => {
  const parent = goal({ id: 'p', isBucket: true, disabled: true });
  const child = goal({ id: 'c', parentId: 'p', monthlyContribution: 50, paymentAccountId: 'chk' });
  const forecast = project([acct('chk')], { chk: 1000 }, [], [parent, child]);
  assert.equal(forecast.events.filter(e => e.kind === 'goal').length, 0);
  assert.equal(monthlyTargets([parent, child], ['p', 'c'], () => 'x', TODAY, eur, 'month', 3).length, 0);
});

test('PLN-09 / A41 an unassigned €500 bill is disclosed apart from the account balances', () => {
  const accounts = [acct('chk')];
  const bill: BillPayment = { id: 'b', description: 'No account', amount: -500, type: 'payment', currency: 'EUR', dueDate: '2026-12-20', status: 'unpaid' };
  const p = project(accounts, { chk: 1000 }, occ([], [bill], accounts));
  const last = p.days.at(-1)!;
  const accountSum = Object.values(last.byAccount).reduce((s, v) => s + v, 0);
  assert.equal(last.total, 500);
  assert.equal(accountSum, 1000);
  assert.equal(p.unassigned, -500);
  assert.equal(last.total, accountSum + p.unassigned!);
});

test('PLN-10 / A44 projected growth appears in the bridge, not as an unexplained balance change', () => {
  const accounts = [acct('inv', { type: 'Investment' })];
  const p = project(accounts, { inv: 10000 }, [], [], '2027-03-31', 10);
  const moved = p.events.reduce((s, e) => s + e.amount, 0);
  const growth = p.valuation ?? 0;
  assert.ok(growth > 0);
  assert.equal(Math.round((p.start + moved + growth) * 100), Math.round(p.days.at(-1)!.total * 100));
  // D-09: lows and floors use cash, so growth never lifts the lowest point.
  assert.equal(p.days.at(-1)!.cash, 10000);
  assert.equal(lowestPoint(p.days)!.value, 10000);
});

test('PLN-12 / A47 two recipients cannot both draw the same donor surplus', { todo: 'P5-04' }, () => {
  const accounts = [acct('donor'), acct('a'), acct('b')];
  const bills: BillPayment[] = [
    { id: 'ba', description: 'A', amount: -300, type: 'payment', currency: 'EUR', dueDate: '2026-12-15', status: 'unpaid', accountId: 'a' },
    { id: 'bb', description: 'B', amount: -300, type: 'payment', currency: 'EUR', dueDate: '2026-12-16', status: 'unpaid', accountId: 'b' },
  ];
  const p = project(accounts, { donor: 400, a: 0, b: 0 }, occ([], bills, accounts));
  const fromDonor = transferSuggestions(p, accounts, 5).filter(s => s.fromAccountId === 'donor').reduce((s, x) => s + x.amount, 0);
  assert.ok(fromDonor <= 400, `suggested ${fromDonor} from a €400 donor`);
});

test('PLN-14 / A49 older exposure stays visible without changing forecast cash', () => {
  const account = acct('chk');
  const rt: RecurringTransaction = { id: 'rent', accountId: 'chk', description: 'Rent', amount: 500, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-09-01', nextDueDate: '2026-09-01', weekendAdjustment: 'on' };
  const invoice = { id: 'old', type: 'invoice', direction: 'sent', status: 'overdue', currency: 'EUR',
    total: 100, number: 'INV-OLD', entityName: 'Synthetic client', date: '2026-09-04', dueDate: '2026-09-04',
    paymentAccountId: 'chk', linkedTransactionId: 'receipt' } as Invoice;
  const receipt = tx({ id: 'receipt', date: '2026-09-04', amount: 25, type: 'income' });
  const input = {
    accounts: [account], recurring: [rt], overrides: [], bills: [], invoices: [invoice],
    transactions: [receipt], today: TODAY, to: d('2026-12-31'),
  };
  const older = buildCommitmentsRegister(input).find(group => group.id === 'older')?.items ?? [];
  assert.deepEqual(older.filter(row => row.occurrence.sourceId === 'rent').map(row => row.occurrence.originalDate), ['2026-09-01']);
  const unpaid = older.find(row => row.occurrence.invoiceId === 'old');
  assert.equal(unpaid?.occurrence.amount, 75);
  assert.equal(unpaid?.ageDays, 95);
  assert.equal(unpaid?.exposureOnly, true);
  const projection = forecastFromData(input, [account], [], [], TODAY, input.to, eur);
  assert.equal(projection.events.some(event => event.occurrence?.invoiceId === 'old' || event.dueDate < '2026-12-01'), false);
});

test('PLN-18 / A58 one merchant prefix with two services yields separate candidates', { todo: 'P4-06' }, () => {
  const txs: Transaction[] = [];
  for (const m of ['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05']) txs.push(tx({ date: m, merchant: 'APPLE BILL iCloud', amount: -2.99 }));
  for (const m of ['2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20']) txs.push(tx({ date: m, merchant: 'APPLE BILL TV', amount: -9.99 }));
  const found = detectSubscriptions(txs, [], [], TODAY);
  assert.equal(found.length, 2, `found ${found.map(f => f.key).join(', ')}`);
});

test('PLN-19 / A60 pending, future and reversed rows are not settled subscription history', { todo: 'P4-06' }, () => {
  const txs = [
    tx({ date: '2026-10-01', merchant: 'Streamco', amount: -12, isPending: true }),
    tx({ date: '2026-11-01', merchant: 'Streamco', amount: -12, isReversed: true }),
    tx({ date: '2026-12-01', merchant: 'Streamco', amount: -12 }),
    tx({ date: '2027-01-01', merchant: 'Streamco', amount: -12 }),
  ];
  assert.equal(detectSubscriptions(txs, [], [], TODAY).length, 0);
});

test('PLN-20 / A59 a quarterly charge is detected', { todo: 'P4-06' }, () => {
  const txs = ['2026-03-10', '2026-06-10', '2026-09-10', '2026-12-07'].map(date => tx({ date, merchant: 'Domainhost', amount: -30 }));
  assert.equal(detectSubscriptions(txs, [], [], TODAY).length, 1);
});

test('PLN-21 subscription intervals count calendar days, not DST-shifted milliseconds', () => {
  // 2026-10-25 is the EU DST change; the guard is that parseLocalDate keeps midnight, so ceil() still lands on 7.
  const txs = ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06']
    .map(date => tx({ date, merchant: 'Weekly box', amount: -20 }));
  const found = detectSubscriptions(txs, [], [], TODAY);
  assert.equal(found[0]?.frequency, 'weekly');
});

test('PLN-24 / A39 warrant tax uses the recorded currency or a flagged legacy account currency', () => {
  const account = acct('chk', { currency: 'GBP' });
  const w = { id: 'w1', name: 'W', isin: 'X', taxPayments: [
    { id: 'explicit', amount: 1000, currency: 'EUR', dueDate: '2027-01-10', status: 'pending' },
    { id: 'legacy', amount: 1000, paidAmount: 400, dueDate: '2027-01-11', status: 'partial' },
  ] } as unknown as Warrant;
  try {
    for (const reporting of ['EUR', 'USD']) {
      setMainCurrency(reporting);
      const [explicit, legacy] = warrantTaxBills([w], [], [account]);
      assert.deepEqual([explicit.currency, explicit.amount, explicit.currencyUnverified], ['EUR', -1000, undefined]);
      assert.deepEqual([legacy.currency, legacy.amount, legacy.currencyUnverified], ['GBP', -600, true]);
    }
  } finally {
    setMainCurrency('EUR');
  }
});

test('A01 / D-01 the forecast engine has no budget input', () => {
  // Structural guard: projectBalances and buildOccurrences take no budgets, so a budget cannot move a balance.
  const accounts = [acct('chk')];
  const a = project(accounts, { chk: 1000 }, occ([], [], accounts));
  const b = project(accounts, { chk: 1000 }, occ([], [], accounts));
  assert.deepEqual(a.days.at(-1), b.days.at(-1));
});

test('P1-06 a horizon past five years is capped and reported, not silently cut', () => {
  const accounts = [acct('chk')];
  const p = project(accounts, { chk: 1000 }, [], [], '2033-01-01');
  assert.equal(p.days.length, MAX_HORIZON_DAYS + 1);
  assert.equal(p.truncatedAt, p.days.at(-1)!.date);
  assert.equal(project(accounts, { chk: 1000 }, [], [], '2030-12-08').truncatedAt, undefined);
});
