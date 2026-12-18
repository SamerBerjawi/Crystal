import test from 'node:test';
import assert from 'node:assert/strict';
import { currentApprovalItems } from '../../utils/reviewApproval';

test('full queue approval keeps the requested matches and rejects stale evidence', () => {
  const bill = { id: 'bill-one', match: { amount: 20 } };
  const transfer = { id: 'transfer-one', match: { amount: 60 } };
  const other = { id: 'bill-two', match: { amount: 20 } };
  assert.deepEqual(currentApprovalItems([transfer, bill], [bill, other, transfer]), [transfer, bill]);
  assert.equal(currentApprovalItems([bill, transfer], [bill, other]), null);
  assert.equal(currentApprovalItems([bill], [{ ...bill, match: { amount: 21 } }]), null);
});
