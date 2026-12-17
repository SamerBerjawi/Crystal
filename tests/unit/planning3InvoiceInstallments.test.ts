import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceInstallmentError } from '../../utils/invoicesModel';

test('invoice installments validate names, decimal amounts and the invoice total', () => {
  assert.equal(invoiceInstallmentError([
    { label: 'Deposit', amount: 40.25 },
    { label: 'Delivery', amount: 59.75 },
  ], 100), undefined);
  assert.match(invoiceInstallmentError([{ label: 'Too much', amount: 100.01 }], 100) ?? '', /exceed/);
  assert.match(invoiceInstallmentError([{ label: 'Invalid', amount: NaN }], 100) ?? '', /positive/);
  assert.match(invoiceInstallmentError([{ label: ' ', amount: 25 }], 100) ?? '', /name/);
});
