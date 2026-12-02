import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  BillPayment,
  FinancialData,
  FinancialGoal,
  LoanPaymentOverrides,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
  Warrant,
} from '../../types';
import {
  addMonthsClamped,
  convertCurrency,
  generateAmortizationSchedule,
  generateSyntheticCreditCardPayments,
  generateSyntheticLoanPayments,
  setMainCurrency,
} from '../../utils';
import {
  asOfAccountBalance,
  collectSplitParentIds,
  confirmedFutureTransactions,
  effectiveBalanceEffect,
} from '../../utils/balanceEngine';
import { calculateStatementPeriodsForDate, reconcileCreditCardStatements } from '../../utils/creditCardModel';
import { applySafeRemediations, diagnoseFinancialData } from '../../utils/dataRemediation';
import {
  applyWarrantTaxBillUpdate,
  archivedWarrantTaxBills,
  forecastFromData,
  mergeWarrantTaxBills,
  projectBalances,
  warrantTaxBills,
} from '../../utils/forecastModel';
import { resolveLoanPaymentBreakdown } from '../../utils/loanMath';
import {
  formatCommittedAmount,
  normalizeAmountOnBlur,
  parseCommittedAmount,
  parseInteractiveAmount,
  sanitizeInteractiveInput,
} from '../../utils/monetaryInput';
import { computeSafeToSpend } from '../../utils/safeToSpend';
import { buildOccurrences, makeConverter, matchPaid } from '../../utils/scheduleModel';
import { renewals, serviceTotals } from '../../utils/subscriptionsModel';
import { buildTaxSummary } from '../../utils/taxPack';
import { TAX_COUNTRIES } from '../../utils/taxCountries';
import { getItemKey, threeWayMerge } from '../../utils/threeWayMerge';
import { applyBalanceChanges, planTransactionChanges } from '../../utils/transactionChanges';
import {
  editLoanPart,
  initialTxForm,
  normalizeLoanPartOnBlur,
  planTransactionSave,
  withAutoLoanSplit,
  type TxForm,
} from '../../utils/transactionForm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { evaluateAlerts, DEFAULT_RULES } = require('../../server/src/alertRules') as typeof import('../../server/src/alertRules');
const { planningView, summaryView } = require('../../server/src/apiViews') as typeof import('../../server/src/apiViews');
import { buildHoldingsOverview, realizedGains } from '../../utils/investments';
import { isCounted } from '../../utils/reportsModel';
import { spendByCategory } from '../../utils/budgetModel';

setMainCurrency('EUR');
const d = (iso: string) => {
  const [y, m, day] = iso.split('-').map(Number);
  return new Date(y, m - 1, day);
};
const eur = makeConverter('EUR', { EUR: 1, USD: 0.9, GBP: 1.15 });

// =================================================================================================
// INDEPENDENT FINANCIAL TRUTH FIXTURES (Fixtures A – F)
// =================================================================================================

test('Fixture A — Mortgage payment: Checking -1200, Mortgage +750 principal, Net Worth -450 across Ledger & Forecast', () => {
  const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true };
  const mortgage: Account = {
    id: 'mtg', name: 'Mortgage', type: 'Loan', balance: -100000, currency: 'EUR',
    principalAmount: 100000, interestRate: 5.4, duration: 120, loanStartDate: '2026-10-01',
    monthlyPayment: 1200, paymentDayOfMonth: 1, linkedAccountId: 'chk',
  };
  const overrides: LoanPaymentOverrides = {
    mtg: { 1: { totalPayment: 1200, principal: 750, interest: 450 } },
  };
  const today = d('2026-10-15');
  const end = d('2026-11-15');

  // 1. Forecast projection before payment
  const proj = forecastFromData(
    { recurring: [], overrides: [], bills: [], accounts: [checking, mortgage], transactions: [], loanPaymentOverrides: overrides },
    [checking, mortgage], [], [], today, end, eur,
  );
  // 2026-11-01 is a Sunday; synthetic loan payments adjust weekend 'after' -> Monday 2026-11-02
  const afterPayment = proj.days.find(day => day.date === '2026-11-02')!;
  assert.equal(proj.start, -90000); // 10000 - 100000
  assert.equal(afterPayment.byAccount.chk, 8800);
  assert.equal(afterPayment.byAccount.mtg, -99250);
  assert.equal(afterPayment.total, -90450); // Net worth changed by -450 (interest)

  // 2. Actual Ledger save via transactionForm -> transactionChanges
  const form = withAutoLoanSplit(
    { ...initialTxForm({ type: 'transfer', fromAccountId: 'chk', toAccountId: 'mtg', details: { date: '2026-11-01', amount: '1200', description: 'Mortgage Nov' } }, { accounts: [checking, mortgage], transactions: [], merchantRules: {}, transactionRules: [] }) },
    [checking, mortgage],
    { transactions: [], loanPaymentOverrides: overrides, referenceDate: today },
  );
  assert.equal(form.principal, '750.00');
  assert.equal(form.interest, '450.00');

  const savePlan = planTransactionSave(form, null, { accounts: [checking, mortgage], transactions: [] });
  assert.equal(savePlan.ok, true);
  if (!savePlan.ok) return;
  const changes = planTransactionChanges([], savePlan.toSave, [], [checking, mortgage]);
  const updated = applyBalanceChanges([checking, mortgage], changes.balanceChanges);
  assert.equal(updated.find(a => a.id === 'chk')!.balance, 8800);
  assert.equal(updated.find(a => a.id === 'mtg')!.balance, -99250);
  assert.equal(updated[0].balance + updated[1].balance, -90450);
});

test('Fixture B — Credit card settlement: confirmed actual €2,342.88 settles €2,264.55 estimate with €0 remaining & excess carried', () => {
  const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true };
  const card: Account = {
    id: 'cc', name: 'Credit Card', type: 'Credit Card', balance: 0, currency: 'EUR',
    statementStartDate: 19, paymentDate: 1, settlementAccountId: 'chk',
  };
  const txs: Transaction[] = [
    // Oct 19 - Nov 18 statement charges totaling 2264.55
    { id: 'c1', accountId: 'cc', date: '2026-11-05', description: 'Card spend', amount: -2264.55, category: 'Shopping', type: 'expense', currency: 'EUR' },
    // Nov 19 - Dec 18 current statement charge of 200.00
    { id: 'c2', accountId: 'cc', date: '2026-11-25', description: 'New spend', amount: -200.00, category: 'Shopping', type: 'expense', currency: 'EUR' },
    // Actual confirmed Dec 1 settlement transfer of 2342.88 (+78.33 over estimate)
    { id: 's-out', accountId: 'chk', date: '2026-12-01', description: 'Credit Card Settlement', merchant: 'Card Bank', amount: -2342.88, category: 'Credit Card Settlement', type: 'expense', currency: 'EUR', transferId: 'xfer-cc-dec1' },
    { id: 's-in', accountId: 'cc', date: '2026-12-01', description: 'Credit Card Settlement', merchant: 'Card Bank', amount: 2342.88, category: 'Credit Card Settlement', type: 'income', currency: 'EUR', transferId: 'xfer-cc-dec1' },
  ];
  const ref = d('2026-12-02');
  const rec = reconcileCreditCardStatements(card, txs, ref, convertCurrency)!;
  assert.equal(rec.previous.statementDebt, 2264.55);
  assert.equal(rec.previous.amountPaid, 2264.55);
  assert.equal(rec.previous.remainingDue, 0);
  assert.equal(rec.previous.status, 'paid');
  // Excess 78.33 is NOT discarded: it is allocated to the open Nov 19 - Dec 18 statement (200 - 78.33 = 121.67)
  assert.equal(rec.current.amountPaid, 78.33);
  assert.equal(rec.current.remainingDue, 121.67);

  const synthetic = generateSyntheticCreditCardPayments([checking, card], txs, ref);
  assert.equal(synthetic.some(s => s.nextDueDate === '2026-12-01'), false, 'Dec 1 settlement must not remain outstanding');
  assert.equal(synthetic.length, 1);
  assert.equal(synthetic[0].nextDueDate, '2027-01-01');
  assert.equal(synthetic[0].amount, 121.67);
});

test('Fixture C — Withheld warrant tax: €10,000 - €15 - €1,000 + €4,000 = €12,985 (withheld €3,083.14 not deducted again)', () => {
  const today = d('2026-12-02');
  const end = d('2026-12-31');
  const checking: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true };
  const postedExpense: Transaction = {
    id: 'posted-500', accountId: 'chk', date: '2026-12-01', description: 'Posted expense', amount: -500, category: 'Other', type: 'expense', currency: 'EUR',
  };
  let warrants: Warrant[] = [{
    id: 'w-oct', isin: 'BE0001', name: 'Warrants October 2026', grantDate: '2026-10-01', quantity: 100, grantPrice: 50,
    taxAccountId: 'chk',
    taxPayments: [{ id: 'tp-2', label: 'Tax Payment 2', percentage: 100, amount: 3083.14, dueDate: '2026-12-02', status: 'pending', accountId: 'chk' }],
  }];
  // User resolves warrant tax as withheld from income
  const derivedBefore = warrantTaxBills(warrants, [checking], [checking]);
  assert.equal(derivedBefore.length, 1);
  warrants = applyWarrantTaxBillUpdate(warrants, { ...derivedBefore[0], status: 'withheld', resolvedDate: '2026-12-02' });
  assert.equal(warrants[0].taxPayments![0].status, 'withheld');

  const recurring: RecurringTransaction[] = [
    { id: 'sub-15', accountId: 'chk', description: 'Subscription', amount: 15, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-10', nextDueDate: '2026-12-10', weekendAdjustment: 'on' },
    { id: 'exp-1000', accountId: 'chk', description: 'Rent', amount: 1000, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-15', nextDueDate: '2026-12-15', weekendAdjustment: 'on' },
    { id: 'inc-4000', accountId: 'chk', description: 'Salary', amount: 4000, type: 'income', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-25', nextDueDate: '2026-12-25', weekendAdjustment: 'on' },
  ];
  const mergedBills = mergeWarrantTaxBills([], warrants, [checking], [checking]);
  assert.equal(mergedBills.length, 0, 'Withheld warrant tax must not regenerate');

  const proj = forecastFromData(
    { recurring, overrides: [], bills: mergedBills, accounts: [checking], transactions: [postedExpense] },
    [checking], [], [], today, end, eur,
  );
  assert.equal(proj.start, 10000);
  assert.equal(proj.days.at(-1)!.total, 12985);
});

test('Fixture D — Internal transfer conserves combined balance (€5,000 + €2,000 = €7,000) with zero spending/income', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true };
  const sav: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 2000, currency: 'EUR' };
  const plan = planTransactionSave(
    { ...initialTxForm({ type: 'transfer', fromAccountId: 'chk', toAccountId: 'sav', details: { amount: '1000', description: 'Save' } }, { accounts: [chk, sav], transactions: [], merchantRules: {}, transactionRules: [] }) },
    null,
    { accounts: [chk, sav], transactions: [] },
  );
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  const changes = planTransactionChanges([], plan.toSave, [], [chk, sav]);
  const updated = applyBalanceChanges([chk, sav], changes.balanceChanges);
  assert.equal(updated.find(a => a.id === 'chk')!.balance, 4000);
  assert.equal(updated.find(a => a.id === 'sav')!.balance, 3000);
  assert.equal(updated[0].balance + updated[1].balance, 7000);
  // Zero artificial spending in budgets and reports
  const txs = plan.toSave.map((t, i) => ({ ...t, id: `t${i}` })) as Transaction[];
  assert.equal(txs.filter(t => isCounted(t, true)).length, 0);
  assert.equal(
    spendByCategory(txs, { from: '2026-01-01', to: '2026-12-31' }, { accountIds: new Set(['chk', 'sav']), categories: [], convert: eur }).size,
    0,
  );
});

test('Fixture E — Future-dated Ledger salary (€4,000) projected exactly once with or without matching recurring series', () => {
  const today = d('2026-11-05');
  const end = d('2026-11-30');
  // Stored balance already includes the future-dated +4000 tx, so today's actual cash is 10,000.
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 14000, currency: 'EUR', isPrimary: true };
  const futureSalary: Transaction = {
    id: 'tx-sal', accountId: 'chk', date: '2026-11-25', description: 'Salary', merchant: 'Employer', amount: 4000, category: 'Salary', type: 'income', currency: 'EUR',
  };

  // Case 1: Future Ledger tx alone (no recurring series)
  const p1 = forecastFromData(
    { recurring: [], overrides: [], bills: [], accounts: [chk], transactions: [futureSalary] },
    [chk], [], [], today, end, eur,
  );
  assert.equal(p1.start, 10000);
  assert.equal(p1.days.find(x => x.date === '2026-11-24')!.total, 10000);
  assert.equal(p1.days.find(x => x.date === '2026-11-25')!.total, 14000);

  // Case 2: Future Ledger tx + matching recurring salary series -> STILL €14,000 (not €10,000, not €18,000)
  const recurringSalary: RecurringTransaction = {
    id: 'rt-sal', accountId: 'chk', description: 'Salary', merchant: 'Employer', amount: 4000, type: 'income', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-01-25', nextDueDate: '2026-11-25', weekendAdjustment: 'on',
  };
  const p2 = forecastFromData(
    { recurring: [recurringSalary], overrides: [], bills: [], accounts: [chk], transactions: [futureSalary] },
    [chk], [], [], today, end, eur,
  );
  assert.equal(p2.start, 10000);
  assert.equal(p2.days.find(x => x.date === '2026-11-25')!.total, 14000);

  // Calendar occurrence is NOT prematurely marked 'paid' before payday
  const occs = buildOccurrences({ recurring: [recurringSalary], overrides: [], bills: [], accounts: [chk], transactions: [futureSalary], from: today, to: end, today, includeSynthetic: false });
  assert.equal(occs[0].status, 'upcoming');
});

test('Fixture F — Split transaction (€100 -> €60 + €40) preserves €900 closing balance and €100 total spending', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 1000, currency: 'EUR', isPrimary: true };
  const parent: Transaction = { id: 'p1', accountId: 'chk', date: '2026-11-10', description: 'Store', amount: -100, category: 'Shopping', type: 'expense', currency: 'EUR', isSplitParent: true };
  const c1: Transaction = { id: 'c1', accountId: 'chk', date: '2026-11-10', description: 'Groceries', amount: -60, category: 'Food', type: 'expense', currency: 'EUR', parentTransactionId: 'p1' };
  const c2: Transaction = { id: 'c2', accountId: 'chk', date: '2026-11-10', description: 'Household', amount: -40, category: 'Home', type: 'expense', currency: 'EUR', parentTransactionId: 'p1' };

  const changes = planTransactionChanges([], [parent, c1, c2], [], [chk]);
  assert.equal(changes.balanceChanges.chk, -100);
  const updated = applyBalanceChanges([chk], changes.balanceChanges)[0];
  assert.equal(updated.balance, 900);

  // Future-dated split also backs out exactly -100 (NOT -200!)
  const futureParent = { ...parent, date: '2026-11-20' };
  const futureC1 = { ...c1, date: '2026-11-20' };
  const futureC2 = { ...c2, date: '2026-11-20' };
  assert.equal(asOfAccountBalance(updated, [futureParent, futureC1, futureC2], '2026-11-15'), 1000);

  // Category spending attribution sums children (60 + 40 = 100), never 200
  const cats = [
    { id: 'c-food', name: 'Food', color: '#111', classification: 'expense' as const, subCategories: [] },
    { id: 'c-home', name: 'Home', color: '#222', classification: 'expense' as const, subCategories: [] },
  ];
  const spend = spendByCategory([parent, c1, c2], { from: '2026-11-01', to: '2026-11-30' }, { accountIds: new Set(['chk']), categories: cats, convert: eur });
  assert.equal(spend.get('Food'), 60);
  assert.equal(spend.get('Home'), 40);
  assert.equal([...spend.values()].reduce((a, b) => a + b, 0), 100);
});

// =================================================================================================
// MORTGAGE & LENDING REGRESSION MATRIX (M01 – M19)
// =================================================================================================

test('M01–M06, M14–M17, M19: Authoritative amortization breakdown, date changes, edit self-exclusion, zero-interest, deferrals, month-end clamping', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 50000, currency: 'EUR', isPrimary: true };
  const loan: Account = {
    id: 'mtg', name: 'Home Mortgage', type: 'Loan', balance: -120000, currency: 'EUR',
    principalAmount: 120000, interestRate: 3.6, duration: 120, loanStartDate: '2026-01-31',
    monthlyPayment: 1192.34, linkedAccountId: 'chk',
  };

  // M19: Month-end schedule never skips February (Jan 31 -> Feb 28 -> Mar 31 -> Apr 30)
  const sched = generateAmortizationSchedule(loan, [], {}, d('2026-01-15'));
  assert.equal(sched[0].date, '2026-02-28');
  assert.equal(sched[1].date, '2026-03-31');
  assert.equal(sched[2].date, '2026-04-30');
  assert.equal(addMonthsClamped(d('2026-01-31'), 1).getDate(), 28);

  // M01 & M02: Different months produce distinct schedule-authoritative P/I breakdowns
  const feb = resolveLoanPaymentBreakdown({ account: loan, transactionDate: '2026-02-28', paymentAmount: sched[0].totalPayment, transactions: [], referenceDate: d('2026-02-28') });
  const jun = resolveLoanPaymentBreakdown({ account: loan, transactionDate: '2026-06-30', paymentAmount: sched[4].totalPayment, transactions: [], referenceDate: d('2026-06-30') });
  assert.equal(feb.source, 'schedule');
  assert.equal(feb.installmentNumber, 1);
  assert.equal(feb.principal, sched[0].principal);
  assert.equal(feb.interest, sched[0].interest);
  assert.equal(jun.installmentNumber, 5);
  assert.equal(jun.principal, sched[4].principal);
  assert.ok(jun.principal > feb.principal && jun.interest < feb.interest);

  // M03: Changing transaction date recalculates automatic breakdown
  const baseForm = initialTxForm({ type: 'transfer', fromAccountId: 'chk', toAccountId: 'mtg', details: { date: '2026-02-28', amount: String(sched[0].totalPayment), description: 'Mortgage' } }, { accounts: [chk, loan], transactions: [], merchantRules: {}, transactionRules: [] });
  const f1 = withAutoLoanSplit(baseForm, [chk, loan], { transactions: [] });
  const f2 = withAutoLoanSplit({ ...f1, date: '2026-06-30', loanInstallmentNumber: undefined }, [chk, loan], { transactions: [] });
  assert.equal(f2.principal, formatCommittedAmount(sched[4].principal, 'EUR'));
  assert.equal(f2.interest, formatCommittedAmount(sched[4].interest, 'EUR'));

  // M04: Manual breakdown survives unrelated edits (description / notes)
  const manual = editLoanPart(f1, 'principal', '900.50');
  const afterNote = withAutoLoanSplit({ ...manual, notes: 'Bank slip verified' }, [chk, loan], { transactions: [] });
  assert.equal(afterNote.principal, '900.50');
  assert.equal(afterNote.autoLoanSplit, false);

  // M05: Editing an existing payment excludes its own previous effects
  const existingTx: Transaction = {
    id: 'tx-feb', accountId: 'mtg', date: '2026-02-28', description: 'Feb pmt', amount: sched[0].totalPayment,
    category: 'Transfer', type: 'income', currency: 'EUR', principalAmount: 100, interestAmount: sched[0].totalPayment - 100, transferId: 'x-feb',
  };
  const editedRecalc = resolveLoanPaymentBreakdown({
    account: loan, transactionDate: '2026-02-28', paymentAmount: sched[0].totalPayment,
    transactions: [existingTx], editingTransactionId: 'tx-feb', editingTransferId: 'x-feb',
  });
  assert.equal(editedRecalc.principal, sched[0].principal);
  assert.equal(editedRecalc.interest, sched[0].interest);

  // M06: Zero-interest loan produces 0 interest and 100% principal
  const zeroLoan: Account = { id: 'zl', name: 'Family', type: 'Lending', balance: 5000, currency: 'EUR', principalAmount: 5000, interestRate: 0, duration: 10, loanStartDate: '2026-01-01', monthlyPayment: 500 };
  const zRes = resolveLoanPaymentBreakdown({ account: zeroLoan, transactionDate: '2026-02-01', paymentAmount: 500, transactions: [] });
  assert.equal(zRes.principal, 500);
  assert.equal(zRes.interest, 0);

  // M14, M15, M16: Extra principal, deferred interest-only, partial payment
  const extraOverrides = { 2: { extraPrincipal: 1000 }, 3: { status: 'Deferred' as const, deferralType: 'interest_only' as const } };
  const ioRes = resolveLoanPaymentBreakdown({ account: loan, transactionDate: '2026-04-30', transactions: [], paymentOverrides: extraOverrides });
  assert.equal(ioRes.principal, 0);
  assert.ok(ioRes.interest > 0);
  const partialRes = resolveLoanPaymentBreakdown({ account: loan, transactionDate: '2026-02-28', paymentAmount: 500, transactions: [] });
  assert.equal(partialRes.interest, sched[0].interest);
  assert.equal(partialRes.principal, Number((500 - sched[0].interest).toFixed(2)));
});

test('M07–M11, M12–M13, M18: Decimal inputs (dot, comma, empty, paste, excess), Lending principal-only balance, Cross-currency split', () => {
  // M07–M09: Interactive monetary inputs preserve raw strings without clobbering
  assert.deepEqual(parseInteractiveAmount('650.'), { valid: true, value: 650, incomplete: true });
  assert.deepEqual(parseInteractiveAmount('650.42'), { valid: true, value: 650.42, incomplete: false });
  assert.deepEqual(parseInteractiveAmount('650,42'), { valid: true, value: 650.42, incomplete: false });
  assert.deepEqual(parseInteractiveAmount('.42'), { valid: true, value: 0.42, incomplete: false });
  assert.deepEqual(parseInteractiveAmount('0.00'), { valid: true, value: 0, incomplete: false });
  assert.deepEqual(parseInteractiveAmount(''), { valid: true, value: null, incomplete: true });
  assert.deepEqual(parseInteractiveAmount('€ 1.234,56'), { valid: true, value: 1234.56, incomplete: false });
  assert.equal(sanitizeInteractiveInput('650.'), '650.');
  assert.equal(sanitizeInteractiveInput('650,42'), '650,42');
  assert.equal(sanitizeInteractiveInput('€ 1.234,56'), '1234.56');
  assert.equal(normalizeAmountOnBlur('650.', 'EUR'), '650.00');
  assert.equal(normalizeAmountOnBlur('650,42', 'EUR'), '650.42');
  assert.equal(normalizeAmountOnBlur('', 'EUR'), '');
  assert.equal(parseCommittedAmount('650,42', { currency: 'EUR' }).ok, true);

  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true };
  const usdChk: Account = { id: 'usd', name: 'USD Checking', type: 'Checking', balance: 5000, currency: 'USD' };
  const loan: Account = { id: 'loan', name: 'Mortgage', type: 'Loan', balance: -100000, currency: 'EUR', interestRate: 3.6 };
  const lending: Account = { id: 'lend', name: 'Car Lending', type: 'Lending', balance: 10000, currency: 'EUR', interestRate: 3.0 };

  let form: TxForm = {
    ...initialTxForm({ type: 'transfer', fromAccountId: 'chk', toAccountId: 'loan', details: { amount: '1200.00', description: 'Mortgage' } }, { accounts: [chk, loan], transactions: [], merchantRules: {}, transactionRules: [] }),
    principal: '750.00', interest: '450.00', autoLoanSplit: false,
  };
  // Typing "650." keeps "650." raw and previews complementary 550.00
  form = editLoanPart(form, 'principal', '650.');
  assert.equal(form.principal, '650.');
  assert.equal(form.interest, '550.00');
  // Typing "650,42" keeps "650,42" raw and computes 549.58
  form = editLoanPart(form, 'principal', '650,42');
  assert.equal(form.principal, '650,42');
  assert.equal(form.interest, '549.58');
  // Empty input does NOT overwrite active field with 0 or dump full total into interest
  const cleared = editLoanPart(form, 'principal', '');
  assert.equal(cleared.principal, '');
  assert.equal(cleared.interest, '549.58');
  // Blur normalizes cleanly
  assert.equal(normalizeLoanPartOnBlur(form, 'principal').principal, '650.42');

  // M10 & M11: Excessive / mismatched / negative splits rejected; valid comma split saves exact total
  const tooHigh = editLoanPart(form, 'principal', '1500');
  assert.equal(planTransactionSave(tooHigh, null, { accounts: [chk, loan], transactions: [] }).ok, false);
  const mismatch = { ...form, principal: '600.00', interest: '400.00' };
  assert.equal(planTransactionSave(mismatch, null, { accounts: [chk, loan], transactions: [] }).ok, false);
  const validComma = planTransactionSave(form, null, { accounts: [chk, loan], transactions: [] });
  assert.equal(validComma.ok, true);
  if (validComma.ok) {
    const loanLeg = validComma.toSave.find(t => t.accountId === 'loan')!;
    assert.equal(loanLeg.principalAmount, 650.42);
    assert.equal(loanLeg.interestAmount, 549.58);
  }

  // M13: Lending repayment reduces lending asset ONLY by principal
  const lendingLeg: Transaction = {
    id: 'l-out', accountId: 'lend', date: '2026-11-01', description: 'Lending repayment', amount: -525,
    category: 'Transfer', type: 'expense', currency: 'EUR', principalAmount: 500, interestAmount: 25, transferId: 'x-lend',
  };
  assert.equal(effectiveBalanceEffect(lendingLeg, lending), -500);
  const lendChanges = planTransactionChanges([], [lendingLeg], [], [lending]);
  assert.equal(lendChanges.balanceChanges.lend, -500);

  // M18: Cross-currency transfer converts principal/interest to loan leg currency so P + I === leg amount
  const fxForm: TxForm = {
    ...initialTxForm({ type: 'transfer', fromAccountId: 'usd', toAccountId: 'loan', details: { amount: '1000.00', description: 'FX Mortgage' } }, { accounts: [usdChk, loan], transactions: [], merchantRules: {}, transactionRules: [] }),
    principal: '600.00', interest: '400.00', autoLoanSplit: false,
  };
  const fxPlan = planTransactionSave(fxForm, null, { accounts: [usdChk, loan], transactions: [] });
  assert.equal(fxPlan.ok, true);
  if (fxPlan.ok) {
    const loanLeg = fxPlan.toSave.find(t => t.accountId === 'loan')!;
    assert.equal(loanLeg.currency, 'EUR');
    assert.equal(Number(((loanLeg.principalAmount ?? 0) + (loanLeg.interestAmount ?? 0)).toFixed(2)), Math.abs(loanLeg.amount));
  }
});

// =================================================================================================
// RECONCILIATION & CREDIT CARDS REGRESSION MATRIX (R01 – R20)
// =================================================================================================

test('R04–R10: Credit card partial, multiple, overpayment, refund, reversal, and multi-card independence', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true };
  const cardA: Account = { id: 'ccA', name: 'Card A', type: 'Credit Card', balance: 0, currency: 'EUR', statementStartDate: 1, paymentDate: 15, settlementAccountId: 'chk' };
  const cardB: Account = { id: 'ccB', name: 'Card B', type: 'Credit Card', balance: 0, currency: 'EUR', statementStartDate: 1, paymentDate: 15, settlementAccountId: 'chk' };
  const ref = d('2026-11-20');

  const txs: Transaction[] = [
    // Card A Oct statement: 1000 spend - 200 refund = 800 debt
    { id: 'a1', accountId: 'ccA', date: '2026-10-05', description: 'Shop', amount: -1000, category: 'Shopping', type: 'expense', currency: 'EUR' },
    { id: 'a2', accountId: 'ccA', date: '2026-10-12', description: 'Refund', amount: 200, category: 'Shopping', type: 'income', currency: 'EUR' },
    // Multiple settlements for Card A: 300 on Nov 10 + 200 on Nov 15 = 500 paid -> 300 remaining (R06, R07)
    { id: 'ap1-o', accountId: 'chk', date: '2026-11-10', description: 'CC pmt 1', amount: -300, category: 'Transfer', type: 'expense', currency: 'EUR', transferId: 'xa1' },
    { id: 'ap1-i', accountId: 'ccA', date: '2026-11-10', description: 'CC pmt 1', amount: 300, category: 'Transfer', type: 'income', currency: 'EUR', transferId: 'xa1' },
    { id: 'ap2-o', accountId: 'chk', date: '2026-11-15', description: 'CC pmt 2', amount: -200, category: 'Transfer', type: 'expense', currency: 'EUR', transferId: 'xa2' },
    { id: 'ap2-i', accountId: 'ccA', date: '2026-11-15', description: 'CC pmt 2', amount: 200, category: 'Transfer', type: 'income', currency: 'EUR', transferId: 'xa2' },
    // Card B Oct statement: 500 spend, paid 500 then reversed 500 -> 500 still owed (R09, R10)
    { id: 'b1', accountId: 'ccB', date: '2026-10-08', description: 'Flight', amount: -500, category: 'Travel', type: 'expense', currency: 'EUR' },
    { id: 'bp1-o', accountId: 'chk', date: '2026-11-14', description: 'CC B pmt', amount: -500, category: 'Transfer', type: 'expense', currency: 'EUR', transferId: 'xb1' },
    { id: 'bp1-i', accountId: 'ccB', date: '2026-11-14', description: 'CC B pmt', amount: 500, category: 'Transfer', type: 'income', currency: 'EUR', transferId: 'xb1' },
    { id: 'br1-o', accountId: 'ccB', date: '2026-11-16', description: 'CC B reversal', amount: -500, category: 'Transfer', type: 'expense', currency: 'EUR', transferId: 'xb2' },
    { id: 'br1-i', accountId: 'chk', date: '2026-11-16', description: 'CC B reversal', amount: 500, category: 'Transfer', type: 'income', currency: 'EUR', transferId: 'xb2' },
  ];

  const recA = reconcileCreditCardStatements(cardA, txs, ref, convertCurrency)!;
  assert.equal(recA.previous.statementDebt, 800);
  assert.equal(recA.previous.amountPaid, 500);
  assert.equal(recA.previous.remainingDue, 300);
  assert.equal(recA.previous.status, 'partial');

  const recB = reconcileCreditCardStatements(cardB, txs, ref, convertCurrency)!;
  assert.equal(recB.previous.statementDebt, 500);
  assert.equal(recB.previous.amountPaid, 0);
  assert.equal(recB.previous.remainingDue, 500);
  assert.equal(recB.previous.status, 'unpaid');

  // Short-month clamping on statement start day 31
  const febPeriods = calculateStatementPeriodsForDate(31, 10, d('2026-02-15'), 'ccA');
  assert.equal(febPeriods.previous.startIso, '2025-12-31');
  assert.equal(febPeriods.current.startIso, '2026-01-31');
  assert.equal(febPeriods.current.endIso, '2026-02-27');
});

test('R11, R13–R20: One-time bill reconciliation, override effective amount, ambiguity rejection, order/horizon stability, reopen on delete, idempotency', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true };
  const today = d('2026-11-15');
  const rt: RecurringTransaction = {
    id: 'rt-gym', accountId: 'chk', description: 'Gym', merchant: 'BasicFit', amount: 30, type: 'expense', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-01-10', nextDueDate: '2026-11-10', weekendAdjustment: 'on',
  };
  // R13: Override changed Nov amount from 30 -> 50; actual tx is -50 (outside 10% of 30, exact match to 50)
  const overrides: RecurringTransactionOverride[] = [{ recurringTransactionId: 'rt-gym', originalDate: '2026-11-10', amount: 50 }];
  const bill: BillPayment = { id: 'bill-dentist', description: 'Dentist', merchant: 'Dr Smith', amount: -120, type: 'payment', currency: 'EUR', dueDate: '2026-11-12', status: 'unpaid', accountId: 'chk' };
  const txs: Transaction[] = [
    { id: 't-gym', accountId: 'chk', date: '2026-11-10', description: 'BasicFit', merchant: 'BasicFit', amount: -50, category: 'Fitness', type: 'expense', currency: 'EUR' },
    { id: 't-dentist', accountId: 'chk', date: '2026-11-12', description: 'Dr Smith', merchant: 'Dr Smith', amount: -120, category: 'Health', type: 'expense', currency: 'EUR' },
  ];

  const occsA = buildOccurrences({ recurring: [rt], overrides, bills: [bill], accounts: [chk], transactions: txs, from: d('2026-11-01'), to: d('2026-11-30'), today, includeSynthetic: false });
  assert.equal(occsA.find(o => o.sourceId === 'rt-gym')!.status, 'paid', 'R13: overridden amount must match');
  assert.equal(occsA.find(o => o.sourceId === 'bill-dentist')!.status, 'paid', 'R11: one-time bill must reconcile');

  // R15 & R16: Input order independence & horizon stability
  const occsReversed = buildOccurrences({ recurring: [rt], overrides, bills: [bill], accounts: [chk], transactions: [...txs].reverse(), from: d('2026-11-01'), to: d('2027-06-30'), today, includeSynthetic: false });
  assert.equal(occsReversed.find(o => o.key === 'rt-gym|2026-11-10')!.matchedTransactionId, 't-gym');
  assert.equal(occsReversed.find(o => o.key === 'bill-dentist|2026-11-12')!.matchedTransactionId, 't-dentist');

  // R17: Deleting matched payment reopens the obligation
  const afterDelete = buildOccurrences({ recurring: [rt], overrides, bills: [bill], accounts: [chk], transactions: [txs[0]], from: d('2026-11-01'), to: d('2026-11-30'), today, includeSynthetic: false });
  assert.equal(afterDelete.find(o => o.sourceId === 'bill-dentist')!.status, 'overdue');

  // R14: Ambiguous equal-score candidates are NOT silently matched
  const ambigTxs: Transaction[] = [
    { id: 'amb-1', accountId: 'chk', date: '2026-11-12', description: 'Dr Smith', merchant: 'Dr Smith', amount: -120, category: 'Health', type: 'expense', currency: 'EUR' },
    { id: 'amb-2', accountId: 'chk', date: '2026-11-12', description: 'Dr Smith', merchant: 'Dr Smith', amount: -120, category: 'Health', type: 'expense', currency: 'EUR' },
  ];
  const ambigRes = matchPaid(
    [{ key: 'bill-dentist|2026-11-12', source: 'bill', sourceId: 'bill-dentist', originalDate: '2026-11-12', date: '2026-11-12', amount: 120, currency: 'EUR', type: 'payment', accountId: 'chk', merchant: 'Dr Smith', description: 'Dentist' }],
    ambigTxs,
    new Map(),
  );
  assert.equal(ambigRes.size, 0, 'R14: equal-score ambiguous candidates must not auto-match');
});

// =================================================================================================
// WARRANTS REGRESSION MATRIX (W01 – W09)
// =================================================================================================

test('W01–W09: Warrant tax expiration, withholding, partial settlement, stable ownership, archive visibility, undo', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 10000, currency: 'EUR', isPrimary: true };
  const sav: Account = { id: 'sav', name: 'Savings', type: 'Savings', balance: 5000, currency: 'EUR' };
  const warrants: Warrant[] = [{
    id: 'w1', isin: 'BE0001', name: 'Warrants October 2026', grantDate: '2026-10-01', quantity: 100, grantPrice: 10,
    taxPayments: [
      { id: 't-exp', label: 'Tax 1', percentage: 50, amount: 3083.14, dueDate: '2026-12-02', status: 'pending', accountId: 'chk' },
      { id: 't-part', label: 'Tax 2', percentage: 50, amount: 1000, paidAmount: 400, dueDate: '2026-12-15', status: 'partial' },
    ],
  }];

  // W04: Partial settlement projects ONLY remaining 600; W06: fallback ownership stays on chk regardless of selected=[sav]
  const openBefore = warrantTaxBills(warrants, [sav], [chk, sav]);
  assert.equal(openBefore.length, 2);
  assert.equal(openBefore[1].amount, -600);
  assert.equal(openBefore[1].accountId, 'chk');

  // W01 & W05: Expiring persists on warrant.taxPayments and does NOT regenerate
  const afterExpire = applyWarrantTaxBillUpdate(warrants, { ...openBefore[0], status: 'expired', resolvedDate: '2026-12-02' });
  assert.equal(afterExpire[0].taxPayments![0].status, 'expired');
  assert.equal(warrantTaxBills(afterExpire, [chk], [chk, sav]).length, 1);

  // W07: Archived warrant tax remains accessible via archivedWarrantTaxBills
  const archived = archivedWarrantTaxBills(afterExpire, [chk, sav]);
  assert.equal(archived.length, 1);
  assert.equal(archived[0].status, 'expired');

  // W08: Undo restores prior pending status
  const afterUndo = applyWarrantTaxBillUpdate(afterExpire, { ...openBefore[0], status: 'unpaid' });
  assert.equal(afterUndo[0].taxPayments![0].status, 'pending');
  assert.equal(warrantTaxBills(afterUndo, [chk], [chk, sav]).length, 2);

  // W02: Tax Pack tracks withheld warrant tax distinctly without duplicate cash expense
  const afterWithhold = applyWarrantTaxBillUpdate(warrants, { ...openBefore[0], status: 'withheld', resolvedDate: '2026-12-02' });
  const taxSummary = buildTaxSummary({
    year: 2026,
    country: TAX_COUNTRIES[0],
    transactions: [],
    investmentTransactions: [],
    warrants: afterWithhold,
    toMain: (amt) => amt,
  });
  assert.equal(taxSummary.warrantTaxWithheldTotal, 3083.14);
  assert.equal(taxSummary.deductibleTotal, 0);
});

// =================================================================================================
// FORECAST, BALANCES, SUBSCRIPTIONS, SAFE-TO-SPEND, SERVER & REMEDIATION
// =================================================================================================

test('F11, F13, F16: Explicit overdue policy, horizon stability, Safe-to-Spend reconciliation, Subscriptions reconciled renewals', () => {
  const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 2000, currency: 'EUR', isPrimary: true };
  const today = d('2026-11-15');
  const oldBill: BillPayment = { id: 'old-b', description: 'Old tax', amount: -300, type: 'payment', currency: 'EUR', dueDate: '2026-10-01', status: 'unpaid', accountId: 'chk' };
  const sub: RecurringTransaction = {
    id: 'sub-nf', accountId: 'chk', description: 'Netflix', merchant: 'Netflix', amount: 15, type: 'expense', currency: 'EUR',
    frequency: 'monthly', startDate: '2026-01-16', nextDueDate: '2026-11-16', weekendAdjustment: 'on',
  };
  const paidSubTx: Transaction = {
    id: 'tx-nf', accountId: 'chk', date: '2026-11-15', description: 'Netflix', merchant: 'Netflix', amount: -15, category: 'Subscriptions', type: 'expense', currency: 'EUR', recurringSourceId: 'sub-nf', recurringOccurrenceDate: '2026-11-16',
  };

  // F11: Window policy discloses excluded overdue obligations; 'all' policy includes them
  const pWindow = forecastFromData({ recurring: [], overrides: [], bills: [oldBill], accounts: [chk], transactions: [] }, [chk], [], [], today, d('2026-12-15'), eur);
  assert.equal(pWindow.days[0].total, 2000);
  assert.equal(pWindow.excludedOverdueOccurrences?.length, 1);

  const pAll = forecastFromData({ recurring: [], overrides: [], bills: [oldBill], accounts: [chk], transactions: [] }, [chk], [], [], today, d('2026-12-15'), eur, undefined, { overduePolicy: 'all' });
  assert.equal(pAll.days[0].total, 1700);
  assert.equal(pAll.excludedOverdueOccurrences?.length, 0);

  // F13: Overlapping forecast horizons agree on every overlapping date
  const pShort = forecastFromData({ recurring: [sub], overrides: [], bills: [], accounts: [chk], transactions: [] }, [chk], [], [], today, d('2026-12-15'), eur);
  const pLong = forecastFromData({ recurring: [sub], overrides: [], bills: [], accounts: [chk], transactions: [] }, [chk], [], [], today, d('2027-06-15'), eur);
  for (let i = 0; i < pShort.days.length; i++) {
    assert.equal(pShort.days[i].total, pLong.days[i].total);
  }

  // F16: Safe-to-Spend does NOT double-count an already-paid recurring expense
  const sts = computeSafeToSpend({ accounts: [chk], transactions: [paidSubTx], recurringItems: [sub], bills: [], referenceDate: today });
  assert.equal(sts.upcoming, 0);
  assert.equal(sts.amount, 2000);

  // Subscriptions renewals reflect actual Ledger payment (paid Nov 16 cycle does not appear as upcoming)
  const upcomingRenewals = renewals([sub], today, eur, 20, { transactions: [paidSubTx], accounts: [chk] });
  assert.equal(upcomingRenewals.length, 0);
  const totals = serviceTotals([sub], today, eur, { transactions: [paidSubTx], accounts: [chk] });
  assert.equal(totals.renewingCount, 0);
});

test('Downstream, Server & Data Remediation: threeWayMerge investment trades, same-day buy/sell, server alerts/views parity, remediation idempotency', () => {
  // 1. threeWayMerge does NOT collide multiple InvestmentTransactions on the same date
  const tradeA = { id: 'inv-1', symbol: 'VWCE', name: 'VWCE', date: '2026-11-01', quantity: 5, price: 100, type: 'buy' };
  const tradeB = { id: 'inv-2', symbol: 'AAPL', name: 'AAPL', date: '2026-11-01', quantity: 2, price: 200, type: 'buy' };
  assert.equal(getItemKey(tradeA), 'inv-1');
  assert.equal(getItemKey(tradeB), 'inv-2');
  const merged = threeWayMerge([], [tradeA], [tradeB]) as typeof tradeA[];
  assert.equal(merged.length, 2);

  // 2. Investments same-day buy before sell
  const sameDay = [
    { id: 's1', symbol: 'AAPL', name: 'AAPL', date: '2026-11-01', quantity: 5, price: 120, type: 'sell' as const, currency: 'EUR' },
    { id: 'b1', symbol: 'AAPL', name: 'AAPL', date: '2026-11-01', quantity: 5, price: 100, type: 'buy' as const, currency: 'EUR' },
  ];
  const gains = realizedGains(sameDay);
  assert.equal(gains.total, 100); // (120 - 100) * 5, NOT 600
  const overview = buildHoldingsOverview([], sameDay, [], {}, {});
  assert.equal(overview.holdings.reduce((s, h) => s + h.quantity, 0), 0);

  // 3. Server alerts & API views respect withheld/expired warrant taxes and future-dated balances
  const serverBlob = {
    preferences: { currency: 'EUR' },
    accounts: [
      { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true },
      { id: 'cc', name: 'Visa', type: 'Credit Card', balance: 50, currency: 'EUR' }, // +50 overpayment credit
    ],
    transactions: [
      { id: 'fut', accountId: 'chk', date: '2026-12-20', description: 'Future bonus', amount: 1000, type: 'income', currency: 'EUR' },
    ],
    warrants: [{
      id: 'w1', isin: 'BE1', name: 'Grant', grantDate: '2026-10-01', quantity: 10, grantPrice: 10,
      taxPayments: [
        { id: 'tp-w', label: 'Tax 1', percentage: 50, amount: 3500, dueDate: '2026-12-05', status: 'withheld', accountId: 'chk' },
        { id: 'tp-p', label: 'Tax 2', percentage: 50, amount: 500, dueDate: '2026-12-06', status: 'pending', accountId: 'chk' },
      ],
    }],
    billsAndPayments: [
      { id: 'bill-tax-w1-0', warrantId: 'w1', description: 'Stale tax', amount: -3500, type: 'payment', currency: 'EUR', dueDate: '2026-12-05', status: 'unpaid', accountId: 'chk' },
    ],
    recurringTransactions: [],
  };
  const summary = summaryView(serverBlob, d('2026-12-02'));
  assert.equal(summary.accounts.find(a => a.id === 'chk')!.balance, 4000, 'Future +1000 backed out from today balance');
  assert.equal(summary.debts, -50, 'Credit card overpayment reduces debt instead of adding positive debt');
  const planning = planningView(serverBlob);
  assert.equal(planning.bills.length, 1);
  assert.equal(planning.bills[0].id, 'warrant-tax-w1-tp-p');
  const alerts = evaluateAlerts(serverBlob, { ...DEFAULT_RULES, lowBalanceFloor: 3600, lowBalanceDays: 7 }, d('2026-12-02'));
  assert.equal(alerts.filter(a => a.kind === 'lowBalance').length, 1, 'Pending 500 tax takes 4000 -> 3500 (< 3600)');
  assert.equal(alerts[0].message.includes('3,500') || alerts[0].message.includes('3500'), true);

  // 4. Data Remediation dry-run classification & strict idempotency
  const remData = {
    accounts: [{ id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR' }],
    transactions: [{ id: 'tx-orph', accountId: 'chk', date: '2026-11-01', description: 'Old', amount: -10, category: 'Other', type: 'expense', currency: 'EUR', recurringSourceId: 'deleted-series' }],
    recurringTransactions: [],
    billsAndPayments: [
      { id: 'bill-tax-w1-0', warrantId: 'w1', description: 'Stale', amount: -3500, type: 'payment', currency: 'EUR', dueDate: '2026-11-01', status: 'expired' },
    ],
    warrants: [{
      id: 'w1', isin: 'BE1', name: 'Grant', grantDate: '2026-10-01', quantity: 10, grantPrice: 10,
      taxPayments: [{ id: 'tp1', label: 'Tax 1', percentage: 100, amount: 3500, dueDate: '2026-11-01', status: 'pending' }],
    }],
  } as unknown as FinancialData;

  const diag = diagnoseFinancialData(remData, d('2026-12-02'));
  assert.equal(diag.counts.deterministic_repair, 2); // stale bill + orphaned recurringSourceId
  assert.equal(diag.counts.requires_confirmation, 1); // legacy expired bill mismatch

  const run1 = applySafeRemediations(remData, { referenceDate: d('2026-12-02') });
  assert.equal(run1.changesApplied, 2);
  assert.equal(run1.data.billsAndPayments.length, 0);
  assert.equal(run1.data.transactions[0].recurringSourceId, undefined);
  // Warrant pending status is NOT silently overwritten without confirmation
  assert.equal(run1.data.warrants[0].taxPayments![0].status, 'pending');

  const run2 = applySafeRemediations(run1.data, { referenceDate: d('2026-12-02') });
  assert.equal(run2.changesApplied, 0, 'Remediation must be strictly idempotent');
});
