import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { DEFAULT_MATCHER_CONFIG } from '../../utils/matcherConfig';
import {
  buildTransferPairUpdates,
  findTransferSuggestions,
  resolveManualTransferPair,
} from '../../utils/transferMatcher';
import { buildDisplayTransactions } from '../../utils/transactionsLedgerModel';
import { setMainCurrency, updateConversionRates } from '../../utils';

const acc = (id: string, name: string, currency: Account['currency'] = 'EUR'): Account =>
  ({ id, name, type: 'Checking', balance: 1000, currency }) as Account;

const tx = (id: string, accountId: string, over: Partial<Transaction> = {}): Transaction =>
  ({
    id,
    accountId,
    date: '2026-11-18',
    description: 'Payment',
    merchant: 'Payment',
    amount: -100,
    category: 'Uncategorized',
    type: 'expense',
    currency: 'EUR',
    ...over,
  }) as Transaction;

const NOW = new Date('2026-11-18T12:00:00');

test('findTransferSuggestions matches 100 EUR expense on Account A with 100 EUR income on Account B', () => {
  const accounts = [acc('a', 'Account A'), acc('b', 'Account B')];
  const exp = tx('e1', 'a', { amount: -100, type: 'expense', needsReview: true });
  const inc = tx('i1', 'b', { amount: 100, type: 'income', needsReview: true });

  const suggestions = findTransferSuggestions([exp, inc], DEFAULT_MATCHER_CONFIG, [], NOW);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].expenseTx.id, 'e1');
  assert.equal(suggestions[0].incomeTx.id, 'i1');
  assert.equal(suggestions[0].matchScore, 92); // exact same-day same-currency exact-amount boost
  assert.equal(suggestions[0].isExactSameDay, true);

  const updates = buildTransferPairUpdates(exp, inc, accounts, 'xfer-1');
  assert.equal(updates[0].transferId, 'xfer-1');
  assert.equal(updates[1].transferId, 'xfer-1');
  assert.equal(updates[0].category, 'Transfer');
  assert.equal(updates[1].category, 'Transfer');
  assert.equal(updates[0].description, 'Transfer to Account B');
  assert.equal(updates[1].description, 'Transfer from Account A');
  assert.equal(updates[0].needsReview, false);
  assert.equal(updates[1].needsReview, false);

  const accountMap = Object.fromEntries(accounts.map(a => [a.id, a]));
  const display = buildDisplayTransactions(updates, accountMap, accounts);
  assert.equal(display.length, 1);
  assert.equal(display[0].isTransfer, true);
  assert.equal(display[0].fromAccountId, 'a');
  assert.equal(display[0].toAccountId, 'b');
});

test('findTransferSuggestions matches same-currency pairs even when main currency lacks a conversion rate', () => {
  setMainCurrency('USD');
  updateConversionRates({});
  try {
    const exp = tx('e1', 'a', { amount: -100, type: 'expense', currency: 'EUR' });
    const inc = tx('i1', 'b', { amount: 100, type: 'income', currency: 'EUR' });
    const suggestions = findTransferSuggestions([exp, inc], DEFAULT_MATCHER_CONFIG, [], NOW);
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].matchScore, 92);
  } finally {
    setMainCurrency('EUR');
    updateConversionRates({});
  }
});

test('findTransferSuggestions assigns highest-scoring pair first so weaker matches do not steal legs', () => {
  const weakExp = tx('e-weak', 'a', { date: '2026-11-15', amount: -104, type: 'expense' });
  const exactExp = tx('e-exact', 'a', { date: '2026-11-18', amount: -100, type: 'expense' });
  const inc = tx('i-100', 'b', { date: '2026-11-18', amount: 100, type: 'income' });

  const suggestions = findTransferSuggestions([weakExp, exactExp, inc], DEFAULT_MATCHER_CONFIG, [], NOW);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].expenseTx.id, 'e-exact');
  assert.equal(suggestions[0].incomeTx.id, 'i-100');
});

test('findTransferSuggestions skips split parents, combined parents, balance adjustments, and ignored pairs', () => {
  const splitParent = tx('sp', 'a', { amount: -100, type: 'expense', isSplitParent: true });
  const adj = tx('adj', 'a', { amount: -100, type: 'expense', isBalanceAdjustment: true });
  const realExp = tx('e1', 'a', { amount: -100, type: 'expense' });
  const inc = tx('i1', 'b', { amount: 100, type: 'income' });

  assert.equal(findTransferSuggestions([splitParent, adj, inc], DEFAULT_MATCHER_CONFIG, [], NOW).length, 0);
  assert.equal(findTransferSuggestions([realExp, inc], DEFAULT_MATCHER_CONFIG, ['e1|i1'], NOW).length, 0);
});

test('resolveManualTransferPair requires one expense and one income on two different accounts', () => {
  const expA = tx('e1', 'a', { amount: -100, type: 'expense' });
  const incB = tx('i1', 'b', { amount: 100, type: 'income' });
  const incA = tx('i2', 'a', { amount: 100, type: 'income' });
  const expB = tx('e2', 'b', { amount: -100, type: 'expense' });

  assert.equal(resolveManualTransferPair([expA, incB])?.expenseTx.id, 'e1');
  assert.equal(resolveManualTransferPair([expA, incA]), null);
  assert.equal(resolveManualTransferPair([expA, expB]), null);
  assert.equal(resolveManualTransferPair([{ ...expA, transferId: 'xfer-old' }, incB]), null);
  assert.equal(resolveManualTransferPair([{ ...expA, isPending: true }, incB]), null);
  assert.equal(resolveManualTransferPair([{ ...expA, isReversed: true }, incB]), null);
});

test('findTransferSuggestions matches account IBAN/name across merchant+description, excludes pending/split children, and keeps memo in notes', () => {
  const checking = { ...acc('chk', 'Checking'), accountNumber: 'BE68 5390 0754 5816', last4: '5816' };
  const savings = { ...acc('sav', 'Savings'), accountNumber: 'BE12 3456 7890 4732', last4: '4732' };
  const exp = tx('e1', 'chk', {
    amount: -50,
    type: 'expense',
    merchant: 'Samer Berjawi',
    description: 'BE12345678904732 Monthly save',
  });
  const inc = tx('i1', 'sav', {
    amount: 50,
    type: 'income',
    merchant: 'Samer Berjawi',
    description: 'From 5816',
  });
  const pending = tx('p1', 'chk', { amount: -50, type: 'expense', isPending: true });
  const splitChild = tx('c1', 'chk', { amount: -50, type: 'expense', parentTransactionId: 'parent-1' });

  assert.equal(findTransferSuggestions([pending, splitChild, inc], DEFAULT_MATCHER_CONFIG, [], NOW, { accounts: [checking, savings] }).length, 0);

  const matches = findTransferSuggestions([exp, inc], DEFAULT_MATCHER_CONFIG, [], NOW, { accounts: [checking, savings] });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].hasAccountMatch, true);
  assert.equal(matches[0].isExactSameDay, true);
  assert.ok(matches[0].matchScore >= 92);

  // Direction never flips backwards even if description mentions own account name
  const trickyExp = { ...exp, description: 'Transfer to Checking BE12345678904732' };
  const [uExp, uInc] = buildTransferPairUpdates(trickyExp, inc, [checking, savings], 'xfer-99');
  assert.equal(uExp.description, 'Transfer to Savings');
  assert.equal(uInc.description, 'Transfer from Checking');
  assert.equal(uExp.notes, 'Transfer to Checking BE12345678904732');
  assert.equal(uInc.notes, 'From 5816');
});

test('findTransferSuggestions handles unlinked Transfer-categorized legs and rejects large same-currency variance', () => {
  const unlinkedOut = tx('t1', 'a', { amount: -50, type: 'expense', category: 'Transfer', transferId: undefined });
  const unlinkedIn = tx('t2', 'b', { amount: 50, type: 'income', category: 'Transfer', transferId: undefined });
  assert.equal(findTransferSuggestions([unlinkedOut, unlinkedIn], DEFAULT_MATCHER_CONFIG, [], NOW).length, 1);

  // 500 EUR vs 545 EUR (9% diff) should NOT match same-currency pairs under default 2% tolerance
  const bigOut = tx('b1', 'a', { amount: -500, type: 'expense' });
  const bigIn = tx('b2', 'b', { amount: 545, type: 'income' });
  assert.equal(findTransferSuggestions([bigOut, bigIn], DEFAULT_MATCHER_CONFIG, [], NOW).length, 0);
});
