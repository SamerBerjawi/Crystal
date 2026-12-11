import test from 'node:test';
import assert from 'node:assert/strict';
import { goalSourceHref } from '../../utils/eventDetail';

test('a calendar goal movement links to the exact encoded source goal', () => {
  const href = goalSourceHref('goal & + 1');
  assert.equal(href, '/goals?goal=goal%20%26%20%2B%201');
  assert.equal(new URL(href!, 'https://crystal.test').searchParams.get('goal'), 'goal & + 1');
  assert.equal(goalSourceHref(), undefined);
});
