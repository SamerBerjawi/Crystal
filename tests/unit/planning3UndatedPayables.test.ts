import test from 'node:test';
import assert from 'node:assert/strict';
import type { BillPayment } from '../../types';
import { applyOccurrenceAction } from '../../utils/occurrenceOverrides';
import { buildOccurrences, undatedBillCommitments } from '../../utils/scheduleModel';

test('an undated payable can be scheduled in the forecast without changing its source date', () => {
  const bill: BillPayment = { id: 'tax', description: 'Undated synthetic tax', amount: -200,
    type: 'payment', currency: 'EUR', dueDate: '', status: 'partial', paidAmount: 50, accountId: 'checking' };
  const [row] = undatedBillCommitments([bill], []);
  assert.equal(row.occurrence?.sourceValues?.date, '');
  assert.equal(row.occurrence.amount, 150);
  const today = new Date(2026, 0, 20);
  const result = applyOccurrenceAction(undefined, {
    sourceId: row.occurrence.sourceId, originalDate: row.occurrence.originalDate, source: row.occurrence.sourceValues!,
  }, { type: 'edit', date: '2026-02-01' }, today);
  assert.ok(result.ok && result.override);
  const [planned] = buildOccurrences({ recurring: [], overrides: [result.override], bills: [bill], accounts: [],
    transactions: [], from: today, today, to: new Date(2026, 2, 1), includeSynthetic: false });
  assert.equal(planned.date, '2026-02-01');
  assert.equal(planned.amount, 150);
  assert.equal(planned.bill?.dueDate, '');
});
