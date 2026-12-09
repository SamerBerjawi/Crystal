// A&T 3.0 AT-003 / AT-804 baseline on synthetic data. Run: npx tsx docs/audits/accounts-transactions-3-0/benchmark.ts
import { performance } from 'node:perf_hooks';
import type { Account, Transaction } from '../../../types';
import { calculateAccountTotals, setMainCurrency } from '../../../utils';
import { buildDisplayTransactions, computeLedgerSummaryTotals } from '../../../utils/transactionsLedgerModel';
import { actualAnalyticsTransactions, collectReversedTransactionIds } from '../../../utils/balanceEngine';
import { previewChanges } from '../../../utils/rulesModel';
import type { TransactionRule } from '../../../types';

setMainCurrency('EUR');
const p = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];
const day = (n: number) => { const d = new Date(2026, 11, 9 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const time = (fn: () => unknown, runs = 7) => { const t: number[] = []; for (let i = 0; i < runs; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); } return [p(t, 0.5), p(t, 0.95)].map(v => v.toFixed(1)); };

const rows = ['| rows | accounts | rules | display p50/p95 ms | summary p50/p95 | analytics+reversal p50/p95 | account totals p50/p95 | rule preview p50/p95 |', '|---|---|---|---|---|---|---|---|'];
for (const [n, accountCount, ruleCount] of [[1000, 5, 20], [10000, 10, 50], [50000, 20, 200]] as const) {
  const accounts: Account[] = Array.from({ length: accountCount }, (_, i) => ({ id: `a${i}`, name: `A${i}`, type: i % 4 === 3 ? 'Credit Card' : 'Checking', balance: 5000, currency: i % 5 === 4 ? 'USD' : 'EUR' }));
  const accountMap = Object.fromEntries(accounts.map(a => [a.id, a]));
  const txs: Transaction[] = Array.from({ length: n }, (_, i) => ({
    id: `t${i}`, accountId: `a${i % accountCount}`, date: day(i % 1500), description: i % 97 === 0 ? 'Card return' : `Purchase ${i % 300}`, merchant: `M${i % 400}`,
    amount: i % 10 === 0 ? 900 : -((i % 50) + 0.45), category: `C${i % 30}`, type: i % 10 === 0 ? 'income' : 'expense', currency: accounts[i % accountCount].currency,
    ...(i % 13 === 0 ? { transferId: `x${Math.floor(i / 2)}` } : {}), ...(i % 211 === 0 ? { isPending: true } : {}),
  } as Transaction));
  const rules: TransactionRule[] = Array.from({ length: ruleCount }, (_, i) => ({ id: `r${i}`, name: `R${i}`, isActive: true, priority: i,
    conditions: [{ field: 'description', operator: 'contains', value: `purchase ${i}` }], actions: [{ field: 'category', value: `Rule ${i}` }] } as TransactionRule));
  let display: ReturnType<typeof buildDisplayTransactions> = [];
  const d = time(() => { display = buildDisplayTransactions(txs, accountMap, accounts); });
  const s = time(() => computeLedgerSummaryTotals(display));
  const a = time(() => { actualAnalyticsTransactions(txs, '2026-12-09'); collectReversedTransactionIds(txs); });
  const t = time(() => calculateAccountTotals(accounts, txs, {}));
  const r = time(() => previewChanges(txs, rules), 3);
  rows.push(`| ${n} | ${accountCount} | ${ruleCount} | ${d.join(' / ')} | ${s.join(' / ')} | ${a.join(' / ')} | ${t.join(' / ')} | ${r.join(' / ')} |`);
}
console.log(rows.join('\n'));
