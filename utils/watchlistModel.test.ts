import assert from 'node:assert/strict';
import type { Account, DashboardWatchlistItem } from '../types';
import {
  DEFAULT_WATCHLIST_ITEMS,
  buildWatchlistPickerOptions,
  resolveWatchlistEntries,
} from './watchlistModel';

let failures = 0;

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`✕ ${name}`);
    console.error(err);
  }
}

const data = {
  accounts: [
    { id: 'a1', name: 'Main Checking', type: 'Checking', balance: 4200, currency: 'EUR' } as Account,
    { id: 'a2', name: 'Closed', type: 'Savings', balance: 0, status: 'closed' as const, currency: 'EUR' } as Account,
  ],
  transactions: [],
  holdings: [{ symbol: 'VWCE', name: 'Vanguard All-World', currentValue: 15000 }],
  outflowsByCategory: [{ name: 'Dining', value: 320, color: '#000' }],
  goalsOverview: {
    totalSaved: 5000,
    totalTarget: 10000,
    overallPct: 50,
    activeCount: 1,
    completedCount: 0,
    items: [
      { id: 'g1', name: 'Emergency', tag: 'Emergency' as const, saved: 5000, target: 10000, pct: 50, done: false, nextMilestonePct: 75, remainingToMilestone: 2500, etaLabel: 'Dec 2027' },
    ],
  },
  netWorthEur: 19200,
  safeToSpendEur: 1450,
  savingsRate: 28.4,
  liquidityRatio: 4.5,
};

run('resolveWatchlistEntries resolves metrics, accounts, holdings, categories, goals and drops missing refs', () => {
  const items: DashboardWatchlistItem[] = [
    ...DEFAULT_WATCHLIST_ITEMS,
    { id: 'w-acc', kind: 'account', refId: 'a1' },
    { id: 'w-hold', kind: 'holding', refId: 'VWCE' },
    { id: 'w-cat', kind: 'category', refId: 'Dining' },
    { id: 'w-goal', kind: 'goal', refId: 'g1' },
    { id: 'w-missing', kind: 'account', refId: 'nonexistent' },
  ];

  const resolved = resolveWatchlistEntries(items, data);
  assert.equal(resolved.length, 7);
  assert.equal(resolved[0].value, 19200);
  assert.equal(resolved[3].label, 'Main Checking');
  assert.equal(resolved[4].value, 15000);
  assert.equal(resolved[5].label, 'Dining');
  assert.equal(resolved[6].value, 50);
});

run('buildWatchlistPickerOptions excludes closed accounts and groups options cleanly', () => {
  const options = buildWatchlistPickerOptions(data);
  assert.ok(options.some(o => o.group === 'Metrics' && o.refId === 'liquidity'));
  assert.ok(options.some(o => o.group === 'Accounts' && o.refId === 'a1'));
  assert.ok(!options.some(o => o.refId === 'a2'));
  assert.ok(options.some(o => o.group === 'Investments' && o.refId === 'VWCE'));
  assert.ok(options.some(o => o.group === 'Categories' && o.refId === 'Dining'));
  assert.ok(options.some(o => o.group === 'Goals' && o.refId === 'g1'));
});

if (failures > 0) {
  process.exit(1);
}
