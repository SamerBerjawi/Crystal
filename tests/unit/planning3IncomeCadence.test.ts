import test from 'node:test';
import assert from 'node:assert/strict';
import type { Invoice, Transaction } from '../../types';
import { suggestIncomePatterns } from '../../utils/incomePatterns';

test('income review distinguishes weekly and fortnightly evidence and excludes legacy invoice receipts', () => {
  const pay = (description: string, dates: string[]) => dates.map((date, index) => ({
    id: `${description}-${index}`, accountId: 'cash', currency: 'EUR', type: 'income', amount: 125,
    date, description, category: 'Income',
  } as Transaction));
  const weekly = pay('Weekly payer', ['2026-11-25', '2026-12-02', '2026-12-09']);
  const fortnightly = pay('Fortnightly payer', ['2026-11-11', '2026-11-25', '2026-12-09']);
  const legacy = { linkedTransactionId: weekly[1].id } as Invoice;
  const patterns = suggestIncomePatterns([...weekly, ...fortnightly], [], '2026-12-10');
  assert.deepEqual(patterns.map(row => row.cadence).sort(), ['biweekly', 'weekly']);
  assert.deepEqual(suggestIncomePatterns(weekly, [], '2026-12-10', [legacy]), []);
  assert.deepEqual(suggestIncomePatterns(weekly, [], '2026-12-28'), []);
});
