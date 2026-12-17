// Planning 3.0 P0-04 / P8-02 forecast benchmark on synthetic data. Run: npx tsx docs/audits/planning-3-0/benchmark.ts
import { performance } from 'node:perf_hooks';
import type { Account, RecurringTransaction, Transaction } from '../../../types';
import { forecastFromData } from '../../../utils/forecastModel';
import { makeConverter } from '../../../utils/scheduleModel';

const today = new Date(2026, 11, 8);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOffset = (n: number) => iso(new Date(2026, 11, 8 + n));
const eur = makeConverter('EUR', { EUR: 1 });
const accountsFor = (n: number): Account[] => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, name: `A${i}`, type: i % 3 === 2 ? 'Savings' : 'Checking', balance: 5000, currency: 'EUR' }));
const p = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];

const rows: string[] = ['| ledger rows | series | accounts | horizon | p50 ms | p95 ms | events |', '|---|---|---|---|---|---|---|'];
for (const [txCount, seriesCount, accountCount, horizonDays] of [
  [1000, 100, 5, 90], [10000, 100, 5, 365], [50000, 100, 5, 365], [10000, 1000, 5, 365], [10000, 100, 20, 730], [10000, 100, 1, 1095],
] as const) {
  const accounts = accountsFor(accountCount);
  const transactions: Transaction[] = Array.from({ length: txCount }, (_, i) => ({
    id: `t${i}`, accountId: `a${i % accountCount}`, date: dayOffset(-(i % 1500)), description: 'Purchase', merchant: `M${i % 200}`,
    amount: i % 10 === 0 ? 900 : -25, category: 'Food', type: i % 10 === 0 ? 'income' : 'expense', currency: 'EUR',
  } as Transaction));
  const recurring: RecurringTransaction[] = Array.from({ length: seriesCount }, (_, i) => ({
    id: `r${i}`, accountId: `a${i % accountCount}`, description: `Series ${i}`, amount: 10 + i, type: i % 7 === 0 ? 'income' : 'expense', currency: 'EUR',
    frequency: i % 4 === 0 ? 'weekly' : 'monthly', startDate: '2025-01-01', nextDueDate: dayOffset(i % 28), weekendAdjustment: 'on',
  }));
  const end = new Date(2026, 11, 8 + horizonDays);
  const times: number[] = [];
  let events = 0;
  for (let run = 0; run < 7; run++) {
    const t0 = performance.now();
    const proj = forecastFromData({ recurring, overrides: [], bills: [], accounts, transactions, loanPaymentOverrides: {} }, accounts, [], [], today, end, eur);
    times.push(performance.now() - t0);
    events = proj.events.length;
  }
  rows.push(`| ${txCount} | ${seriesCount} | ${accountCount} | ${horizonDays}d | ${p(times, 0.5).toFixed(1)} | ${p(times, 0.95).toFixed(1)} | ${events} |`);
}
console.log(rows.join('\n'));
