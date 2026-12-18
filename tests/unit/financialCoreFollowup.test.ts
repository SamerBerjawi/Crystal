import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, FinancialData, Transaction, Warrant } from '../../types';
import { generateAmortizationSchedule, parseLocalDate } from '../../utils';
import { forecastFromData, mergeWarrantTaxBills } from '../../utils/forecastModel';
import { buildOccurrences, makeConverter } from '../../utils/scheduleModel';
import { applySafeRemediations, diagnoseFinancialData } from '../../utils/dataRemediation';

const today = parseLocalDate('2026-12-02');
const end = parseLocalDate('2026-12-08');
const cash: Account = { id: 'cash', name: 'Cash', currency: 'EUR', type: 'Checking', balance: 4500 };
const bill: BillPayment = { id: 'bill', description: 'Invoice', type: 'payment', accountId: 'cash', amount: -500, currency: 'EUR', dueDate: '2026-12-02', status: 'unpaid', linkedTransactionId: 'out' };
const out: Transaction = { id: 'out', type: 'expense', amount: -500, accountId: 'cash', currency: 'EUR', date: '2026-12-03', description: 'Payment', category: 'Transfer' };
const empty = { recurring: [], overrides: [], bills: [], accounts: [cash], transactions: [] };
const convert = makeConverter('EUR', { EUR: 1, USD: 1.1 });

for (const lending of [false, true]) {
  test('CORE-007 future interest-only payment preserves principal on ' + (lending ? 'lending' : 'loan'), () => {
    const loan: Account = { id: 'loan', name: 'Contract', currency: 'EUR', type: lending ? 'Lending' : 'Loan', balance: lending ? 100000 : -100000,
      principalAmount: 100000, duration: 120, interestRate: 5.4, loanStartDate: '2026-11-04', linkedAccountId: cash.id, monthlyPayment: 1200 };
    const debtLeg: Transaction = { ...out, id: 'debt', accountId: loan.id, type: lending ? 'expense' : 'income', amount: lending ? -400 : 400,
      transferId: 'pair', loanInstallmentNumber: 1, principalAmount: 0, interestAmount: 400 };
    const cashLeg: Transaction = { ...out, transferId: 'pair', type: lending ? 'income' : 'expense', amount: lending ? 400 : -400 };
    const data = { ...empty, accounts: [cash, loan], transactions: [cashLeg, debtLeg] };
    const projected = forecastFromData(data, data.accounts, [], [], today, end, convert);
    const remainder = projected.events.find(e => e.kind === 'loan')!;
    assert.equal(Math.abs(remainder.legs.find(l => l.accountId === loan.id)!.amount), 750);
    assert.equal(Math.abs(remainder.native.amount), 800);
    const actual = generateAmortizationSchedule(loan, data.transactions, {}, today)[0];
    assert.equal(actual.status, 'Upcoming');
    assert.equal(actual.interest, 450);
  });
}

test('CORE-008 split explicit bills share one FX transfer across currencies and dates', () => {
  const usd = { ...cash, id: 'usd', currency: 'USD' };
  const txs: Transaction[] = [{ ...out, amount: -100, transferId: 'fx' }, { ...out, id: 'in', accountId: usd.id, date: '2026-12-04', type: 'income', amount: 110, currency: 'USD', transferId: 'fx' }];
  const first: BillPayment = { ...bill, type: 'transfer', toAccountId: usd.id, currency: 'USD', amount: -55 };
  const second = { ...first, id: 'second', currency: 'EUR', amount: -50, linkedTransactionId: 'in' };
  const calendar = (bills: BillPayment[]) => buildOccurrences({ ...empty, bills, accounts: [cash, usd], transactions: txs, today: end, from: today, to: end });
  assert.equal(calendar([{ ...first, amount: -110 }])[0].status, 'paid');
  assert.deepEqual(calendar([first, second]).map(o => o.status), ['paid', 'paid']);
  const partial = calendar([first, { ...second, amount: -50.01 }]).find(o => o.sourceId === 'second')!;
  assert.equal(partial.amount, 0.01);
});

test('CORE-009 linked future cash pays a due or overdue bill once across horizons', () => {
  for (const dueDate of ['2026-12-01', '2026-12-02']) {
    for (const date of ['2026-12-03', '2027-01-15']) {
      const data = { ...empty, transactions: [{ ...out, date }], bills: [{ ...bill, dueDate }] };
      assert.ok(['today', 'overdue'].includes(buildOccurrences({ ...data, today, to: end, from: today })[0].status));
      for (const horizon of [end, parseLocalDate('2027-01-16')]) {
        const p = forecastFromData(data, [cash], [], [], today, horizon, convert);
        assert.equal(p.days[0].total, 5000);
        assert.equal(p.events.filter(e => e.kind === 'bill').length, 0);
        if (p.days.some(day => day.date === date)) assert.equal(p.days.find(day => day.date === date)!.total, 4500);
      }
    }
  }
});

test('CORE-010 unmatched unpaid warrant bill remains on disk and in Calendar', () => {
  const legacy: BillPayment = { ...bill, id: 'bill-tax-w-legacy', warrantId: 'w', amount: -1500, linkedTransactionId: undefined };
  const w: Warrant = { id: 'w', name: 'Grant', isin: 'TEST', quantity: 1, grantPrice: 1, grantDate: '2026-01-01', taxPayments: [] };
  const data = { accounts: [cash], transactions: [], billsAndPayments: [legacy], warrants: [w] } as unknown as FinancialData;
  const report = diagnoseFinancialData(data, today);
  assert.equal(report.findings[0].classification, 'manual_review');
  assert.deepEqual(applySafeRemediations(data, { referenceDate: today, confirmedFindingIds: report.findings.map(f => f.id) }).data.billsAndPayments, [legacy]);
  assert.deepEqual(mergeWarrantTaxBills([legacy], [w], [cash], [cash]), [legacy]);
});

test('mixed posted and future loan payments use the loan-currency leg and keep fees separate', () => {
  const debt: Account = { id: 'mort', name: 'Mortgage', type: 'Loan', currency: 'USD', balance: -99850, principalAmount: 100000,
    loanStartDate: '2026-11-02', duration: 120, interestRate: 5.4, monthlyPayment: 1200, linkedAccountId: cash.id };
  const txs: Transaction[] = [];
  for (const [id, date, euro, principal, interest] of [
    ['booked', '2026-12-01', 100, 50, 60],
    ['future1', '2026-12-05', 200, 0, 220],
    ['future2', '2026-12-06', 100, 100, 10],
  ] as const) {
    txs.push({ ...out, id: id + '-cash', amount: -euro, date, transferId: id },
      { ...out, id, accountId: debt.id, date, transferId: id, amount: principal + interest, principalAmount: principal,
        interestAmount: interest, loanInstallmentNumber: 1, currency: 'USD', type: 'income' });
  }
  txs.push({ ...out, id: 'fee', amount: -5, category: 'Bank Fee' });
  const data = { ...empty, accounts: [cash, debt], transactions: txs };
  const actual = buildOccurrences({ ...data, today, to: end, from: today }).find(o => o.source === 'loan')!;
  assert.deepEqual([actual.amount, actual.principalAmount, actual.interestAmount], [1090, 700, 390]);
  // USD 1200 - 110 - 220 - 110 = 760, consisting of USD 600 principal and 160 interest.
  const projected = forecastFromData(data, [debt], [], [], today, end, makeConverter('USD'));
  const r = projected.events.find(e => e.kind === 'loan')!;
  assert.deepEqual([Math.abs(r.native.amount), r.amount, r.occurrence?.interestAmount], [760, 600, 160]);
  assert.equal(projected.days.at(-1)!.total, -99250);
  const fees = forecastFromData(data, [cash], [], [], today, end, convert).events.filter(e => e.key === 'ledger|fee');
  assert.deepEqual(fees.map(e => e.amount), [-5]);
});

test('reverse FX and multiple payments leave exact minor-unit balances', () => {
  const usd = { ...cash, id: 'usd', currency: 'USD' };
  const fx = (id: string, dollars: number, euros: number): Transaction[] => [
    { ...out, id, transferId: id, accountId: usd.id, currency: 'USD', amount: -dollars, recurringSourceId: 'save', recurringOccurrenceDate: '2026-12-02' },
    { ...out, id: id + '-in', transferId: id, type: 'income', amount: euros, date: '2026-12-04' },
  ];
  const recurring = [{ id: 'save', description: 'Save', type: 'transfer' as const, frequency: 'monthly' as const, weekendAdjustment: 'on' as const, currency: 'EUR',
    accountId: usd.id, toAccountId: cash.id, amount: 100, nextDueDate: '2026-12-02', startDate: '2026-12-02' }];
  const data = { ...empty, accounts: [usd, cash], recurring, transactions: [...fx('a', 55, 50), ...fx('b', 54.99, 49.99)] };
  assert.equal(buildOccurrences({ ...data, from: today, to: end, today: end })[0].amount, 0.01);
});

test('partial future salary, bill and overdue card payments project only the uncovered cash', () => {
  const salary = { id: 'salary', description: 'Salary', amount: 500, frequency: 'monthly' as const, weekendAdjustment: 'on' as const, type: 'income' as const,
    accountId: cash.id, currency: 'EUR', startDate: bill.dueDate, nextDueDate: bill.dueDate };
  for (const income of [true, false]) {
    const data = { ...empty, recurring: income ? [salary] : [], bills: income ? [] : [bill],
      transactions: [{ ...out, amount: income ? 200 : -200, type: income ? 'income' as const : 'expense' as const,
        recurringSourceId: income ? 'salary' : undefined, recurringOccurrenceDate: income ? bill.dueDate : undefined }] };
    const p = forecastFromData(data, [cash], [], [], today, end, convert);
    assert.deepEqual(p.events.map(e => e.amount), income ? [300, 200] : [-300, -200]);
  }
  const card: Account = { id: 'cc', name: 'Card', currency: 'EUR', type: 'Credit Card', balance: -300, paymentDate: 1,
    statementStartDate: 19, settlementAccountId: cash.id };
  const txs: Transaction[] = [{ ...out, id: 'purchase', accountId: card.id, date: '2026-11-03', category: 'Hotel' },
    { ...out, amount: -200, transferId: 'card-settle' }, { ...out, id: 'settle', type: 'income', accountId: card.id, amount: 200, transferId: 'card-settle' }];
  const data = { ...empty, accounts: [cash, card], transactions: txs };
  assert.equal(buildOccurrences({ ...data, today, from: today, to: end }).find(o => o.source === 'card')?.amount, 500);
  assert.deepEqual(forecastFromData(data, [cash], [], [], today, end, convert).events.map(e => e.amount), [-300, -200]);
});

test('ambiguous warrant matches, conflicting financial evidence and duplicate IDs survive every confirmation', () => {
  const term = { id: 'term', dueDate: bill.dueDate, amount: 1500, status: 'pending', label: 'Tax', percentage: 100 };
  const legacy = { ...bill, id: 'warrant-tax-w-term', amount: -1500, warrantId: 'w', linkedTransactionId: undefined };
  for (const [terms, bills] of [
    [[term], [legacy, { ...legacy, id: 'bill-tax-w-0', status: 'expired' }]],
    [[term], [legacy, { ...legacy }]],
    [[term, { ...term, id: 'also' }], [{ ...legacy, id: 'bill-tax-w-0' }]],
    [[term], [{ ...legacy, amount: -1500.01 }]],
    [[term], [{ ...legacy, dueDate: '2026-12-03' }]],
    [[term], [{ ...legacy, currency: 'USD' }]],
    [[term], [{ ...legacy, accountId: 'other' }]],
    [[term], [{ ...legacy, linkedTransactionId: 'missing' }]],
    [[{ ...term, resolvedDate: '2026-12-01' }], [{ ...legacy, resolvedDate: '2026-12-02' }]],
  ] as const) {
    const data = { accounts: [cash], billsAndPayments: bills, warrants: [{ id: 'w', taxPayments: terms }] } as unknown as FinancialData;
    const report = diagnoseFinancialData(data, today);
    const ids = report.findings.map(f => f.id);
    assert.equal(new Set(ids).size, ids.length);
    const result = applySafeRemediations(data, { referenceDate: today, confirmedFindingIds: ids });
    assert.equal(result.changesApplied, 0);
    assert.deepEqual(result.data.billsAndPayments, bills);
    assert.deepEqual(result.data.warrants, data.warrants);
  }
});

test('booking a pending bank row once, then reversing it, keeps cash and obligation state in agreement', async () => {
  const { syncFill } = await import('../../utils/lockedFields');
  const { planTransactionChanges, applyBalanceChanges } = await import('../../utils/transactionChanges');
  const { reconcileLinkedObligationsOnTxChange } = await import('../../utils/forecastModel');
  const { resolveEnableBankingBalance } = await import('../../utils/enableBankingMapper');
  const auth = { ...out, isPending: true, date: '2026-12-01', amount: -490 };
  const book = { ...out, date: '2026-12-02' };
  const bank = { ...cash, balance: 5000 };
  const balance = resolveEnableBankingBalance([{ balance_type: 'ITAV', balance_amount: { amount: '4510' } },
    { balance_type: 'ITBD', balance_amount: { amount: '5000' } }]);
  assert.equal(balance.amount, 5000);
  assert.deepEqual(planTransactionChanges([], [auth], [], [bank]).balanceChanges, {});
  const booked = syncFill(auth, book)!;
  assert.equal(booked.isPending, false);
  assert.equal(booked.date, book.date);
  assert.equal(syncFill(booked, book), undefined);
  const changes = planTransactionChanges([auth], [booked], [], [bank]);
  const [after] = applyBalanceChanges([bank], changes.balanceChanges);
  assert.equal(after.balance, 4500);
  const reconciled = (transactions: Transaction[], asOf: Date) => reconcileLinkedObligationsOnTxChange([bill], [], transactions, [], [bank], asOf).bills[0];
  assert.equal(reconciled([auth], today).linkedTransactionId, 'out');
  assert.equal(reconciled([booked], today).status, 'paid');
  const reversal: Transaction = { ...out, id: 'return', type: 'income', amount: 500, description: 'Payment returned', date: '2026-12-04' };
  const restored = applyBalanceChanges([after], planTransactionChanges([booked], [reversal], [], [after]).balanceChanges)[0];
  assert.equal(restored.balance, 5000);
  assert.equal(reconciled([booked, reversal], end).status, 'unpaid');
  const projection = forecastFromData({ ...empty, transactions: [{ ...booked, isReversed: true }, reversal], accounts: [restored] },
    [restored], [], [], parseLocalDate('2026-12-01'), end, convert);
  assert.equal(projection.days[0].total, 5000);
  assert.deepEqual(projection.events.map(e => e.amount), [-500, 500]);
});

test('editing the description retains the booked FX rate, native decimal split and leg dates', async () => {
  const { initialTxForm, planTransactionSave, withAutoLoanSplit } = await import('../../utils/transactionForm');
  const debt: Account = { ...cash, id: 'usd', type: 'Loan', currency: 'USD' };
  const from = { ...out, amount: -100, transferId: 'fx' };
  const to: Transaction = { ...out, id: 'loan-in', date: '2026-12-04', amount: 110, type: 'income', currency: 'USD',
    accountId: debt.id, transferId: 'fx', principalAmount: 65.42, interestAmount: 44.58, loanInstallmentNumber: 1 };
  const ctx = { accounts: [cash, debt], transactions: [from, to], merchantRules: {}, transactionRules: [] };
  const form = withAutoLoanSplit(initialTxForm({ edit: from }, ctx), ctx.accounts);
  const result = planTransactionSave({ ...form, description: 'Corrected description' }, from, ctx);
  assert.ok(result.ok);
  if (!result.ok) return;
  const incoming = result.toSave.find(t => t.id === to.id)!;
  assert.deepEqual([incoming.amount, incoming.principalAmount, incoming.interestAmount, incoming.date], [110, 65.42, 44.58, '2026-12-04']);
});

test('account detail reserves only the cash that actually moves within its 14-day window', async () => {
  const { computeOperatingAccountMetrics } = await import('../../utils/accountDetailModel');
  const metrics = computeOperatingAccountMetrics(cash, [cash], [{ ...out, date: '2027-01-15' }], {
    billsAndPayments: [bill], referenceDate: today,
  });
  assert.equal(metrics.realTodayBalance, 5000);
  assert.deepEqual(metrics.upcomingPayments, []);
  assert.equal(metrics.safeToSpend, 5000);
  assert.equal(metrics.lowestBalanceForecast, 5000);
});
