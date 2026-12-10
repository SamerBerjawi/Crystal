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

test('A48 a closed account with money left still counts in dashboard totals; one at zero does not', async () => {
  const { holdsMoney } = await import('../../utils/accountScope');
  const { computeGlobalAssetAndLiabilityGroups } = await import('../../utils/dashboardModel');
  assert.deepEqual([holdsMoney(acc({})), holdsMoney(acc({ status: 'closed', balance: 120 })), holdsMoney(acc({ status: 'closed', balance: 0 })), holdsMoney(acc({ status: 'closed', balance: -40 }))], [true, true, false, true]);
  const groups = computeGlobalAssetAndLiabilityGroups([acc({ id: 'o', balance: 1000 }), acc({ id: 'c', status: 'closed', balance: 120 }), acc({ id: 'z', status: 'closed', balance: 0 })], [], {});
  assert.equal(groups.globalTotalAssets, 1120);
});

test('A49 money set aside for goals sits in its account, up to the target and never more than the account holds', async () => {
  const { goalReservedCash } = await import('../../utils/accountsModel');
  const goal = (over: Record<string, unknown>) => ({ id: 'g', name: 'G', type: 'one-time', transactionType: 'expense', amount: 1000, currentAmount: 300, currency: 'EUR', ...over }) as never;
  const accounts = [acc({ id: 's', balance: 500 }), acc({ id: 'c', balance: 50 })];
  assert.equal(goalReservedCash(accounts, [
    goal({ destinationAccountId: 's' }),                       // 300
    goal({ paymentAccountId: 's', currentAmount: 2000, amount: 150 }), // capped at target 150
    goal({ destinationAccountId: 's', disabled: true }),        // off
    goal({ destinationAccountId: 's', isBucket: true }),        // group, counted through its goals
    goal({ destinationAccountId: 'c', currentAmount: 80 }),     // account holds only 50
    goal({ destinationAccountId: 'elsewhere' }),                // not one of these accounts
  ]), 500);
});

test('A50 money not available today: an unmatured fixed term or a notice account; a matured term is available', async () => {
  const { notAvailableToday } = await import('../../utils/accountScope');
  assert.deepEqual([
    notAvailableToday({}, '2026-12-10'),
    notAvailableToday({ maturityDate: '2027-03-01' }, '2026-12-10'),
    notAvailableToday({ maturityDate: '2026-12-01' }, '2026-12-10'),
    notAvailableToday({ noticeDays: 30 }, '2026-12-10'),
  ], [false, true, false, true]);
});

test('A51 only a closed account at zero can be archived', async () => {
  const { canArchive } = await import('../../utils/accountsModel');
  assert.deepEqual([
    canArchive(acc({ balance: 0 })),
    canArchive(acc({ status: 'closed', balance: 0 })),
    canArchive(acc({ status: 'closed', balance: 120 })),
    canArchive(acc({ status: 'closed', balance: 0, archivedOn: '2026-12-01' })),
  ], [false, true, false, false]);
});

test('A52 free to use: balance less goal money, skipping locked accounts, never below zero per account', async () => {
  const { freeToUseCash } = await import('../../utils/accountsModel');
  const goal = (over: Record<string, unknown>) => ({ id: 'g', name: 'G', type: 'one-time', transactionType: 'expense', amount: 1000, currentAmount: 300, currency: 'EUR', ...over }) as never;
  const accounts = [acc({ id: 'c', type: 'Checking', balance: 1000 }), acc({ id: 's', balance: 200 }), acc({ id: 't', balance: 5000, maturityDate: '2027-06-01' }), acc({ id: 'o', balance: -50 })];
  const goals = [goal({ destinationAccountId: 'c' }), goal({ destinationAccountId: 's', currentAmount: 900 })];
  // c: 1000-300 = 700; s: 200-200 (capped) = 0; t locked; o: overdrawn counts 0
  assert.equal(freeToUseCash(accounts, goals, '2026-12-10'), 700);
});

test('A53 dormant: an open account with transactions but none in a year; closed or empty ones are not', async () => {
  const { dormantSince } = await import('../../utils/accountScope');
  assert.deepEqual([
    dormantSince({}, ['2025-03-02', '2025-11-30T10:00:00'], '2026-12-10'),
    dormantSince({}, ['2025-12-11'], '2026-12-10'),
    dormantSince({}, [], '2026-12-10'),
    dormantSince({ status: 'closed' }, ['2024-01-01'], '2026-12-10'),
  ], ['2025-11-30', null, null, null]);
});

test('A54 transfer suggestion: only below zero, from the open same-currency cash account with the most free money, a few days early', async () => {
  const { transferSuggestion } = await import('../../utils/accountsModel');
  const target = acc({ id: 'c', type: 'Checking', balance: 100 });
  const accounts = [target, acc({ id: 's1', balance: 300 }), acc({ id: 's2', balance: 2000 }), acc({ id: 'usd', balance: 9000, currency: 'USD' }), acc({ id: 'x', balance: 9000, status: 'closed' }), acc({ id: 't', balance: 9000, noticeDays: 30 })];
  assert.equal(transferSuggestion(target, { value: 50, date: '2026-12-20' }, accounts, [], '2026-12-10'), null);
  const s = transferSuggestion(target, { value: -250.4, date: '2026-12-20' }, accounts, [], '2026-12-10');
  assert.deepEqual([s?.donor.id, s?.amount, s?.by], ['s2', 251, '2026-12-17']);
  assert.equal(transferSuggestion(target, { value: -250, date: '2026-12-11' }, accounts, [], '2026-12-10')?.by, '2026-12-10', 'never in the past');
  assert.equal(transferSuggestion(target, { value: -5000, date: '2026-12-20' }, accounts, [], '2026-12-10'), null, 'nobody can cover it');
});
