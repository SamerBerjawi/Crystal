import test from 'node:test';
import assert from 'node:assert/strict';
import type { Occurrence } from '../../utils/scheduleModel';

test('P2-04 commitment search checks the whole group before applying its render limit', async () => {
  const { visibleCommitmentRows } = await import('../../utils/scheduleModel');
  const entries = Array.from({ length: 60 }, (_, index) => ({
    occurrence: {
      key: String(index),
      description: index === 59 ? 'Final invoice' : 'Rent',
      accountId: 'check', date: '2026-12-10', originalDate: '2026-12-10', currency: 'EUR',
    } as Occurrence,
  }));
  const accountName = () => 'Joint Checking';
  const first = visibleCommitmentRows(entries, '', accountName, 25);
  assert.equal(first.rows.length, 25);
  assert.equal(first.remaining, 35);
  const filtered = visibleCommitmentRows(entries, 'final checking EUR', accountName, 25);
  assert.deepEqual(filtered.rows.map(row => row.occurrence.key), ['59']);
  assert.equal(filtered.remaining, 0);
});
