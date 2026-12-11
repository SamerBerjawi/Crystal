import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { calendarFeedDates } from '../../utils/calendarFeed';
const { calendarFeedBody, calendarFeedSchema } = createRequire(import.meta.url)('../../server/src/calendarFeedFormat');
test('the private feed publishes only distinct scoped planned dates', () => {
  const planned = { date: '2026-12-11', kind: 'bill', legs: [{ accountId: 'cash', amount: -20 }] } as const;
  const dates = calendarFeedDates([planned, planned, { ...planned, date: '2026-12-12', kind: 'ledger' },
    { ...planned, date: '2026-12-13', legs: [{ accountId: null, amount: -10 }] }], '2026-12-11', '2027-12-10');
  assert.deepEqual(dates, ['2026-12-11']);
  assert.equal(calendarFeedSchema.safeParse({ dates: ['2026-02-31'] }).success, false);
  assert.equal(calendarFeedSchema.safeParse({ dates, names: ['Private payee'] }).success, false);
  const body = calendarFeedBody(dates, new Date('2026-12-11T08:30:00Z'));
  assert.match(body, /DTSTART;VALUE=DATE:20261211\r\nSUMMARY:Planned movement/);
  assert.doesNotMatch(body, /cash|DESCRIPTION|VALARM/i);
});
