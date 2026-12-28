import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction, TransactionRule } from '../../types';
import { duplicateRule, findRuleConflicts, testRulePriority } from '../../utils/rulesDiagnostics';
import { buildMerchantMergePayload, findInconsistentMerchants, merchantSpendRefundSplit } from '../../utils/merchantDiagnostics';

const rule = (over: Partial<TransactionRule>): TransactionRule => ({
  id: 'r1',
  name: 'Rule 1',
  isActive: true,
  conditionLogic: 'AND',
  conditions: [{ field: 'merchant', operator: 'contains', value: 'delhaize' }],
  actions: [{ field: 'category', value: 'Groceries' }],
  ...over,
});

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 't1',
  accountId: 'a1',
  date: '2026-12-10',
  description: 'Delhaize Flagey',
  merchant: 'Delhaize',
  amount: -40,
  category: 'Groceries',
  type: 'expense',
  currency: 'EUR',
  ...over,
});

test('findRuleConflicts detects active rules targeting the same term with different categories', () => {
  const conflicts = findRuleConflicts([
    rule({ id: 'r1', name: 'A', actions: [{ field: 'category', value: 'Groceries' }] }),
    rule({ id: 'r2', name: 'B', actions: [{ field: 'category', value: 'Dining' }] }),
    rule({ id: 'r3', name: 'C', isActive: false, actions: [{ field: 'category', value: 'Other' }] }),
  ]);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].categories, ['Groceries', 'Dining']);
});

test('testRulePriority returns winning rule and duplicateRule creates an ordinary copy', () => {
  const r = rule({ id: 'r1', name: 'Groceries rule', kind: 'always' });
  const hit = testRulePriority('Delhaize', [r]);
  assert.equal(hit?.result.category, 'Groceries');
  assert.equal(hit?.filingRule?.id, 'r1');

  const copy = duplicateRule(r, 'r-copy');
  assert.equal(copy.id, 'r-copy');
  assert.equal(copy.kind, undefined);
  assert.equal(copy.name, 'Groceries rule (copy)');
});

test('findInconsistentMerchants ignores pending, corrections, and uncategorized rows', () => {
  const map = findInconsistentMerchants([
    tx({ id: '1', merchant: 'Delhaize', category: 'Groceries' }),
    tx({ id: '2', merchant: 'Delhaize', category: 'Household' }),
    tx({ id: '3', merchant: 'Delhaize', category: 'Dining', isPending: true }),
    tx({ id: '4', merchant: 'Colruyt', category: 'Groceries' }),
    tx({ id: '5', merchant: 'Colruyt', category: 'Uncategorized' }),
  ]);
  assert.deepEqual(map.get('delhaize'), ['Groceries', 'Household']);
  assert.equal(map.has('colruyt'), false);
});

test('merchantSpendRefundSplit and buildMerchantMergePayload compute accurately', () => {
  const rows = [
    tx({ id: '1', merchant: 'Amazon', amount: -50 }),
    tx({ id: '2', merchant: 'Amazon', amount: -30 }),
    tx({ id: '3', merchant: 'Amazon', amount: 20, type: 'income' }),
    tx({ id: '4', merchant: 'AMZN Mktp', amount: -15 }),
  ];
  const split = merchantSpendRefundSplit(rows, 'amazon', v => v);
  assert.equal(split.spendTotal, 80);
  assert.equal(split.avgSpend, 40);
  assert.equal(split.refundTotal, 20);
  assert.equal(split.avgRefund, 20);

  const merged = buildMerchantMergePayload(rows, 'amzn mktp', 'Amazon');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].merchant, 'Amazon');
});
