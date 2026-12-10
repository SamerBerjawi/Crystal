import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, RecurringTransactionOverride, Transaction } from '../../types';
import { convertCurrency } from '../../utils';
import { reconcileCreditCardStatements } from '../../utils/creditCardModel';
import { computeCreditCardAccountMetrics } from '../../utils/accountDetailModel';
import { computeLedgerSummaryTotals } from '../../utils/transactionsLedgerModel';
import { buildOccurrences } from '../../utils/scheduleModel';
import { applyOccurrenceAction } from '../../utils/occurrenceOverrides';

/* A&T 3.0 Phase 5 acceptance (roadmap §6, A72-A77): cards, against the existing engines. Loans A78-A83 are covered by
 * financialCoreIntegrity (M01-M19, REVIEW-002/004), earlyPayment and planning3Overrides; see the Phase 5 gate entry. */

const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(y, m - 1, day); };
const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 5000, currency: 'EUR', isPrimary: true };
const card: Account = { id: 'cc', name: 'Card', type: 'Credit Card', balance: 0, currency: 'EUR', statementStartDate: 1, paymentDate: 15, settlementAccountId: 'chk', creditLimit: 2000 };
const tx = (id: string, accountId: string, date: string, amount: number, over: Partial<Transaction> = {}): Transaction =>
  ({ id, accountId, date, description: id, amount, category: 'Shopping', type: amount < 0 ? 'expense' : 'income', currency: 'EUR', ...over });
const oct = (rec: NonNullable<ReturnType<typeof reconcileCreditCardStatements>>) => rec.statements.find(s => s.startIso === '2026-10-01')!;
const settle = (key: string, date: string, amount: number) => [
  tx(`${key}-o`, 'chk', date, -amount, { category: 'Transfer', transferId: key }),
  tx(`${key}-i`, 'cc', date, amount, { category: 'Transfer', transferId: key }),
];

test('A72 card purchase 100 then settlement 100: spending counted once, the settlement is a move', () => {
  const rows = [tx('buy', 'cc', '2026-10-05', -100), ...settle('s1', '2026-11-15', 100)];
  const ledger = computeLedgerSummaryTotals(rows.map(row => ({ ...row, isTransfer: !!row.transferId })) as never, '2026-11-20');
  assert.deepEqual([ledger.totalExpense, ledger.totalIncome], [100, 0]);
  const rec = reconcileCreditCardStatements(card, rows, d('2026-11-20'), convertCurrency)!;
  assert.deepEqual([rec.previous.statementDebt, rec.previous.remainingDue, rec.previous.status], [100, 0, 'paid']);
});

test('A73 statement 1250 partly paid 500: 750 still owed, and only 750 is forecast', () => {
  const rows = [tx('buy', 'cc', '2026-10-05', -1250), ...settle('s1', '2026-11-10', 500)];
  const rec = reconcileCreditCardStatements(card, rows, d('2026-11-12'), convertCurrency)!;
  assert.deepEqual([oct(rec).remainingDue, oct(rec).status], [750, 'partial']);
  const due = buildOccurrences({ recurring: [], overrides: [], bills: [], accounts: [chk, { ...card, balance: -750 }], transactions: rows, from: d('2026-11-12'), to: d('2026-12-31'), today: d('2026-11-12'), includeSynthetic: true })
    .filter(o => o.sourceId.startsWith('cc-pmt-cc'));
  assert.deepEqual(due.map(o => [o.date, o.amount]), [['2026-11-16', 750]], 'Nov 15 is a Sunday: paid the next working day');
});

test('A74 one payment across two statements is capped by what each owed, never allocated twice', () => {
  const rows = [tx('sep', 'cc', '2026-09-05', -300), tx('oct', 'cc', '2026-10-05', -400), ...settle('s1', '2026-11-10', 1000)];
  const rec = reconcileCreditCardStatements(card, rows, d('2026-11-12'), convertCurrency)!;
  const paid = rec.statements.reduce((sum, s) => sum + s.amountPaid, 0);
  assert.equal(paid, 700, 'statements take only what they owed');
  assert.equal(rec.statements.filter(s => s.statementDebt > 0).every(s => s.remainingDue === 0), true);
  assert.equal(rec.unallocatedCredit, 300, 'the rest is credit on the card, not a second allocation');
});

test('A75 refund larger than the statement: a credit, no invented spending or income', () => {
  const rows = [tx('buy', 'cc', '2026-10-05', -100), tx('refund', 'cc', '2026-10-20', 150)];
  const rec = reconcileCreditCardStatements(card, rows, d('2026-11-12'), convertCurrency)!;
  assert.deepEqual([oct(rec).statementDebt, oct(rec).status], [0, 'credit']);
  const ledger = computeLedgerSummaryTotals(rows.map(row => ({ ...row, isTransfer: false })) as never, '2026-11-12');
  assert.equal(ledger.totalExpense - ledger.totalIncome, -50, 'net effect is the 50 refunded over, nothing more');
});

test('A76 a pending hold is not owed yet, and available credit never counts as cash', () => {
  const booked = { ...card, balance: -300 };
  const rows = [tx('hold', 'cc', '2026-11-11', -80, { isPending: true })];
  const metrics = computeCreditCardAccountMetrics(booked, rows, { referenceDate: d('2026-11-12') });
  assert.deepEqual([metrics.balanceOwed, metrics.availableCredit], [300, 1700]);
});

test('A77 moving a card payment date changes the expected date, keeps the original and survives reload', () => {
  const rows = [tx('buy', 'cc', '2026-10-05', -400)];
  const accounts = [chk, { ...card, balance: -400 }];
  const build = (overrides: RecurringTransactionOverride[]) => buildOccurrences({ recurring: [], overrides, bills: [], accounts, transactions: rows, from: d('2026-11-12'), to: d('2026-12-31'), today: d('2026-11-12'), includeSynthetic: true })
    .filter(o => o.sourceId.startsWith('cc-pmt-cc'));
  const target = build([])[0];
  const r = applyOccurrenceAction(undefined, { sourceId: target.sourceId, originalDate: target.originalDate, source: { amount: target.amount, date: target.date, accountId: target.accountId } }, { type: 'edit', date: '2026-11-20' }, new Date());
  assert.ok(r.ok && r.override);
  const moved = build(JSON.parse(JSON.stringify([r.override])))[0];
  assert.deepEqual([moved.date, moved.originalDate, moved.amount], ['2026-11-20', target.originalDate, 400]);
});
