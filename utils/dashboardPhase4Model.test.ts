import assert from 'node:assert/strict';
import type { Transaction } from '../types';
import type { ForecastDay, ForecastEvent } from './forecastModel';
import {
  buildCalendarPreview,
  buildFinancialTimeline,
  buildUpcomingEvents,
  computeCashFlowSnapshot,
} from './dashboardPhase4Model';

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

const makeDay = (date: string, total: number, events: Partial<ForecastEvent>[] = []): ForecastDay => ({
  date,
  total,
  cash: total,
  byAccount: {},
  net: 0,
  events: events as ForecastEvent[],
});

const makeEvent = (overrides: Partial<ForecastEvent>): ForecastEvent => ({
  key: overrides.key ?? 'ev-1',
  date: overrides.date ?? '2026-12-20',
  dueDate: overrides.dueDate ?? overrides.date ?? '2026-12-20',
  kind: overrides.kind ?? 'recurring',
  seriesKey: overrides.seriesKey ?? 's1',
  description: overrides.description ?? 'Event',
  amount: overrides.amount ?? -100,
  legs: [],
  native: { amount: overrides.amount ?? -100, currency: 'EUR' },
  overdue: overrides.overdue ?? false,
  balanceAfter: 1000,
  certainty: overrides.certainty ?? 'scheduled',
  ...overrides,
});

run('computeCashFlowSnapshot computes Today/30d/90d/1Y horizons, deltas, and confidence', () => {
  const days = [
    makeDay('2026-12-18', 2000),
    makeDay('2027-01-17', 2600),
    makeDay('2027-03-18', 1800, [
      { certainty: 'scheduled' },
      { certainty: 'scheduled' },
      { certainty: 'scheduled' },
      { certainty: 'conditional' },
    ]),
    makeDay('2027-12-18', -150),
  ];

  const horizons = computeCashFlowSnapshot(days, '2026-12-18', 500);
  assert.deepEqual(horizons.map(h => h.id), ['today', '30d', '90d', '1y']);
  assert.equal(horizons[0].balance, 2000);
  assert.equal(horizons[0].confidence, 'high');
  assert.equal(horizons[1].balance, 2600);
  assert.equal(horizons[1].delta, 600);
  assert.equal(horizons[1].trend, 'up');
  assert.equal(horizons[1].confidence, 'high');
  assert.equal(horizons[2].balance, 1800);
  assert.equal(horizons[2].delta, -200);
  assert.equal(horizons[2].trend, 'down');
  assert.equal(horizons[2].confidence, 'medium');
  assert.equal(horizons[3].balance, -150);
  assert.equal(horizons[3].confidence, 'low');
});

run('buildUpcomingEvents separates incoming and outgoing, classifies groups, and totals net', () => {
  const events = [
    makeEvent({ key: '1', date: '2026-12-20', description: 'Monthly Salary', amount: 3500 }),
    makeEvent({ key: '2', date: '2026-12-22', description: 'Home Mortgage', amount: -1200 }),
    makeEvent({ key: '3', date: '2026-12-15', description: 'Water Bill', amount: -50, overdue: true }),
    makeEvent({ key: '4', date: '2027-03-01', description: 'Too far', amount: -500 }),
  ];

  const summary = buildUpcomingEvents(events, '2026-12-18', 30);
  assert.equal(summary.all.length, 3);
  assert.equal(summary.incoming.length, 1);
  assert.equal(summary.incoming[0].group, 'Salary');
  assert.equal(summary.outgoing.length, 2);
  assert.equal(summary.outgoing[1].group, 'Mortgage');
  assert.equal(summary.totalIn, 3500);
  assert.equal(summary.totalOut, 1250);
  assert.equal(summary.net, 2250);
});

run('buildFinancialTimeline combines past posted transactions and future forecast events grouped chronologically', () => {
  const txs = [
    { id: 't1', accountId: 'a1', date: '2026-12-16', amount: -45, type: 'expense', currency: 'EUR', merchant: 'Groceries' } as Transaction,
    { id: 't2', accountId: 'a1', date: '2026-12-18', amount: 200, type: 'income', currency: 'EUR', description: 'Refund' } as Transaction,
    { id: 't3', accountId: 'a1', date: '2026-12-17', amount: -300, type: 'expense', currency: 'EUR', transferId: 'tr1' } as Transaction,
  ];
  const events = [
    makeEvent({ key: 'f1', date: '2026-12-18', description: 'Gym', amount: -40 }),
    makeEvent({ key: 'f2', date: '2026-12-22', description: 'Emergency Fund', amount: -250, kind: 'goal' }),
  ];

  const groups = buildFinancialTimeline(txs, events, '2026-12-18');
  assert.deepEqual(groups.map(g => [g.date, g.bucket]), [
    ['2026-12-16', 'past'],
    ['2026-12-18', 'today'],
    ['2026-12-22', 'future'],
  ]);
  assert.equal(groups[1].net, 160);
  assert.equal(groups[2].entries[0].source, 'goal');
});

run('buildCalendarPreview builds month grid with deduplicated dots and today flag', () => {
  const txs = [
    { id: 't1', accountId: 'a1', date: '2026-12-18', amount: -25, type: 'expense', currency: 'EUR', description: 'Coffee' } as Transaction,
    { id: 't2', accountId: 'a1', date: '2026-12-18', amount: -15, type: 'expense', currency: 'EUR', description: 'Lunch' } as Transaction,
  ];
  const events = [
    makeEvent({ key: 'e1', date: '2026-12-18', description: 'Rent', amount: -900 }),
    makeEvent({ key: 'e2', date: '2026-12-25', description: 'Bonus', amount: 500 }),
  ];

  const preview = buildCalendarPreview(txs, events, new Date(2026, 11, 18));
  assert.equal(preview.days.length, 31);
  // Dec 1, 2026 is Tuesday -> Monday-first grid has 1 leading empty day
  assert.equal(preview.leadingEmptyDays, 1);
  const day18 = preview.days[17];
  assert.equal(day18.isToday, true);
  assert.deepEqual(day18.dots, ['bill', 'expense']);
  assert.equal(day18.items.length, 3);
});

if (failures > 0) {
  process.exit(1);
}
