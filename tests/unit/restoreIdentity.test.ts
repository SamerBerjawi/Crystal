import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRestore } from '../../utils/dataTransfer';
import type { FinancialData } from '../../types';

test('merge preserves edited budgets and adds each new order ID and budget once across retries', () => {
  const existing = { categoryName: 'Food', period: 'monthly', amount: 90 };
  const added = { categoryName: 'Fuel', period: 'monthly', amount: 20 };
  const current = { accountOrder: ['a'], budgets: [existing] } as unknown as FinancialData;
  const incoming = { accountOrder: ['a','b','b'], budgets: [{ ...existing, amount: 10 }, added, added] } as unknown as Partial<FinancialData>;
  const once = applyRestore(current, incoming, {});
  assert.deepEqual(once.accountOrder, ['a','b']);
  assert.deepEqual(once.budgets, [existing, added]);
  assert.deepEqual(applyRestore(once, incoming, {}), once);
});
