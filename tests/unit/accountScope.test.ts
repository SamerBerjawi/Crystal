import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../../types';
import { countsIn, ownedFraction } from '../../utils/accountScope';
import { calculateAccountTotals } from '../../utils';
import { ownershipShareOf } from '../../utils/accountForm';

const acc = (over: Partial<Account>) => ({ id: 'a', name: 'A', type: 'Savings', balance: 1000, currency: 'EUR', ...over }) as Account;

test('A45 each inclusion falls back to the old single switch until you set it', () => {
  assert.deepEqual(['netWorth', 'reports', 'forecast'].map(s => countsIn(acc({}), s as never)), [true, true, true]);
  assert.deepEqual(['netWorth', 'reports', 'forecast'].map(s => countsIn(acc({ includeInAnalytics: false }), s as never)), [false, false, false]);
  const split = acc({ includeInAnalytics: false, inNetWorth: true, inForecast: false });
  assert.deepEqual([countsIn(split, 'netWorth'), countsIn(split, 'reports'), countsIn(split, 'forecast')], [true, false, false]);
});

test('A46 your share scales net worth only; unset or out of range is all of it', () => {
  assert.deepEqual([ownedFraction(acc({})), ownedFraction(acc({ ownershipShare: 50 })), ownedFraction(acc({ ownershipShare: 0 })), ownedFraction(acc({ ownershipShare: 150 }))], [1, 0.5, 1, 1]);
  const totals = calculateAccountTotals([acc({ id: 'j', ownershipShare: 40 }), acc({ id: 'x', inNetWorth: false })]);
  assert.equal(totals.netWorth, 400);
  assert.deepEqual([ownershipShareOf(''), ownershipShareOf('100'), ownershipShareOf('33.333'), ownershipShareOf('abc')], [undefined, undefined, 33.33, undefined]);
});
