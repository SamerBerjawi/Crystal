import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldApplyRemoteRevision } from '../../utils/persistenceSync';

test('a remote refresh preserves edits and skips requests superseded by a local revision', () => {
  const clean = { requestedAt: 'rev-1', currentRevision: 'rev-1', remoteRevision: 'rev-2', hasLocalChanges: false };
  assert.equal(shouldApplyRemoteRevision(clean), true);
  assert.equal(shouldApplyRemoteRevision({ ...clean, hasLocalChanges: true }), false);
  assert.equal(shouldApplyRemoteRevision({ ...clean, currentRevision: 'rev-3' }), false);
  assert.equal(shouldApplyRemoteRevision({ ...clean, remoteRevision: 'rev-1' }), false);
  assert.equal(shouldApplyRemoteRevision({ ...clean, remoteRevision: undefined }), false);
});
