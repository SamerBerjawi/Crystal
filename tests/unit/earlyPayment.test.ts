import test from 'node:test';
import assert from 'node:assert/strict';
import { Account, ScheduledPayment, Transaction } from '../../types';
import { generateAmortizationSchedule } from '../../utils';
import { buildLoanPaymentTransfers, withExtraPrincipal } from '../../utils/scheduleModel';

const loan = { id: 'l', name: 'Loan', type: 'Loan', currency: 'EUR', balance: -200000, principalAmount: 200000, interestRate: 3, duration: 240, loanStartDate: '2040-01-01', monthlyPayment: 1109 } as Account;

test('extra principal counts once in the schedule', () => {
  const base = generateAmortizationSchedule(loan, [], {});
  const extra = generateAmortizationSchedule(loan, [], withExtraPrincipal({}, 2, 1000));
  assert.equal(extra[1].totalPayment, base[1].totalPayment + 1000);
  assert.equal(extra[1].interest, base[1].interest);
  assert.equal(extra[1].outstandingBalance, base[1].outstandingBalance - 1000);
});

test('it keeps an edited payment and replaces a deferral', () => {
  const edited: Record<number, Partial<ScheduledPayment>> = { 2: { totalPayment: 1500 }, 3: { status: 'Deferred', totalPayment: 0, principal: 0, interest: 0 } };
  assert.deepEqual(withExtraPrincipal(edited, 2, 100)[2], { totalPayment: 1500, extraPrincipal: 100 });
  assert.deepEqual(withExtraPrincipal(edited, 3, 100)[3], { extraPrincipal: 100 });
  assert.deepEqual(withExtraPrincipal(edited, 4, 100)[2], edited[2]);
  assert.deepEqual(withExtraPrincipal({ 2: { principal: 1600, totalPayment: 2100, extraPrincipal: 1000 } }, 2, 500)[2], { extraPrincipal: 500 });
});

test('multi-month early payment marks selected future months as Paid without extra amount', () => {
  const zeroLoan = {
    id: 'l-zero',
    name: '0% Loan',
    type: 'Loan',
    currency: 'EUR',
    balance: -7500,
    principalAmount: 13500,
    interestRate: 0,
    duration: 27,
    loanStartDate: '2025-12-01',
    monthlyPayment: 500,
    linkedAccountId: 'checking',
  } as Account;
  const checking = { id: 'checking', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 5000 } as Account;
  const today = new Date('2026-12-31T00:00:00');
  const base = generateAmortizationSchedule(zeroLoan, [], {}, today);

  // User picks #13 (Jan 2027) and #27 (last month) and records both on 2026-12-31.
  const jan2027 = base.find(p => p.paymentNumber === 13)!;
  const lastMonth = base.find(p => p.paymentNumber === 27)!;
  let seq = 0;
  const legs = buildLoanPaymentTransfers({
    account: zeroLoan,
    linkedAccount: checking,
    paymentDate: '2026-12-31',
    makeTransferId: () => `xfer-${++seq}`,
    items: [
      { payment: jan2027, description: 'Early Payment #13 (Jan 2027)' },
      { payment: lastMonth, description: 'Early Payment #27 (last)' },
    ],
  });

  // Two separate transfer pairs (4 legs), each linked to its own installment number.
  assert.equal(legs.length, 4);
  const txs: Transaction[] = legs.map((leg, idx) => ({ ...leg, id: `tx-${idx}` }));
  const updated = generateAmortizationSchedule(zeroLoan, txs, {}, today);

  assert.equal(updated.find(p => p.paymentNumber === 13)?.status, 'Paid');
  assert.equal(updated.find(p => p.paymentNumber === 14)?.status, 'Upcoming');
  assert.equal(updated.find(p => p.paymentNumber === 27)?.status, 'Paid');
  assert.equal(updated.find(p => p.paymentNumber === 13)?.totalPayment, 500);
  assert.equal(updated.find(p => p.paymentNumber === 27)?.totalPayment, 500);
});

test('multi-month early payment for lending creates expense on cash account and income on lending account', () => {
  const lending = {
    id: 'lend-1',
    name: 'Friend Loan',
    type: 'Lending',
    currency: 'EUR',
    balance: 1000,
    principalAmount: 1000,
    interestRate: 0,
    duration: 2,
    loanStartDate: '2026-12-01',
    monthlyPayment: 500,
    linkedAccountId: 'checking',
  } as Account;
  const checking = { id: 'checking', name: 'Checking', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const base = generateAmortizationSchedule(lending, [], {}, new Date('2026-12-31T00:00:00'));

  const legs = buildLoanPaymentTransfers({
    account: lending,
    linkedAccount: checking,
    paymentDate: '2026-12-31',
    makeTransferId: () => 'xfer-1',
    items: [{ payment: base[0], description: 'Early Repayment #1' }],
  });

  assert.equal(legs.length, 2);
  const lendingLeg = legs.find(l => l.accountId === 'lend-1')!;
  const cashLeg = legs.find(l => l.accountId === 'checking')!;
  assert.equal(lendingLeg.type, 'expense');
  assert.equal(lendingLeg.amount, -500);
  assert.equal(lendingLeg.loanInstallmentNumber, 1);
  assert.equal(cashLeg.type, 'income');
  assert.equal(cashLeg.amount, 500);
  assert.equal(cashLeg.loanInstallmentNumber, undefined);
});
