import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Invoice, Transaction } from '../../types';
import { changeInvoiceTermPayment } from '../../utils/invoicesModel';
import { buildOccurrences } from '../../utils/scheduleModel';

test('matching a second installment receipt consumes it exactly once and unlink restores the uncovered amount', () => {
  const account = { id: 'cash', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const invoice = { id: 'invoice', number: 'INV-QA', entityName: 'Synthetic', type: 'invoice', direction: 'sent',
    status: 'sent', total: 180, currency: 'EUR', paymentAccountId: 'cash',
    paymentTerms: [
      { id: 'a', label: 'First', amount: 80, dueDate: '2026-02-01', status: 'pending', percentage: 0 },
      { id: 'b', label: 'Second', amount: 100, dueDate: '2026-03-01', status: 'pending', percentage: 0, linkedTransactionId: 'p40' },
    ] } as Invoice;
  const payments = [40,35].map(amount => ({
    id: 'p'+amount, type: 'income', currency: 'EUR', accountId: 'cash', amount, date: '2026-01-19',
  } as Transaction));
  const today = new Date(2026, 0, 20);
  const occurrences = (source: Invoice) => buildOccurrences({
    recurring: [], overrides: [], bills: [], accounts: [account], transactions: payments, invoices: [source],
    from: today, today, to: new Date(2026, 3, 1), includeSynthetic: false,
  }).map(event => event.amount);
  const matched = changeInvoiceTermPayment(invoice, 'b', 'p35', 'match');
  assert.deepEqual(occurrences(matched), [80,25]);
  const unlinked = changeInvoiceTermPayment(matched, 'b', 'p35', 'unlink');
  assert.deepEqual(occurrences(unlinked), [80,60]);
  assert.equal(invoice.paymentTerms?.[1].linkedTransactionId, 'p40');
  assert.equal(payments.length,2);
});
