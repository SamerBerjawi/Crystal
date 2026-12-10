import test from 'node:test';
import assert from 'node:assert/strict';
import { missingRates } from '../../utils';

test('forecast currency coverage includes a missing destination rate for mixed-currency totals', () => {
  assert.deepEqual(missingRates(['EUR'], {}, 'XOF'), ['XOF']);
  assert.deepEqual(missingRates(['XOF'], {}, 'XOF'), []);
});
