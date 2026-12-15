import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Category, RecurringTransaction, Transaction } from '../../types';
import { computeAccountLiquidity } from '../../utils/forecastLiquidity';
import { NO_ASSUMPTIONS, forecastFromData, forecastScopeAccounts, rangeEnd } from '../../utils/forecastModel';
import { makeConverter } from '../../utils/scheduleModel';

const TODAY = new Date('2026-06-15T12:00:00Z');
const CATS: Category[] = [{ id: 'c-gen', name: 'General', color: '#2F6F4E', classification: 'expense', subCategories: [] }];

function buildSyntheticDataset(txCount: number, seriesCount: number, accountCount: number) {
  const accounts: Account[] = Array.from({ length: accountCount }, (_, i) => ({
    id: `acc-${i}`,
    name: `Account ${i + 1}`,
    type: i % 2 === 0 ? 'Checking' : 'Savings',
    currency: 'EUR',
    balance: 2000 + i * 250,
    includeInAnalytics: true,
    status: 'open',
    isPrimary: i < 5,
  }));

  const transactions: Transaction[] = Array.from({ length: txCount }, (_, i) => ({
    id: `tx-${i}`,
    accountId: accounts[i % accountCount].id,
    date: `2026-0${(i % 5) + 1}-${String((i % 28) + 1).padStart(2, '0')}`,
    description: `Ledger item ${i}`,
    category: 'General',
    type: i % 7 === 0 ? 'income' : 'expense',
    amount: i % 7 === 0 ? 450 : -(12 + (i % 80)),
    currency: 'EUR',
  }));

  const recurringTransactions: RecurringTransaction[] = Array.from({ length: seriesCount }, (_, i) => ({
    id: `rt-${i}`,
    description: `Recurring series ${i}`,
    amount: i % 5 === 0 ? 600 : -(15 + (i % 90)),
    currency: 'EUR',
    category: 'General',
    type: i % 5 === 0 ? 'income' : 'expense',
    frequency: i % 12 === 0 ? 'yearly' : i % 3 === 0 ? 'weekly' : 'monthly',
    weekendAdjustment: 'on',
    startDate: '2026-01-01',
    nextDueDate: `2026-07-${String((i % 28) + 1).padStart(2, '0')}`,
    accountId: accounts[i % accountCount].id,
  }));

  return { accounts, transactions, recurringTransactions };
}

function measureRuns(fn: () => void, iterations = 3): { p50: number; p95: number } {
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor((times.length - 1) * 0.5)];
  const p95 = times[Math.min(times.length - 1, Math.floor((times.length - 1) * 0.95))];
  return { p50: Math.round(p50 * 10) / 10, p95: Math.round(p95 * 10) / 10 };
}

test('P8-02: Planning 3.0 Forecast & Liquidity benchmarks across 1k/10k/50k rows, 100/1k series, 1/5/20 accounts, 90d/1Y/2Y/5Y', () => {
  const convert = makeConverter('EUR');
  const results: { label: string; p50Ms: number; p95Ms: number; days: number; events: number }[] = [];

  const cases: { label: string; tx: number; series: number; accs: number; horizonDays: number; budgetMs: number }[] = [
    { label: '1k rows / 100 series / 1 acc / 90d', tx: 1000, series: 100, accs: 1, horizonDays: 90, budgetMs: 350 },
    { label: '10k rows / 100 series / 5 accs / 1Y', tx: 10000, series: 100, accs: 5, horizonDays: 365, budgetMs: 1200 },
    { label: '50k rows / 1k series / 20 accs / 2Y', tx: 50000, series: 1000, accs: 20, horizonDays: 730, budgetMs: 5000 },
    { label: '10k rows / 100 series / 5 accs / 5Y', tx: 10000, series: 100, accs: 5, horizonDays: 1825, budgetMs: 3000 },
  ];

  const memBefore = process.memoryUsage().heapUsed;
  for (const c of cases) {
    const ds = buildSyntheticDataset(c.tx, c.series, c.accs);
    const scope = forecastScopeAccounts(ds.accounts, ds.accounts.map(a => a.id));
    const end = c.horizonDays === 90 ? rangeEnd('90', TODAY)
      : c.horizonDays === 365 ? rangeEnd('1Y', TODAY)
      : new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + c.horizonDays);

    let lastDays = 0;
    let lastEvents = 0;
    const timing = measureRuns(() => {
      const proj = forecastFromData(
        {
          recurring: ds.recurringTransactions,
          overrides: [],
          bills: [],
          invoices: [],
          categories: CATS,
          accounts: ds.accounts,
          transactions: ds.transactions,
          loanPaymentOverrides: {},
        },
        scope,
        [],
        [],
        TODAY,
        end,
        convert,
        NO_ASSUMPTIONS,
      );
      computeAccountLiquidity({ projection: proj, accounts: scope, globalCushion: 500, convert });
      lastDays = proj.days.length;
      lastEvents = proj.events.length;
    }, c.tx >= 50000 ? 2 : 3);

    results.push({ label: c.label, p50Ms: timing.p50, p95Ms: timing.p95, days: lastDays, events: lastEvents });
    assert.ok(lastDays >= c.horizonDays, `${c.label}: expected >=${c.horizonDays} projected days (no silent truncation), got ${lastDays}`);
    assert.ok(timing.p95 <= c.budgetMs, `${c.label}: p95 ${timing.p95}ms exceeded ${c.budgetMs}ms budget`);
  }

  const heapDeltaMb = Math.round(((process.memoryUsage().heapUsed - memBefore) / (1024 * 1024)) * 10) / 10;
  console.log('P8-02_BENCHMARK_SUMMARY', JSON.stringify({ heapDeltaMb, results }));
});
