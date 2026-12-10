import test from 'node:test';
import assert from 'node:assert/strict';
import { alwaysFileRule, evaluateRuleCondition, filingFor, safePattern } from '../../utils/rules';
import { saveMerchant } from '../../utils/merchantModel';
import { computeSpendTrends } from '../../utils/merchantTrends';
import { setMainCurrency } from '../../utils';
import { findRuleProblem, sentenceText } from '../../utils/rulesModel';

/* A&T 3.0 Phase 7 (AT-701): currency-aware amounts and safe patterns. A59/A62/A70 also in at3Baseline. */

test('A59 an older amount rule without a currency still matches any currency, and says so', () => {
  const usd = { amount: -12, currency: 'USD' };
  assert.equal(evaluateRuleCondition(usd, { field: 'amount', operator: 'equals', value: '12' }), true);
  assert.equal(evaluateRuleCondition(usd, { field: 'amount', operator: 'equals', value: '12', currency: 'USD' }), true);
  const rule = { id: 'r', name: 'r', isActive: true, conditions: [{ field: 'amount', operator: 'greater_than', value: '50' }], actions: [{ field: 'category', value: 'Big' }] } as never;
  assert.match(sentenceText(rule), /50 \(any currency\)/);
});

test('A62 ordinary patterns work; ones that can backtrack without end are refused, and the editor explains', () => {
  assert.ok(safePattern('^amzn mktp .*\\d{3}$'));
  assert.equal(evaluateRuleCondition({ description: 'AMZN Mktp DE 123' }, { field: 'description', operator: 'matches', value: '^amzn mktp .*\\d{3}$' }), true);
  for (const bad of ['(a+)+$', '(x*)*y', '(a|aa)+b', '(\\w+)\\1', 'a'.repeat(201)]) assert.equal(safePattern(bad), null, bad);
  const draft = { kind: 'rule', name: '', merchant: '', category: '', description: '', conditionLogic: 'AND', conditions: [{ field: 'description', operator: 'matches', value: '(a+)+' }], actions: [{ field: 'category', value: 'X' }] } as never;
  assert.match(findRuleProblem(draft) ?? '', /could freeze the app/);
});

test('A58 the rule editor refuses 12xyz like the engine does', () => {
  const draft = (value: string) => ({ kind: 'rule', name: '', merchant: '', category: '', description: '', conditionLogic: 'AND', conditions: [{ field: 'amount', operator: 'equals', value }], actions: [{ field: 'category', value: 'X' }] }) as never;
  assert.match(findRuleProblem(draft('12xyz')) ?? '', /Amounts need a number/);
  assert.equal(findRuleProblem(draft('12,50')), null);
});

test('A67 merging a merchant into another keeps the target\'s details, combines branches, and repoints keyword rules', () => {
  const prefs = {
    merchantRules: {
      'shop b': { logo: 'shopb.com', website: 'https://shopb.com', locations: [{ id: 'b1', label: 'Centre', address: '1 Main St', isPrimary: true }] },
      'shop a': { notes: 'old card', locations: [{ id: 'a1', label: 'Station', address: '9 Rail Rd', isPrimary: true }] },
    },
    transactionRules: [
      alwaysFileRule('shop b', 'Shop B', { category: 'Groceries' }),
      alwaysFileRule('shop a', 'Shop A', { category: 'Dining' }),
      { id: 'kw', name: 'kw', isActive: true, conditions: [{ field: 'description', operator: 'contains', value: 'card 123' }], actions: [{ field: 'merchant', value: 'Shop A' }] },
    ],
  } as never;
  // The edit form for Shop A, renamed to Shop B; it has no logo, website or category of its own.
  const result = saveMerchant(prefs, 'shop b', 'Shop B', { notes: 'old card', logo: undefined, website: undefined, isHidden: false, locations: [{ id: 'a1', label: 'Station', address: '9 Rail Rd', isPrimary: true }] } as never, 'shop a', 'Shop A');
  const merged = result.merchantRules['shop b'];
  assert.equal(merged.logo, 'shopb.com');
  assert.equal(merged.website, 'https://shopb.com');
  assert.equal(merged.notes, 'old card');
  assert.deepEqual(merged.locations?.map(b => [b.id, !!b.isPrimary]), [['b1', true], ['a1', false]]);
  assert.equal(result.merchantRules['shop a'], undefined);
  assert.equal(filingFor('Shop B', result.transactionRules)?.actions[0].value, 'Groceries', 'target filing kept when none set');
  assert.equal(result.transactionRules.some(rule => rule.id === 'always-shop a'), false);
  assert.equal(result.transactionRules.find(rule => rule.id === 'kw')?.actions[0].value, 'Shop B');
});

test('A67 an ordinary save (no merge) still replaces the merchant\'s own fields', () => {
  const result = saveMerchant({ merchantRules: { cafe: { logo: 'cafe.com' } }, transactionRules: [] }, 'cafe', 'Cafe', { logo: 'new.com', category: 'Dining' });
  assert.equal(result.merchantRules.cafe.logo, 'new.com');
  assert.equal(filingFor('Cafe', result.transactionRules)?.actions[0].value, 'Dining');
});

test('A71 merchant trends: booked only, refunds net off, split parent not counted twice', () => {
  setMainCurrency('EUR');
  const base = { accountId: 'chk', currency: 'EUR', category: 'Shopping', type: 'expense' };
  const txs = [
    { ...base, id: 'buy', date: '2026-11-03', merchant: 'Shop', amount: -100, description: 'buy' },
    { ...base, id: 'refund', date: '2026-11-10', merchant: 'Shop', amount: 30, type: 'income', description: 'refund' },
    { ...base, id: 'pending', date: '2026-11-20', merchant: 'Shop', amount: -500, isPending: true, description: 'hold' },
    { ...base, id: 'parent', date: '2026-11-05', merchant: 'Shop', amount: -60, isSplitParent: true, description: 'split' },
    { ...base, id: 'c1', date: '2026-11-05', merchant: 'Shop', amount: -40, parentTransactionId: 'parent', description: 'split a' },
    { ...base, id: 'c2', date: '2026-11-05', merchant: 'Shop', amount: -20, parentTransactionId: 'parent', description: 'split b' },
    { ...base, id: 'future', date: '2026-12-20', merchant: 'Shop', amount: -999, description: 'later' },
  ] as never;
  const trends = computeSpendTrends([{ id: 'merchant:shop', type: 'Merchant', logoKey: 'shop' }], txs, [], ['2026-11', '2026-12'], false, '2026-12-10');
  assert.deepEqual(trends['merchant:shop'], [130, 0]);
});
