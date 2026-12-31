import test from 'node:test';
import assert from 'node:assert/strict';
import type { TransactionRule } from '../../types';
import { canonicalMerchantNames } from '../../utils/rules';

test('canonicalMerchantNames preserves exact casing from active rules and transactions', () => {
  const rules: TransactionRule[] = [
    {
      id: 'always-uber',
      name: 'Uber Eats',
      kind: 'always',
      isActive: true,
      conditions: [{ field: 'merchant', operator: 'is_merchant', value: 'uber eats' }],
      actions: [{ field: 'category', value: 'Dining' }],
    },
    {
      id: 'rule-ebay',
      name: 'eBay rule',
      isActive: true,
      conditions: [{ field: 'description', operator: 'contains', value: 'ebay' }],
      actions: [{ field: 'merchant', value: 'eBay' }],
    },
    {
      id: 'rule-inactive',
      name: 'Inactive',
      isActive: false,
      conditions: [{ field: 'description', operator: 'contains', value: 'foo' }],
      actions: [{ field: 'merchant', value: 'FOO' }],
    },
  ];

  // Lowercase duplicates from older transactions should not override the rule's saved casing.
  const names = canonicalMerchantNames(rules, ['uber eats', 'ebay', 'Starbucks', 'starbucks', undefined]);
  assert.deepEqual(names, ['Uber Eats', 'eBay', 'Starbucks']);
});
