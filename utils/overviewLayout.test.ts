import assert from 'node:assert/strict';
import {
  DASHBOARD_TEMPLATES,
  OVERVIEW_TABS,
  OVERVIEW_WIDGETS,
  applyTemplateLayouts,
  createCustomTemplate,
  layoutNeeds,
  overviewTabKey,
  restoreTabDefaultLayout,
  sortPinnedFirst,
  toConfig,
} from './overviewLayout';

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

run('layoutNeeds reports true only when a mounted widget declares the dependency', () => {
  assert.equal(layoutNeeds(['safeToSpend', 'accountsSummary'], 'forecast'), false);
  assert.equal(layoutNeeds(['safeToSpend', 'forecastHorizon'], 'forecast'), true);
  assert.equal(layoutNeeds(['insights'], 'insights'), true);
  assert.equal(layoutNeeds(['insights'], 'forecast'), true);
  assert.equal(layoutNeeds(['outflowsByCategory'], 'categoryOutflows'), true);
});

run('sortPinnedFirst keeps pinned widgets before unpinned widgets while preserving order', () => {
  const input = [
    toConfig('safeToSpend', 2, 0, 3),
    toConfig('accountsSummary', 2, 1, 4, { pinned: true }),
    toConfig('recentActivity', 4, 2, 6),
    toConfig('netWorthOverTime', 4, 3, 4, { pinned: true, collapsed: true }),
  ];
  const sorted = sortPinnedFirst(input);
  assert.deepEqual(
    sorted.map(w => w.id),
    ['accountsSummary', 'netWorthOverTime', 'safeToSpend', 'recentActivity'],
  );
  assert.deepEqual(
    sorted.map(w => w.x),
    [0, 1, 2, 3],
  );
  assert.equal(sorted[1].collapsed, true);
});

run('restoreTabDefaultLayout returns valid default widgets for every tab', () => {
  for (const tab of OVERVIEW_TABS) {
    const restored = restoreTabDefaultLayout(tab.id);
    assert.ok(restored.length > 0, `Expected widgets for ${tab.id}`);
    for (const entry of restored) {
      assert.ok(OVERVIEW_WIDGETS[entry.id], `Unknown widget ${entry.id}`);
    }
  }
});

run('applyTemplateLayouts applies built-in templates across all 4 tabs', () => {
  const minimal = DASHBOARD_TEMPLATES.find(t => t.id === 'minimal');
  assert.ok(minimal);
  const next = applyTemplateLayouts({ unrelated: [] }, minimal, false);
  assert.ok(Array.isArray(next.unrelated));
  assert.deepEqual(
    next[overviewTabKey('summary', false)].map(w => w.id),
    ['safeToSpend', 'accountsSummary', 'recentActivity'],
  );
  assert.equal(next[overviewTabKey('wealth', false)].length, 2);
});

run('createCustomTemplate captures current layouts including pin/collapse and reapplies cleanly', () => {
  const prefs = {
    dashboardLayouts: {
      [overviewTabKey('summary', false)]: [
        toConfig('accountsSummary', 2, 0, 4, { pinned: true }),
        toConfig('safeToSpend', 2, 1, 3, { collapsed: true }),
      ],
    },
  };
  const custom = createCustomTemplate('My Focus', prefs, false);
  assert.equal(custom.name, 'My Focus');
  assert.deepEqual(
    custom.tabs.summary.map(w => ({ id: w.id, pinned: w.pinned, collapsed: w.collapsed })),
    [
      { id: 'accountsSummary', pinned: true, collapsed: undefined },
      { id: 'safeToSpend', pinned: undefined, collapsed: true },
    ],
  );

  const reapplied = applyTemplateLayouts(undefined, custom, true);
  assert.equal(reapplied[overviewTabKey('summary', true)][0].pinned, true);
  assert.equal(reapplied[overviewTabKey('summary', true)][1].collapsed, true);
});

if (failures > 0) {
  process.exit(1);
}
