import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, Invoice } from '../../types';
import { forecastFromData, type ForecastData } from '../../utils/forecastModel';
import { buildCommitmentsRegister } from '../../utils/scheduleModel';

test('distant dated bills and issued receivables stay visible beyond the forecast horizon', () => {
  const account = { id: 'bank', name: 'Synthetic Bank', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const bill: BillPayment = { id: 'bill', status: 'unpaid', dueDate: '2031-02-01', accountId: account.id,
    description: 'Synthetic future bill', type: 'payment', amount: -80, currency: 'EUR' };
  const invoice = { id: 'invoice', number: 'INV-FUTURE', entityName: 'Synthetic client', type: 'invoice', direction: 'sent',
    status: 'sent', total: 145, currency: 'EUR', dueDate: '2031-03-01', paymentAccountId: account.id } as Invoice;
  const today = new Date(2026, 0, 20);
  const input = { recurring: [], overrides: [], bills: [bill], invoices: [invoice], accounts: [account], transactions: [],
    today, to: new Date(2027, 0, 20), includeSynthetic: false };
  assert.deepEqual(buildCommitmentsRegister(input).find(group => group.id === 'upcoming')?.items.map(({ occurrence }) => occurrence.date),
    ['2031-02-01', '2031-03-01']);
  assert.deepEqual(forecastFromData(input, [account], [], [], today, input.to, amount => amount).events, []);
});

test('only an explicit expected date puts an undated bill into cash flow, even under the all-overdue policy', () => {
  const account = { id: 'bank', name: 'Synthetic Bank', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const bill: BillPayment = { id: 'bill', status: 'unpaid', dueDate: '', accountId: account.id,
    description: 'Undated synthetic bill', type: 'payment', amount: -80, currency: 'EUR' };
  const today = new Date(2026, 0, 20);
  const input = { recurring: [], overrides: [], bills: [bill], accounts: [account], transactions: [] };
  const projection = (data: ForecastData) =>
    forecastFromData(data, [account], [], [], today, new Date(2027, 0, 20), amount => amount, undefined, { overduePolicy: 'all' });
  assert.deepEqual(projection(input).events, []);
  const override = { recurringTransactionId: bill.id, originalDate: '', date: '2026-02-01' };
  assert.deepEqual(projection({ ...input, overrides: [override] }).events.map(event => [event.date, event.amount]), [['2026-02-01', -80]]);
  const distant = { ...bill, dueDate: '2031-02-01' };
  assert.deepEqual(projection({ ...input, bills: [distant], overrides: [{ ...override, originalDate: distant.dueDate }] }).events.map(event => event.date), ['2026-02-01']);
});
