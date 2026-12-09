import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LEDGER_VIEWS, saveLedgerView, viewFiltersFor, type LedgerViewFilters } from '../../utils/ledgerViews';

const filters: LedgerViewFilters = { search: '', type: 'expense', startDate: '', endDate: '', minAmount: '', maxAmount: '', merchant: '', accountIds: ['chk', 'gone'], categoryNames: ['Food'], tagIds: ['t1', 'old'], locations: [] };

test('A36 a view saved under an existing name replaces it; the list is capped', () => {
  let views = saveLedgerView(undefined, ' Groceries ', filters, 'v1');
  views = saveLedgerView(views, 'groceries', { ...filters, type: 'all' }, 'v2');
  assert.deepEqual(views.map(v => [v.id, v.name, v.filters.type]), [['v2', 'groceries', 'all']]);
  for (let i = 0; i < MAX_LEDGER_VIEWS + 3; i += 1) views = saveLedgerView(views, `v${i}`, filters, `id${i}`);
  assert.equal(views.length, MAX_LEDGER_VIEWS);
});

test('A37 applying a view drops accounts and tags that no longer exist', () => {
  const [view] = saveLedgerView(undefined, 'x', filters, 'v');
  const applied = viewFiltersFor(view, { accountIds: ['chk'], tagIds: ['t1'] });
  assert.deepEqual([applied.accountIds, applied.tagIds], [['chk'], ['t1']]);
});
