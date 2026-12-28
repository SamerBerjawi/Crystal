import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../types';
import {
  buildVoucherTopUpTransaction,
  computeVoucherTopUpTotal,
  defaultVoucherConfig,
  formatVoucherTopUpDescription,
} from '../../utils/mealVoucher';

const pluxeeAccount: Account = {
  id: 'mv-1',
  name: 'Pluxee',
  type: 'Other Assets',
  otherSubType: 'Meal Voucher',
  financialInstitution: 'Pluxee',
  balance: 42.5,
  currency: 'EUR',
};

test('formatVoucherTopUpDescription formats whole and decimal values cleanly', () => {
  assert.equal(formatVoucherTopUpDescription(8, 22, 'EUR'), '€8 x 22 vouchers');
  assert.equal(formatVoucherTopUpDescription(8, 1, 'EUR'), '€8 x 1 voucher');
  assert.equal(formatVoucherTopUpDescription(7.5, 20, 'EUR'), '€7.50 x 20 vouchers');
});

test('computeVoucherTopUpTotal uses safe decimal multiplication', () => {
  assert.equal(computeVoucherTopUpTotal(8, 22), 176);
  assert.equal(computeVoucherTopUpTotal(7.1, 3), 21.3);
  assert.equal(computeVoucherTopUpTotal(0, 22), 0);
  assert.equal(computeVoucherTopUpTotal(8, -1), 0);
});

test('buildVoucherTopUpTransaction builds an income transaction with auto description', () => {
  const tx = buildVoucherTopUpTransaction(pluxeeAccount, {
    voucherValue: 8,
    count: 22,
    date: '2026-12-28',
    merchant: 'Pluxee',
    category: 'Meal Vouchers',
    notes: 'December allowance',
  });
  assert.equal(tx.accountId, 'mv-1');
  assert.equal(tx.type, 'income');
  assert.equal(tx.amount, 176);
  assert.equal(tx.currency, 'EUR');
  assert.equal(tx.description, '€8 x 22 vouchers');
  assert.equal(tx.merchant, 'Pluxee');
  assert.equal(tx.category, 'Meal Vouchers');
  assert.equal(tx.notes, 'December allowance');
});

test('defaultVoucherConfig prefers saved config and falls back sensibly', () => {
  const initial = defaultVoucherConfig(pluxeeAccount, ['Salary', 'Meal Vouchers']);
  assert.equal(initial.merchant, 'Pluxee');
  assert.equal(initial.voucherValue, 8);
  assert.equal(initial.vouchersPerMonth, 20);
  assert.equal(initial.category, 'Meal Vouchers');

  const withSaved = defaultVoucherConfig({
    ...pluxeeAccount,
    mealVoucherConfig: { merchant: 'My Employer', voucherValue: 8, vouchersPerMonth: 22, category: 'Benefits', notes: 'Monthly' },
  }, ['Salary']);
  assert.equal(withSaved.merchant, 'My Employer');
  assert.equal(withSaved.vouchersPerMonth, 22);
  assert.equal(withSaved.category, 'Benefits');
  assert.equal(withSaved.notes, 'Monthly');
});
