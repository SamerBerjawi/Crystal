import test from 'node:test';
import assert from 'node:assert/strict';
import { recurrenceScopeCounts } from '../../utils/forecastModel';
test('scope counts use original dates and count only the edited series', () => {
  const occurrence = (sourceId: string, originalDate: string, date = originalDate) => ({
    sourceId, originalDate, date, key: sourceId + '|' + originalDate,
  });
  const selected = occurrence('rent', '2026-12-11');
  const events = [occurrence('rent','2026-12-04','2026-12-18'), selected,
    occurrence('rent','2026-12-18'), occurrence('another','2026-12-18')];
  assert.deepEqual(recurrenceScopeCounts(events.map(occurrence => ({ occurrence })), selected),
    { single: 1, future: 2, series: 3 });
});
