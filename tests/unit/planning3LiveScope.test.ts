import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../types';
import { forecastScopeAccounts } from '../../utils/forecastModel';

test('default forecast scope follows loaded accounts while an explicit empty scope stays empty', () => {
  const account: Account = { id: 'open', name: 'Synthetic account', type: 'Checking', currency: 'EUR', balance: 0, isPrimary: true };
  const closed: Account = { ...account, id: 'closed', status: 'closed' };
  const accounts = [closed, account];
  assert.deepEqual(forecastScopeAccounts([], undefined), []);
  assert.deepEqual(forecastScopeAccounts(accounts, undefined), [account]);
  assert.deepEqual(forecastScopeAccounts(accounts, []), []);
  assert.deepEqual(forecastScopeAccounts(accounts, ['closed', 'open']), [account]);
});
