import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction, TransactionRule } from '../../types';
import type { DisplayTransaction } from '../../types';
import { setMainCurrency } from '../../utils';
import { computeLedgerSummaryTotals } from '../../utils/transactionsLedgerModel';
import { actualAnalyticsTransactions, collectReversedTransactionIds, economicLoanTransactions } from '../../utils/balanceEngine';
import { valuedAssetAt, valuationKnownAt } from '../../utils/accountPagesModel';
import { applyRules, evaluateRuleCondition } from '../../utils/rules';
import { buildRevert } from '../../utils/rulesModel';
import { syncFill, withEditLocks } from '../../utils/lockedFields';
import { transactionsAtBranch } from '../../utils/merchantModel';

/*
 * Accounts & Transactions 3.0, Phase 0 (AT-001): synthetic reproductions of the ACC/TXN audit register on the
 * current tree. Each case asserts the *required* invariant. `todo` marks a reproduced defect: it runs and reports
 * without failing the suite until the task named in the marker fixes it and removes the marker.
 */

setMainCurrency('EUR');
const tx = (over: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36).slice(2), accountId: 'chk', date: '2026-11-01', description: 'x', merchant: 'Shop', amount: -10,
  category: 'Groceries', type: 'expense', currency: 'EUR', ...over,
} as Transaction);
const row = (over: Partial<Transaction>) => tx(over) as unknown as DisplayTransaction;

test('TXN-01 split parent is counted once in ledger category totals (A38)', () => {
  const parent = row({ id: 'p', amount: -100, isSplitParent: true, category: 'Split' });
  const a = row({ id: 'c1', amount: -80, parentTransactionId: 'p', category: 'Groceries' });
  const b = row({ id: 'c2', amount: -20, parentTransactionId: 'p', category: 'Household' });
  const totals = computeLedgerSummaryTotals([parent, a, b]);
  assert.equal(totals.totalExpense, 100);
  const sum = totals.topCategories.reduce((s, [, v]) => s + v, 0);
  assert.equal(sum, 100, 'category totals must partition the 100, not add the parent on top');
});

test('TXN-01 flow totals already exclude split parents (baseline that must survive)', () => {
  const parent = row({ id: 'p', amount: -100, isSplitParent: true });
  const a = row({ id: 'c1', amount: -80, parentTransactionId: 'p' });
  const b = row({ id: 'c2', amount: -20, parentTransactionId: 'p' });
  assert.equal(computeLedgerSummaryTotals([parent, a, b]).totalExpense, 100);
});

test('TXN-02 ledger summary separates pending, future and balance corrections from booked flow (A23, A09)', () => {
  const booked = row({ amount: -50 });
  const pending = row({ amount: -30, isPending: true });
  const correction = row({ amount: -7, isBalanceAdjustment: true });
  const ahead = row({ amount: -4, date: '2027-02-01' });
  const totals = computeLedgerSummaryTotals([booked, pending, correction, ahead], '2026-12-09');
  assert.equal(totals.totalExpense, 50);
  assert.deepEqual([totals.pending, totals.corrections, totals.future], [-30, -7, -4]);
  assert.deepEqual(totals.topCategories, [['Groceries', 50]]);
});

test('TXN-02 canonical actual analytics already exclude pending and future rows', () => {
  const rows = [tx({ id: 'b', amount: -50 }), tx({ id: 'p', amount: -30, isPending: true }), tx({ id: 'f', amount: -20, date: '2027-01-01' })];
  assert.deepEqual(actualAnalyticsTransactions(rows, '2026-12-09').map(r => r.id), ['b']);
});

test('TXN-10 an unrelated equal-amount refund is not auto-paired as a reversal (A49)', () => {
  const purchase = tx({ id: 'buy', merchant: 'Shop A', description: 'Shop A', amount: -42 });
  const refund = tx({ id: 'ret', merchant: 'Shop B', description: 'Return Shop B', amount: 42, type: 'income', date: '2026-11-05' });
  assert.equal(collectReversedTransactionIds([purchase, refund]).size, 0, 'a different merchant needs review, not a confirmed match');
});

test('A78 mortgage economic view: cash -1650, principal 1149 to debt, interest 501 expense (prior fix kept)', () => {
  const accounts = [{ id: 'chk', name: 'chk', type: 'Checking', balance: 0, currency: 'EUR' }, { id: 'mtg', name: 'mtg', type: 'Loan', balance: -100000, currency: 'EUR' }] as Account[];
  const cash = tx({ id: 'c', amount: -1650, transferId: 'x1', category: 'Transfer' });
  const loan = tx({ id: 'l', accountId: 'mtg', amount: 1650, type: 'income', transferId: 'x1', principalAmount: 1149, interestAmount: 501 });
  const economic = economicLoanTransactions([cash, loan], accounts);
  assert.equal(economic.length, 1);
  assert.equal(economic[0].amount, -501);
});

test('ACC-04 no valuation history and no purchase price: today\'s value stands in, marked as not known (AT-601)', () => {
  const asset = { balance: 430000, priceHistory: [] };
  assert.equal(valuedAssetAt(asset, '2024-01-31'), 430000, 'kept so net worth does not jump');
  assert.equal(valuationKnownAt(asset, '2024-01-31'), false);
  assert.equal(valuationKnownAt({ ...asset, purchaseDate: '2025-01-01' }, '2024-01-31'), true, 'before purchase: outside ownership, known zero');
  assert.equal(valuationKnownAt({ priceHistory: [{ date: '2025-01-01', price: 375000 }] }, '2025-06-01'), true);
});

test('A86 latest dated valuation wins for a date after it (baseline)', () => {
  const account = { balance: 430000, priceHistory: [{ date: '2026-06-01', price: 430000 }, { date: '2025-01-01', price: 375000 }] };
  assert.equal(valuedAssetAt(account, '2026-12-01'), 430000);
  assert.equal(valuedAssetAt(account, '2025-06-01'), 375000);
});

test('TXN-04 undoing a rule run keeps a later manual category edit (A65)', () => {
  const run = { id: 'r', batchId: 'r', timestamp: '2026-11-01T00:00:00Z', ruleName: 'Rules run',
    transactions: [{ id: 't', originalCategory: 'Other', originalMerchant: 'Shop', originalDescription: 'x', originalAssetId: '', applied: { category: 'Groceries' } }] };
  // The rule set Groceries; the user later changed it to Dining by hand.
  const current = [tx({ id: 't', category: 'Dining' })];
  const { payload, protectedFields } = buildRevert(run, current, '2026-11-02T00:00:00Z');
  assert.equal(payload.length, 0);
  assert.deepEqual(protectedFields, [{ id: 't', field: 'category' }]);
  // Untouched since the run: reverted.
  assert.equal(buildRevert(run, [tx({ id: 't', category: 'Groceries' })], 'x').payload[0].category, 'Other');
});

test('TXN-05 a EUR amount rule does not match a USD transaction of the same number (A59)', { todo: 'AT-701' }, () => {
  const usd = { amount: -12, currency: 'USD' } as unknown as Parameters<typeof evaluateRuleCondition>[0];
  assert.equal(evaluateRuleCondition(usd, { field: 'amount', operator: 'equals', value: '12', currency: 'EUR' } as never), false);
});

test('TX-002 / A58 malformed amount rejected, decimal comma exact (prior fix kept)', () => {
  const cond = (value: string) => ({ field: 'amount', operator: 'equals', value } as never);
  assert.equal(evaluateRuleCondition({ amount: -12 }, cond('12xyz')), false);
  assert.equal(evaluateRuleCondition({ amount: -12.5 }, cond('12,50')), true);
  assert.equal(evaluateRuleCondition({ amount: -12 }, cond('12,50')), false);
});

test('TXN-06 keyword rule that renames to an Always-file merchant: documented, deterministic outcome (A61)', () => {
  const rules: TransactionRule[] = [
    { id: 'always-shop-a', name: 'A', kind: 'always', isActive: true, conditions: [{ field: 'merchant', operator: 'is_merchant', value: 'shop a' }], actions: [{ field: 'category', value: 'Groceries' }] },
    { id: 'always-shop-b', name: 'B', kind: 'always', isActive: true, conditions: [{ field: 'merchant', operator: 'is_merchant', value: 'shop b' }], actions: [{ field: 'category', value: 'Dining' }] },
    { id: 'kw', name: 'kw', isActive: true, priority: 1, conditions: [{ field: 'description', operator: 'contains', value: 'card 123' }], actions: [{ field: 'merchant', value: 'Shop B' }] },
  ] as TransactionRule[];
  const base = { description: 'card 123', merchant: '', category: '', amount: -5, type: 'expense' };
  // No original filing: destination filing applies (current D-105 behaviour).
  assert.equal(applyRules(base, rules).category, 'Dining');
  // Original filing matched first: destination filing is skipped today. Recorded, not changed without approval (D-AT-05).
  assert.equal(applyRules({ ...base, merchant: 'Shop A' }, rules).category, 'Groceries');
});

test('TXN-07 pathological regex is bounded (A62)', { todo: 'AT-701' }, () => {
  const start = Date.now();
  evaluateRuleCondition({ description: `${'a'.repeat(24)}!` }, { field: 'description', operator: 'matches', value: '^(a+)+$' } as never);
  assert.ok(Date.now() - start < 50, 'catastrophic backtracking must be refused or time-boxed');
});

// TXN-09 (A20): a booked row whose provider id differs from its pending row is matched inside useEnableBankingSync
// (id, then account+sureId; the fingerprint fallback is skipped for provider-identified rows), so it imports as a
// second row. Not reachable as a pure function yet; AT-203 extracts the matcher and adds the fixture.

test('A21 pending 100 booked 95 with the same identity: one row at 95 (baseline)', () => {
  const pending = tx({ id: 'p1', isPending: true, amount: -100 });
  const settled = syncFill(pending, { ...pending, isPending: false, amount: -95 });
  assert.equal(settled?.amount, -95);
  assert.equal(settled?.isPending, false);
});

test('A26/A28 edited or cleared merchant on a synced row stays locked; sync fills only empty unlocked fields (baseline)', () => {
  const synced = tx({ id: 's', merchant: 'Bank Name', description: 'Bank text', importId: 'enable-banking-c1' });
  const cleared = withEditLocks(synced, { ...synced, merchant: '' });
  assert.deepEqual(cleared.lockedFields, ['merchant']);
  assert.equal(syncFill(cleared as Transaction, { ...synced, merchant: 'Bank Name' }), undefined);
});

test('A27 editing category or amount on a synced row locks it', () => {
  const synced = tx({ id: 's', importId: 'enable-banking-c1' });
  const edited = withEditLocks(synced, { ...synced, category: 'Dining', amount: -9 });
  assert.ok(edited.lockedFields?.includes('category' as never));
});

test('TXN-13 / A69 branch stamping skips any record with location evidence (prior TX-004 fix kept)', () => {
  const paris = tx({ id: 'paris', merchant: 'Cafe', city: 'Paris', latitude: 48.85, longitude: 2.35 });
  const bare = tx({ id: 'bare', merchant: 'Cafe' });
  const stamped = transactionsAtBranch([paris, bare], 'cafe', 'Cafe', { label: 'Brussels', city: 'Brussels', latitude: 50.85, longitude: 4.35 } as never);
  assert.deepEqual(stamped.map(t => t.id), ['bare']);
});

test('TXN-13 / A70 stamped branch is labelled inferred, not proof of location', { todo: 'AT-707' }, () => {
  const stamped = transactionsAtBranch([tx({ id: 'bare', merchant: 'Cafe' })], 'cafe', 'Cafe', { label: 'Brussels', city: 'Brussels' } as never);
  assert.equal((stamped[0] as Transaction & { locationSource?: string }).locationSource, 'inferred');
});
