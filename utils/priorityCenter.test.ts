import assert from 'node:assert/strict';
import {
  DEFAULT_QUICK_ACTION_IDS,
  buildPriorityItems,
  getTimeGreeting,
  resolveQuickActions,
} from './priorityCenter';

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

run('getTimeGreeting chooses morning, afternoon, and evening with optional firstName', () => {
  assert.equal(getTimeGreeting('Samer', new Date(2026, 11, 18, 9, 0)), 'Good morning, Samer');
  assert.equal(getTimeGreeting('Samer', new Date(2026, 11, 18, 14, 30)), 'Good afternoon, Samer');
  assert.equal(getTimeGreeting('Samer', new Date(2026, 11, 18, 20, 0)), 'Good evening, Samer');
  assert.equal(getTimeGreeting('', new Date(2026, 11, 18, 9, 0)), 'Good morning');
});

run('buildPriorityItems ranks critical cash shortfall and bills above positive events', () => {
  const items = buildPriorityItems({
    lowestBalance: { date: '2026-12-25', total: -120 },
    todayIso: '2026-12-18',
    billsDue: 2,
    pendingMatches: 3,
    toCategorise: 4,
    tasksDue: 1,
    incomeYesterdayDisplay: '€2,400',
    netWorthChangeDisplay: '+€600',
    isNetWorthUp: true,
    topInsight: { id: 'i1', title: 'Dining up 25%', tone: 'attention', page: 'Reports' },
    formatAmount: n => `€${n}`,
    limit: 6,
  });

  assert.equal(items.length, 6);
  assert.deepEqual(
    items.map(i => i.id),
    ['low-cash', 'bills-due', 'pending-matches', 'to-categorise', 'tasks-due', 'insight-i1'],
  );
  assert.equal(items[0].tone, 'negative');
  assert.equal(items[0].detail, '€-120');
  assert.equal(items[1].label, '2 bills due');
});

run('buildPriorityItems respects privacy mode and handles empty state', () => {
  const privateItems = buildPriorityItems({
    lowestBalance: { date: '2026-12-23', total: -50 },
    todayIso: '2026-12-18',
    billsDue: 0,
    pendingMatches: 0,
    toCategorise: 0,
    tasksDue: 0,
    incomeYesterdayDisplay: '€1,000',
    netWorthChangeDisplay: '+€200',
    isNetWorthUp: true,
    isPrivate: true,
    formatAmount: n => `€${n}`,
  });

  assert.equal(privateItems[0].detail, 'in 5d');
  assert.equal(privateItems[1].label, 'Income');
  assert.equal(privateItems[2].label, 'Net worth');

  const empty = buildPriorityItems({
    todayIso: '2026-12-18',
    billsDue: 0,
    pendingMatches: 0,
    toCategorise: 0,
    tasksDue: 0,
    incomeYesterdayDisplay: null,
    netWorthChangeDisplay: null,
    formatAmount: n => `€${n}`,
  });
  assert.deepEqual(empty, []);
});

run('resolveQuickActions preserves custom selection and falls back on empty/invalid ids', () => {
  assert.deepEqual(
    resolveQuickActions(undefined).map(a => a.id),
    DEFAULT_QUICK_ACTION_IDS,
  );
  assert.deepEqual(
    resolveQuickActions(['reports', 'unknown', 'goals']).map(a => a.id),
    ['reports', 'goals'],
  );
  assert.deepEqual(
    resolveQuickActions(['invalid']).map(a => a.id),
    DEFAULT_QUICK_ACTION_IDS,
  );
});

if (failures > 0) {
  process.exit(1);
}
