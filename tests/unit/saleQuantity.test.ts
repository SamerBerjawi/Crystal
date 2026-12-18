import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exceedsAvailableShares } from '../../utils/saleQuantity';

test('exceedsAvailableShares treats a rounded full sale as closing the position', () => {
  assert.equal(exceedsAvailableShares(0.565786, 0.565786), false);
  assert.equal(exceedsAvailableShares(0.566, 0.565786), false);
  assert.equal(exceedsAvailableShares(0.5658, 0.565786), false);
  assert.equal(exceedsAvailableShares(100.05, 100), false);
  assert.equal(exceedsAvailableShares(0.6, 0.565786), true);
  assert.equal(exceedsAvailableShares(101, 100), true);
});
