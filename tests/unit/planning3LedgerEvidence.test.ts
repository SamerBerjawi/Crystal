import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { forecastFromData } from '../../utils/forecastModel';

test('future booked movements retain exact ledger evidence for one row or a transfer pair', () => {
  const account: Account = { id: 'a', name: 'Cash A', type: 'Checking', currency: 'EUR', balance: 100 };
  const other: Account = { ...account, id: 'b' };
  const base: Transaction = { id: 'receipt', accountId: 'a', description: 'Income', category: 'Other',
    date: '2026-12-11', type: 'income', amount: 40, currency: 'EUR' };
  const transfer = [{ ...base, transferId: 'pair', id: 'out', type: 'expense' as const, amount: -20 },
    { ...base, transferId: 'pair', id: 'in', accountId: 'b', amount: 20 }];
  const projection = forecastFromData({ accounts: [account, other], recurring: [], overrides: [], bills: [],
    transactions: [base, ...transfer] }, [account], [], [],
  new Date(2026, 11, 10), new Date(2026, 11, 12), amount => amount);
  assert.deepEqual(projection.events.find(event => event.key === 'ledger|receipt')?.ledgerTransactionIds, ['receipt']);
  assert.deepEqual(new Set(projection.events.find(event => event.key === 'ledger|pair')?.ledgerTransactionIds), new Set(['out', 'in']));
});
