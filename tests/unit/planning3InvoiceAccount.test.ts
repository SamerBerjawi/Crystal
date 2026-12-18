import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../types';
import { invoiceCashAccounts } from '../../utils/invoicesModel';

test('invoice cash accounts preserve native currency and exclude unavailable accounts', () => {
  const account = { id: 'eur', name: 'Euro checking', type: 'Checking', currency: 'EUR', balance: 0 } as Account;
  const accounts: Account[] = [
    account,
    { ...account, id: 'gbp', currency: 'GBP' },
    { ...account, id: 'closed', status: 'closed' },
    { ...account, id: 'card', type: 'Credit Card' },
  ];
  assert.deepEqual(invoiceCashAccounts(accounts, 'EUR'), [account]);
});
