import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, BillPayment, RecurringTransaction, Transaction } from '../../types';
import { buildOccurrences, matchPaidDetailed } from '../../utils/scheduleModel';
import { reconcileLinkedObligationsOnTxChange, type ForecastData } from '../../utils/forecastModel';

/* Planning 3.0 P1-04: reconciliation integrity on the existing matchPaidDetailed engine (A28–A32). */

const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(y, m - 1, day); };
const TODAY = d('2026-12-08');
const chk: Account = { id: 'chk', name: 'Checking', type: 'Checking', balance: 0, currency: 'EUR' };
const pay = (id: string, amount: number, date: string, over: Partial<Transaction> = {}): Transaction =>
  ({ id, accountId: 'chk', date, description: 'Water Co', merchant: 'Water Co', amount: -amount, category: 'Utilities', type: 'expense', currency: 'EUR', ...over } as Transaction);
const bill = (over: Partial<BillPayment> = {}): BillPayment =>
  ({ id: 'water', description: 'Water Co', merchant: 'Water Co', amount: -100, type: 'payment', currency: 'EUR', dueDate: '2026-12-20', status: 'unpaid', accountId: 'chk', ...over });
const build = (bills: BillPayment[], transactions: Transaction[], recurring: RecurringTransaction[] = []) =>
  buildOccurrences({ recurring, overrides: [], bills, accounts: [chk], transactions, from: TODAY, to: d('2027-01-31'), today: TODAY, includeSynthetic: false });

test('A28 a €100 bill paid €40 (linked) leaves €60 open; the full €100 later closes it', () => {
  const partial = build([bill({ linkedTransactionId: 'p40' })], [pay('p40', 40, '2026-12-06')])[0];
  assert.deepEqual([partial.status === 'paid', partial.amount, partial.allocatedAmount], [false, 60, 40]);
  const full = build([bill({ linkedTransactionId: 'p100' })], [pay('p100', 100, '2026-12-06')])[0];
  assert.equal(full.status, 'paid');
});

test('A28 / P2-03 two separate payments (€40 then €60) settle one bill in full', () => {
  const txs = [pay('p40', 40, '2026-12-06'), pay('p60', 60, '2026-12-07')];
  // Only the first linked: €60 still open, the second payment is not guessed.
  const one = build([bill({ linkedTransactionId: 'p40' })], txs)[0];
  assert.deepEqual([one.status === 'paid', one.amount], [false, 60]);
  const both = build([bill({ linkedTransactionId: 'p40', linkedTransactionIds: ['p60'] })], txs);
  assert.equal(both.length, 1);
  assert.equal(both[0].status, 'paid');
});

test('P2-03 the same payment linked twice counts once; an overpaying second link allocates only what is left', () => {
  const twice = build([bill({ linkedTransactionId: 'p40', linkedTransactionIds: ['p40'] })], [pay('p40', 40, '2026-12-06')])[0];
  assert.deepEqual([twice.status === 'paid', twice.amount], [false, 60]);
  const { allocations } = matchPaidDetailed(
    [{ key: 'water', sourceId: 'water', originalDate: '2026-12-20', date: '2026-12-20', amount: 100, currency: 'EUR', type: 'payment', accountId: 'chk', merchant: 'Water Co', bill: bill({ linkedTransactionId: 'p40', linkedTransactionIds: ['p90'] }) }],
    [pay('p40', 40, '2026-12-06'), pay('p90', 90, '2026-12-07')], new Map(),
  );
  assert.deepEqual([allocations.get('water')?.status, allocations.get('water')?.allocatedAmount], ['paid', 100]);
});

test('P2-03 deleting one of two linked payments leaves the bill part paid with the other link', () => {
  const settled = bill({ status: 'paid', linkedTransactionId: 'p40', linkedTransactionIds: ['p60'], resolvedDate: '2026-12-07' });
  const after = reconcileLinkedObligationsOnTxChange([settled], [], [pay('p40', 40, '2026-12-06')], ['p60'], [chk], TODAY).bills[0];
  assert.deepEqual([after.status, after.paidAmount, after.linkedTransactionId, after.linkedTransactionIds], ['partial', 40, 'p40', undefined]);
  const first = reconcileLinkedObligationsOnTxChange([settled], [], [pay('p60', 60, '2026-12-07')], ['p40'], [chk], TODAY).bills[0];
  assert.deepEqual([first.status, first.paidAmount, first.linkedTransactionId], ['partial', 60, 'p60']);
});

test('A29 one €120 payment against two €100 bills never allocates more than €120', () => {
  const a = { key: 'a|2026-12-05', sourceId: 'a', originalDate: '2026-12-05', date: '2026-12-05', amount: 100, currency: 'EUR' as const, type: 'payment' as const, accountId: 'chk', merchant: 'Water Co', bill: bill({ id: 'a', linkedTransactionId: 'p120' }) };
  const b = { ...a, key: 'b|2026-12-05', sourceId: 'b', bill: bill({ id: 'b', linkedTransactionId: 'p120' }) };
  const { allocations } = matchPaidDetailed([a, b], [pay('p120', 120, '2026-12-06')], new Map());
  const total = [...allocations.values()].reduce((s, x) => s + x.allocatedAmount, 0);
  assert.ok(total <= 120.005, `allocated ${total}`);
});

test('A30 a pending payment does not settle; once booked it settles once', () => {
  const pending = build([bill({ linkedTransactionId: 'p' })], [pay('p', 100, '2026-12-06', { isPending: true })])[0];
  assert.notEqual(pending.status, 'paid');
  const booked = build([bill({ linkedTransactionId: 'p' })], [pay('p', 100, '2026-12-06')]);
  assert.equal(booked.length, 1);
  assert.equal(booked[0].status, 'paid');
});

test('A31 deleting a linked payment reopens the bill; a manual terminal state is respected', () => {
  const linked = bill({ status: 'paid', linkedTransactionId: 'p', resolvedDate: '2026-12-06' });
  const deleted = reconcileLinkedObligationsOnTxChange([linked], [], [], ['p'], [chk], TODAY);
  assert.equal(deleted.bills[0].status, 'unpaid');
  const withheld = bill({ status: 'withheld', linkedTransactionId: 'p' });
  assert.equal(reconcileLinkedObligationsOnTxChange([withheld], [], [], ['p'], [chk], TODAY).bills[0].status, 'withheld');
});

test('A32 an ambiguous merchant/amount/date is not auto-matched to the wrong series', () => {
  const s1: RecurringTransaction = { id: 's1', accountId: 'chk', description: 'Gym', merchant: 'Gym', amount: 30, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2026-12-05', weekendAdjustment: 'on' };
  const s2: RecurringTransaction = { ...s1, id: 's2', description: 'Gym (partner)' };
  const list = build([], [pay('g', 30, '2026-12-05', { merchant: 'Gym', description: 'Gym' })], [s1, s2]).filter(o => o.originalDate === '2026-12-05');
  assert.ok(list.filter(o => o.status === 'paid').length <= 1, 'one payment settled two series');
});

test('P2-03 manual match: candidates, link two payments to settle, unlink back to part paid and to open', async () => {
  const { paymentCandidates: billPaymentCandidates, linkBillPayment, unlinkBillPayment } = await import('../../utils/manualMatch');
  const txs = [
    pay('p40', 40, '2026-12-06'),
    pay('p60', 60, '2026-12-07'),
    pay('far', 60, '2026-09-01'),
    pay('future', 60, '2026-12-30'),
    pay('pend', 60, '2026-12-05', { isPending: true }),
    pay('other', 60, '2026-12-05', { accountId: 'sav' }),
    pay('series', 60, '2026-12-05', { recurringSourceId: 'gym' }),
    { ...pay('refund', 60, '2026-12-05'), amount: 60 },
  ];
  const open = bill();
  const o = build([open], txs)[0];
  const ids = billPaymentCandidates(o, txs, [open], TODAY).map(tx => tx.id);
  assert.deepEqual(ids, ['p60', 'p40']);
  // A payment another bill already holds is not offered.
  assert.deepEqual(billPaymentCandidates(o, txs, [open, bill({ id: 'gas', linkedTransactionId: 'p60' })], TODAY).map(tx => tx.id), ['p40']);

  const first = linkBillPayment(open, 'p40', txs, [chk], TODAY);
  assert.deepEqual([first.status, first.paidAmount, first.linkedTransactionId], ['partial', 40, 'p40']);
  const second = linkBillPayment(first, 'p60', txs, [chk], TODAY);
  assert.deepEqual([second.status, second.linkedTransactionId, second.linkedTransactionIds], ['paid', 'p40', ['p60']]);
  assert.equal(build([second], txs)[0].status, 'paid');

  // Saving merges into the stored bill (upsertEntity), so cleared fields must be explicit.
  const { upsertEntity } = await import('../../utils/collection');
  const save = (stored: BillPayment, next: BillPayment) => upsertEntity([stored], next)[0];
  const back = save(second, unlinkBillPayment(second, 'p40', txs, [chk], TODAY));
  assert.deepEqual([back.status, back.paidAmount, back.linkedTransactionId, back.linkedTransactionIds], ['partial', 60, 'p60', undefined]);
  const reopened = save(back, unlinkBillPayment(back, 'p60', txs, [chk], TODAY));
  assert.deepEqual([reopened.status, reopened.paidAmount, reopened.linkedTransactionId, reopened.resolvedDate], ['unpaid', undefined, undefined, undefined]);
});

test('P2-03 undo after a manual match restores the open bill through the merging save', async () => {
  const { explicitBillLinks, linkBillPayment } = await import('../../utils/manualMatch');
  const { upsertEntity } = await import('../../utils/collection');
  const open = bill();
  const linked = upsertEntity([open], linkBillPayment(open, 'p40', [pay('p40', 40, '2026-12-06')], [chk], TODAY))[0];
  assert.equal(linked.linkedTransactionId, 'p40');
  const undone = upsertEntity([linked], explicitBillLinks(open))[0];
  assert.deepEqual([undone.status, undone.linkedTransactionId, undone.paidAmount], ['unpaid', undefined, undefined]);
});

test('P2-03 manual match of a recurring payment: candidates, explicit link settles that occurrence, next due moves on', async () => {
  const { paymentCandidates, linkSeriesPayment } = await import('../../utils/manualMatch');
  const { nextDueAfterPosting } = await import('../../utils/scheduleModel');
  const gym: RecurringTransaction = { id: 'gym', accountId: 'chk', description: 'Gym', merchant: 'Gym', amount: 30, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2026-12-05', weekendAdjustment: 'on' };
  // Booked under another name, so the automatic matcher does not take it.
  const txs = [
    pay('g', 30, '2026-12-06', { merchant: 'FIT CLUB 123', description: 'FIT CLUB 123' }),
    pay('usd', 30, '2026-12-06', { currency: 'USD' }),
    pay('adj', 30, '2026-12-06', { isBalanceAdjustment: true }),
    pay('mine', 30, '2026-12-06', { recurringSourceId: 'other' }),
  ];
  const before = build([], txs, [gym]);
  const dec = before.find(o => o.originalDate === '2026-12-05')!;
  assert.notEqual(dec.status, 'paid');
  assert.deepEqual(paymentCandidates(dec, txs, [], TODAY).map(tx => tx.id), ['g']);

  const linked = txs.map(tx => (tx.id === 'g' ? linkSeriesPayment(tx, dec) : tx));
  // Settled before today, so it leaves the list (paid past items are not listed); January stays open.
  const after = build([], linked, [gym]);
  assert.deepEqual(after.map(o => [o.originalDate, o.status]), [['2027-01-05', 'upcoming']]);
  assert.equal(nextDueAfterPosting(dec, before), '2027-01-05');
});

test('P2-03 posting part of a recurring payment keeps the rest open; a second post settles it', async () => {
  const { coversOccurrence } = await import('../../utils/scheduleModel');
  const power: RecurringTransaction = { id: 'power', accountId: 'chk', description: 'Power', merchant: 'Power', amount: 120, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2026-12-07', weekendAdjustment: 'on' };
  const link = { recurringSourceId: 'power', recurringOccurrenceDate: '2026-12-07' };
  const dec = build([], [], [power]).find(o => o.originalDate === '2026-12-07')!;
  assert.equal(coversOccurrence(dec, -40), false);
  // The series is not moved on, so the occurrence stays listed with €80 left.
  const part = build([], [pay('a', 40, '2026-12-08', link)], [power]).find(o => o.originalDate === '2026-12-07')!;
  assert.deepEqual([part.amount, part.allocatedAmount, part.status === 'paid'], [80, 40, false]);
  assert.equal(coversOccurrence(part, -80), true);
  const both = build([], [pay('a', 40, '2026-12-08', link), pay('b', 80, '2026-12-08', link)], [power]);
  assert.equal(both.find(o => o.originalDate === '2026-12-07'), undefined, 'settled, so no longer listed');
  assert.equal(coversOccurrence({ amount: 120 }, -119.995), true);
});

test('P2-03 ambiguity: a payment that fits two series about equally carries the other as an alternative', async () => {
  const { findSyncedBillMatches, AMBIGUITY_MARGIN } = await import('../../hooks/useSyncedBillMatcher');
  const s1: RecurringTransaction = { id: 's1', accountId: 'chk', description: 'Gym', merchant: 'Gym', amount: 30, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-05', nextDueDate: '2026-12-05', weekendAdjustment: 'on' };
  const s2: RecurringTransaction = { ...s1, id: 's2', description: 'Gym (partner)' };
  const power: RecurringTransaction = { ...s1, id: 'power', description: 'Power Co', merchant: 'Power Co', amount: 120 };
  const gymTx = pay('g', 30, '2026-12-05', { merchant: 'Gym', description: 'Gym' });
  const powerTx = pay('p', 120, '2026-12-05', { merchant: 'Power Co', description: 'Power Co' });

  const [tie] = findSyncedBillMatches([gymTx], [s1, s2], [], [], undefined, TODAY);
  assert.ok(tie, 'a suggestion is still made');
  assert.equal(tie.alternatives?.length, 1);
  assert.ok(Math.abs(tie.matchScore - tie.alternatives![0].score) <= AMBIGUITY_MARGIN);
  assert.notEqual(tie.alternatives![0].id, tie.id);

  const [clear] = findSyncedBillMatches([powerTx], [s1, s2, power], [], [], undefined, TODAY);
  assert.equal(clear.recurringItem?.id, 'power');
  assert.equal(clear.alternatives, undefined);

  // A pairing the user dismissed is not offered as an alternative.
  const other = tie.alternatives![0].id;
  const [afterDismiss] = findSyncedBillMatches([gymTx], [s1, s2], [], [other], undefined, TODAY);
  assert.equal(afterDismiss.alternatives, undefined);
});

test('P2-03 bank sync never suggests a payment for a cycle that is already settled', async () => {
  const { findSyncedBillMatches } = await import('../../hooks/useSyncedBillMatcher');
  // December was posted, so the series has moved on to January.
  const fit: RecurringTransaction = { id: 'fit', accountId: 'chk', description: 'FitLife', merchant: 'FitLife', amount: 45, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-07', nextDueDate: '2027-01-07', weekendAdjustment: 'on' };
  const lateDecember = pay('x', 45, '2026-12-08', { merchant: 'FitLife', description: 'FitLife' });
  assert.deepEqual(findSyncedBillMatches([lateDecember], [fit], [], [], undefined, TODAY), []);
  // While December is still open, the same payment is suggested for it.
  const [open] = findSyncedBillMatches([lateDecember], [{ ...fit, nextDueDate: '2026-12-07' }], [], [], undefined, TODAY);
  assert.equal(open?.matchedDate, '2026-12-07');
});

test('P2-03 bank sync never offers a payment a bill already holds for another item', async () => {
  const { findSyncedBillMatches } = await import('../../hooks/useSyncedBillMatcher');
  const series: RecurringTransaction = { id: 'lum', accountId: 'chk', description: 'Luminus', merchant: 'Luminus', amount: 120, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-07', nextDueDate: '2026-12-07', weekendAdjustment: 'on' };
  const tx = pay('t', 120, '2026-12-07', { merchant: 'Luminus', description: 'Luminus' });
  assert.equal(findSyncedBillMatches([tx], [series], [], [], undefined, TODAY).length, 1);
  const held = bill({ id: 'lum-bill', description: 'Luminus', amount: -120, dueDate: '2026-12-07', status: 'paid', linkedTransactionId: 't' });
  assert.deepEqual(findSyncedBillMatches([tx], [series], [held], [], undefined, TODAY), []);
  // Also when it is the second of several payments on the bill.
  const second = bill({ id: 'lum-bill', status: 'paid', linkedTransactionId: 'other', linkedTransactionIds: ['t'] });
  assert.deepEqual(findSyncedBillMatches([tx], [series], [second], [], undefined, TODAY), []);
});

test('P2-03 approving bank-sync matches: part payments add up, due date stays, series waits until covered, undo restores', async () => {
  const { planBillMatches } = await import('../../hooks/useSyncedBillMatcher');
  const { restoreOf, explicitBillLinks } = await import('../../utils/manualMatch');
  const { upsertEntity } = await import('../../utils/collection');
  const held = bill({ linkedTransactionId: 'p40', status: 'partial' as BillPayment['status'] });
  const p40 = pay('p40', 40, '2026-12-06');
  const p60 = pay('p60', 60, '2026-12-07', { category: '' });
  const s = (over: object) => ({ id: 's', transaction: p60, itemType: 'bill' as const, billItem: held, matchScore: 90, amountDiff: 0, amountDiffPercent: 0, daysDiff: 0, matchedDate: '2026-12-20', matchedAmount: 100, matchedName: 'Water Co', ...over });
  const plan = planBillMatches([s({})], [p40, p60], [], [held], [chk], TODAY);
  assert.deepEqual([plan.bills[0].linkedTransactionId, plan.bills[0].linkedTransactionIds, plan.bills[0].status, plan.bills[0].dueDate], ['p40', ['p60'], 'paid', '2026-12-20']);
  assert.equal(plan.transactions[0].category, 'Bills & Utilities');
  // Undo through the merging save puts the bill back exactly (the second link is cleared).
  const restored = upsertEntity([plan.bills[0]], explicitBillLinks(held))[0];
  assert.deepEqual(billLinksOf(restored), ['p40']);

  const gym: RecurringTransaction = { id: 'gym', accountId: 'chk', description: 'Gym', amount: 45, type: 'expense', currency: 'EUR', frequency: 'monthly', startDate: '2026-01-07', nextDueDate: '2026-12-07', weekendAdjustment: 'on' };
  const part = pay('g20', 20, '2026-12-07');
  const rest = pay('g25', 25, '2026-12-08');
  const r = (tx: Transaction) => s({ id: tx.id, transaction: tx, itemType: 'recurring', billItem: undefined, recurringItem: gym, matchedDate: '2026-12-07' });
  const partPlan = planBillMatches([r(part)], [part], [gym], [], [chk], TODAY);
  assert.equal(partPlan.series.length, 0, 'a part payment leaves the occurrence open');
  const both = planBillMatches([r(part), r(rest)], [part, rest], [gym], [], [chk], TODAY);
  assert.equal(both.series[0].nextDueDate, '2027-01-07');
  // Undo: the added link fields are cleared even though saves merge.
  const linked = both.transactions.find(t => t.id === 'g20')!;
  const back = { ...linked, ...restoreOf(part, linked) };
  assert.equal(back.recurringSourceId, undefined);
  assert.equal(back.recurringOccurrenceDate, undefined);
});

const billLinksOf = (b: BillPayment) => [b.linkedTransactionId, ...(b.linkedTransactionIds ?? [])].filter(Boolean);

test('P2-03 preview reflects a partial match without booking the payment twice or changing the inputs', async () => {
  const { previewBillMatch } = await import('../../hooks/useSyncedBillMatcher');
  const { forecastFromData } = await import('../../utils/forecastModel');
  const tx = pay('p40', 40, '2026-12-06');
  const target = bill();
  const data = { recurring: [], overrides: [], bills: [target], accounts: [chk], transactions: [tx] };
  const project = (input: ForecastData) => forecastFromData(input, [chk], [], [], TODAY, d('2027-01-08'), amount => amount);
  const suggestion = {
    id: 'preview', transaction: tx, itemType: 'bill' as const, billItem: target, matchScore: 90,
    amountDiff: -60, amountDiffPercent: 60, daysDiff: 14, matchedDate: target.dueDate,
    matchedAmount: 100, matchedName: target.description,
  };
  const before = project(data);
  const impact = previewBillMatch(suggestion, data, TODAY, before, project);
  assert.equal(impact.endBefore, -100);
  assert.equal(impact.endAfter, -60);
  assert.equal(impact.lowestAfter?.value, -60);
  assert.equal(target.linkedTransactionId, undefined);
  assert.equal(data.transactions.length, 1);
});

test('P2-03 a reopened bill explains deletion, reversal or a reduced ledger payment', async () => {
  const { describeOccurrence } = await import('../../utils/eventDetail');
  const settled = bill({ status: 'paid', linkedTransactionId: 'original' });
  const original = pay('original', 100, '2026-12-07');
  for (const [transactions, deleted, explanation] of [
    [[], [original.id], 'A linked payment was deleted.'],
    [[{ ...original, isReversed: true }], [], 'A linked payment was reversed.'],
    [[{ ...original, amount: -40 }], [], 'The linked ledger payments now cover less of this bill.'],
  ] as const) {
    const next = reconcileLinkedObligationsOnTxChange([settled], [], [...transactions], deleted, [chk], TODAY).bills[0];
    assert.equal(describeOccurrence(build([next], [...transactions])[0]).reopeningReason, explanation);
  }
  const partial = reconcileLinkedObligationsOnTxChange([settled], [], [{ ...original, amount: -40 }], [], [chk], TODAY).bills[0];
  const restored = reconcileLinkedObligationsOnTxChange([partial], [], [original], [], [chk], TODAY).bills[0];
  assert.equal(describeOccurrence(build([restored], [original])[0]).reopeningReason, undefined);
});

test('P2-03 bank sync excludes document-linked and installment-linked receipts', async () => {
  const { findSyncedBillMatches } = await import('../../hooks/useSyncedBillMatcher');
  const scheduled = bill({ id: 'expected-income', description: 'Example Payer', type: 'deposit', amount: 120, dueDate: '2026-12-07' });
  const receipt = pay('invoice-receipt', 120, '2026-12-07', { type: 'income', amount: 120, description: 'Example Payer' });
  assert.equal(findSyncedBillMatches([receipt], [], [scheduled], [], undefined, TODAY).length, 1);
  assert.deepEqual(findSyncedBillMatches([{ ...receipt, linkedInvoiceId: 'inv' }], [], [scheduled], [], undefined, TODAY), []);
  assert.deepEqual(findSyncedBillMatches([receipt], [], [scheduled], [], undefined, TODAY, [receipt.id]), []);
});
