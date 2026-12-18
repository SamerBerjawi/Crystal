import test from 'node:test';
import assert from 'node:assert/strict';
import { tripSourceHref } from '../../utils/eventDetail';

test('a planned trip payment links to its exact source trip', () => {
  const href = tripSourceHref('trip:2026-12-10');
  assert.equal(href, '/trips?trip=trip%3A2026-12-10');
  assert.equal(new URL(href!, 'https://crystal.test').searchParams.get('trip'), 'trip:2026-12-10');
  assert.equal(tripSourceHref(undefined), undefined);
});
