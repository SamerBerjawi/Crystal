import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Invoice, Transaction } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';
import { buildOccurrences } from '../../utils/scheduleModel';

test('issued invoice projects uncovered cash and keeps its override after a due-date edit', () => {
  const account = { id: 'cash', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const invoice = { id: 'inv', type: 'invoice', direction: 'sent', status: 'sent', currency: 'EUR', total: 125.50,
    date: '2026-01-01', dueDate: '2026-02-01', paymentAccountId: 'cash', number: 'INV-1', entityName: 'Synthetic' } as Invoice;
  const payment = { id: 'receipt', linkedInvoiceId: 'inv', amount: 25.25, currency: 'EUR', date: '2026-01-15', accountId: 'cash', type: 'income' } as Transaction;
  const today = new Date(2026, 0, 20);
  const input = { recurring: [], overrides: [], bills: [], accounts: [account], transactions: [payment],
    invoices: [invoice], today, from: today, to: new Date(2026, 3, 1), includeSynthetic: false };
  const [event] = buildOccurrences(input);
  assert.equal(event?.amount, 100.25);
  assert.equal(event.allocatedAmount, 25.25);
  const [reopened] = buildOccurrences({ ...input, transactions: [{ ...payment, isReversed: true }] });
  assert.equal(reopened.amount, 125.50);
  const [suppressed] = buildOccurrences({ ...input, invoices: [{ ...invoice, dueDate: '2026-03-01' }],
    overrides: [{ recurringTransactionId: event.sourceId, originalDate: event.originalDate, suppressed: true }] });
  assert.equal(suppressed.status, 'skipped');
  assert.equal(suppressed.sourceValues?.date, '2026-03-01');
  const futurePayment = { ...payment, date: '2026-01-30' };
  const projection = forecastFromData({ ...input, transactions: [futurePayment] }, [account], [], [],
    today, input.to, amount => amount);
  assert.deepEqual(projection.events.map(event => [event.kind, event.amount]), [['ledger', 25.25], ['bill', 100.25]]);
  assert.deepEqual(buildOccurrences({ ...input, invoices: [{ ...invoice, status: 'draft' }] }), []);
});

test('installment links settle their own term and an undated balance stays outside forecast cash', () => {
  const account = { id: 'cash', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const invoice = { id: 'inv', type: 'invoice', direction: 'sent', status: 'sent', currency: 'EUR', total: 145,
    date: '2026-01-01', paymentAccountId: 'cash', number: 'INV-2', entityName: 'Synthetic',
    paymentTerms: [
      { id: 'a', label: 'Deposit', amount: 40, dueDate: '2026-02-01', status: 'pending', percentage: 0 },
      { id: 'b', label: 'Completion', amount: 80, dueDate: '2026-03-01', status: 'pending', percentage: 0, linkedTransactionId: 'receipt' },
    ],
  } as Invoice;
  const receipt = { id: 'receipt', amount: 25.25, currency: 'EUR', date: '2026-01-15', accountId: 'cash', type: 'income' } as Transaction;
  const today = new Date(2026, 0, 20);
  const input = { recurring: [], overrides: [], bills: [], accounts: [account], transactions: [receipt],
    invoices: [invoice], today, from: today, to: new Date(2026, 3, 1), includeSynthetic: false };
  assert.deepEqual(buildOccurrences(input).map(o => [o.date, o.amount]), [['2026-02-01', 40], ['2026-03-01', 54.75]]);
  const exposures = buildOccurrences({ ...input, includeUndatedReceivables: true }).filter(o => !o.date);
  assert.deepEqual(exposures.map(o => o.amount), [25]);
  const projection = forecastFromData(input, [account], [], [], today, input.to, amount => amount);
  assert.equal(projection.events.reduce((sum, event) => sum + event.amount, 0), 94.75);
});
