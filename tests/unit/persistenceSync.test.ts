import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyFinancialData } from '../../demoData';
import type { FinancialData } from '../../types';
import {
  buildPostMergeReconciliation,
  classifySaveFailure,
  estimateSerializedBytes,
  hasMaterialFinancialData,
  resolveConflictWithAuthoritativeFetch,
} from '../../utils/persistenceSync';
import { applyArrayDelta, deepEqual, getItemKey, mergeFinancialData, threeWayMerge } from '../../utils/threeWayMerge';

test('DATA-001: 409 conflict when authoritative GET returns 500 refuses to overwrite remote state and preserves local edits', async () => {
  const baseSlices = {
    tasks: [{ id: 't1', title: 'Base Task', status: 'To Do', priority: 'Low' }],
  };
  const localSlices: Partial<FinancialData> = {
    tasks: [
      { id: 't1', title: 'Base Task', status: 'To Do', priority: 'Low' },
      { id: 't-local', title: 'Local Edit', status: 'To Do', priority: 'High' },
    ],
  };

  let postCallsAfter409 = 0;
  const resolution = await resolveConflictWithAuthoritativeFetch({
    conflictUpdatedAt: '2026-12-01T10:00:00.000Z',
    baseSlices,
    localSlices,
    fetchServerSnapshot: async () => ({ ok: false, status: 500 }),
  });

  if (resolution.status === 'merged') {
    postCallsAfter409 += 1;
  }

  assert.equal(resolution.status, 'fetch_failed');
  assert.equal(resolution.httpStatus, 500);
  assert.equal(resolution.retryable, true);
  assert.equal(resolution.kind, 'transient');
  assert.equal(postCallsAfter409, 0, 'Must NEVER issue overwrite POST when authoritative GET fails with 500');
});

test('DATA-001: 409 conflict when authoritative GET throws/times out returns recoverable transient failure', async () => {
  const resolution = await resolveConflictWithAuthoritativeFetch({
    conflictUpdatedAt: '2026-12-01T10:00:00.000Z',
    baseSlices: { tasks: [] },
    localSlices: { tasks: [{ id: 't1', title: 'Offline Task', status: 'To Do', priority: 'Low' }] as any },
    fetchServerSnapshot: async () => {
      throw new Error('Request timed out');
    },
  });

  assert.equal(resolution.status, 'fetch_failed');
  assert.equal(resolution.retryable, true);
  assert.equal(resolution.kind, 'transient');
});

test('DATA-001: 409 conflict succeeds cleanly once authoritative GET recovers and uses serverCopy.lastUpdatedAt', async () => {
  const baseSlices = {
    tasks: [{ id: 't1', title: 'Shared', status: 'To Do', priority: 'Low' }],
  };
  const localSlices: Partial<FinancialData> = {
    tasks: [
      { id: 't1', title: 'Shared', status: 'To Do', priority: 'Low' },
      { id: 't-device-a', title: 'Device A', status: 'To Do', priority: 'Medium' },
    ],
  };
  const serverSnapshot = {
    lastUpdatedAt: '2026-12-01T10:05:12.345Z',
    tasks: [
      { id: 't1', title: 'Shared', status: 'To Do', priority: 'Low' },
      { id: 't-device-b', title: 'Device B', status: 'Done', priority: 'Low' },
    ],
  };

  const resolution = await resolveConflictWithAuthoritativeFetch({
    conflictUpdatedAt: '2026-12-01T10:00:00.000Z',
    baseSlices,
    localSlices,
    fetchServerSnapshot: async () => ({ ok: true, status: 200, data: serverSnapshot }),
  });

  assert.equal(resolution.status, 'merged');
  assert.equal(resolution.authoritativeUpdatedAt, '2026-12-01T10:05:12.345Z');
  const mergedIds = (resolution.merged.tasks as any[]).map(t => t.id).sort();
  assert.deepEqual(mergedIds, ['t-device-a', 't-device-b', 't1']);
});

test('DATA-001 Race A & B: post-merge reconciliation preserves in-flight edits across slices without destructive reload', () => {
  const tx1 = { id: 'tx1', accountId: 'a1', amount: -10, date: '2026-12-01', description: 'Coffee' };
  const txRemote = { id: 'tx-remote', accountId: 'a1', amount: -25, date: '2026-12-01', description: 'Book' };
  const txInFlight = { id: 'tx-inflight', accountId: 'a1', amount: -40, date: '2026-12-02', description: 'Dinner' };

  const taskBase = { id: 'k1', title: 'Base', status: 'To Do', priority: 'Low' };
  const taskEditedInFlight = { id: 'k1', title: 'Edited mid-flight', status: 'In Progress', priority: 'High' };

  const baseSlices = {
    transactions: [tx1] as any,
    tasks: [taskBase] as any,
  };
  const sentSnapshot: Partial<FinancialData> = {
    transactions: [tx1, { id: 'tx-local', accountId: 'a1', amount: -15, date: '2026-12-01', description: 'Lunch' }] as any,
  };
  const latestData: FinancialData = {
    ...emptyFinancialData,
    transactions: [...(sentSnapshot.transactions as any[]), txInFlight],
    tasks: [taskEditedInFlight] as any,
  };
  const serverCopy = {
    ...emptyFinancialData,
    lastUpdatedAt: '2026-12-02T12:00:00.000Z',
    transactions: [tx1, txRemote],
    tasks: [taskBase],
  };
  const mergedSlices: Partial<FinancialData> = {
    transactions: [tx1, txRemote, (sentSnapshot.transactions as any[])[1]],
  };

  const result = buildPostMergeReconciliation({
    baseSlices,
    sentSnapshot,
    latestData,
    serverCopy: serverCopy as unknown as Record<string, unknown>,
    mergedSlices,
    committedUpdatedAt: '2026-12-02T12:00:05.000Z',
  });

  assert.equal(result.reconciledSnapshot.lastUpdatedAt, '2026-12-02T12:00:05.000Z');
  assert.ok(result.preservedInFlightKeys.includes('transactions'));
  assert.ok(result.preservedInFlightKeys.includes('tasks'));
  assert.equal((result.reconciledSnapshot.tasks as any[])[0].title, 'Edited mid-flight');
  assert.ok((result.reconciledSnapshot.transactions as any[]).some(t => t.id === 'tx-remote'));
  assert.ok((result.reconciledSnapshot.transactions as any[]).some(t => t.id === 'tx-inflight'));
  assert.equal((result.dirtyBaselineOverrides.tasks as any[])[0].title, 'Base');
});

test('DATA-002: hasMaterialFinancialData rejects emptyFinancialData despite default preferences/userStats', () => {
  assert.equal(hasMaterialFinancialData(emptyFinancialData), false);
  assert.equal(hasMaterialFinancialData(null), false);
  assert.equal(hasMaterialFinancialData({}), false);
  assert.equal(
    hasMaterialFinancialData({
      ...emptyFinancialData,
      accounts: [{ id: 'a1', name: 'Cash', type: 'Checking', balance: 100, currency: 'EUR' }],
    }),
    true,
  );
  assert.equal(
    hasMaterialFinancialData({
      ...emptyFinancialData,
      manualWarrantPrices: { BE0001: 42 },
    }),
    true,
  );
  assert.equal(
    hasMaterialFinancialData({
      ...emptyFinancialData,
      preferences: { ...emptyFinancialData.preferences, dashboardLayouts: { main: [] } as any },
    }),
    true,
  );
});

test('Failure classification and UTF-8 keepalive byte calculation', () => {
  assert.deepEqual(classifySaveFailure(400), { kind: 'client_rejected', retryable: false });
  assert.deepEqual(classifySaveFailure(413), { kind: 'client_rejected', retryable: false });
  assert.deepEqual(classifySaveFailure(415), { kind: 'client_rejected', retryable: false });
  assert.deepEqual(classifySaveFailure(422), { kind: 'client_rejected', retryable: false });
  assert.deepEqual(classifySaveFailure(401), { kind: 'auth_expired', retryable: false });
  assert.deepEqual(classifySaveFailure(409), { kind: 'conflict', retryable: false });
  assert.deepEqual(classifySaveFailure(503), { kind: 'transient', retryable: true });
  assert.deepEqual(classifySaveFailure(429), { kind: 'transient', retryable: true });

  const multiBytePayload = { note: '€'.repeat(25_000) };
  assert.ok(estimateSerializedBytes(multiBytePayload) > 75_000, 'UTF-8 bytes exceed 64KiB even when string length is 25k');
});

test('DATA-003 threeWayMerge: entity IDs beat mutable composite fields, delete-vs-edit is symmetric/edit-preserving, and JSONB key order is neutral', () => {
  // Same isin + grantDate but distinct entity IDs must never collide
  const w1 = { id: 'w-1', isin: 'BE0003796134', grantDate: '2026-01-15', quantity: 10 };
  const w2 = { id: 'w-2', isin: 'BE0003796134', grantDate: '2026-01-15', quantity: 20 };
  assert.equal(getItemKey(w1), 'w-1');
  assert.equal(getItemKey(w2), 'w-2');
  const mergedWarrants = threeWayMerge([w1], [w1, w2], [w1]) as any[];
  assert.equal(mergedWarrants.length, 2);

  // Competing delete vs edit preserves the edit deterministically in both directions
  const base = [{ id: 'b1', title: 'Orig' }, { id: 'b2', title: 'Stay' }];
  const deleted = [{ id: 'b2', title: 'Stay' }];
  const edited = [{ id: 'b1', title: 'Updated' }, { id: 'b2', title: 'Stay' }];
  const dir1 = (threeWayMerge(base, deleted, edited) as any[]).map(x => `${x.id}:${x.title}`).sort();
  const dir2 = (threeWayMerge(base, edited, deleted) as any[]).map(x => `${x.id}:${x.title}`).sort();
  assert.deepEqual(dir1, ['b1:Updated', 'b2:Stay']);
  assert.deepEqual(dir2, ['b1:Updated', 'b2:Stay']);

  // Key-reordered JSONB matches canonical equality
  assert.equal(deepEqual({ id: 'x', a: 1, nested: { z: 2, y: 1 } }, { nested: { y: 1, z: 2 }, a: 1, id: 'x' }), true);
  assert.deepEqual(
    mergeFinancialData(
      { preferences: { currency: 'EUR', language: 'en' } },
      { preferences: { currency: 'USD', language: 'en' } },
      { preferences: { language: 'en', currency: 'EUR' } }, // key order reordered by JSONB, unchanged vs base!
    ).preferences,
    { currency: 'USD', language: 'en' },
  );

  // Duplicate IDs in applyArrayDelta insert take last-write-wins cleanly
  const applied = applyArrayDelta([], { upserts: [{ id: 'd1', v: 1 }, { id: 'd1', v: 2 }] });
  assert.deepEqual(applied, [{ id: 'd1', v: 2 }]);
});
