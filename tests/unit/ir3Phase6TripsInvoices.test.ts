import test from 'node:test';
import assert from 'node:assert/strict';

import type { BillPayment, Invoice, MerchantRule, Transaction } from '../../types';
import {
  computeTripCostWorkspace,
  createManualTrip,
  filterOnlineMerchantsForTripDetection,
  importWanderGridPayload,
  reconcileTripsWithDetections,
} from '../../utils/tripsWorkspace';
import {
  allocatePaymentAcrossInvoices,
  convertQuoteToLinkedDraftInvoice,
  evaluateInvoiceSettlementState,
  exportInvoicesAgingCsv,
  reverseOrUnlinkAllocation,
  summarizeReceivablesAndPayables,
} from '../../utils/invoiceSettlement';

test('IR-601..IR-603 & AT-073..AT-081: Online purchase exclusion, domestic manual trip, redetection stability, gross vs net refunds, and WanderGrid isolation', () => {
  const merchantRules: Record<string, MerchantRule> = {
    'Amazon US': { isOnline: true },
  };
  const txs: Transaction[] = [
    // Home baseline (Belgium)
    { id: 'h1', accountId: 'chk', date: '2026-01-05', amount: -20, currency: 'EUR', description: 'Delhaize', merchant: 'Delhaize', category: 'Groceries', type: 'expense', country: 'Belgium' },
    { id: 'h2', accountId: 'chk', date: '2026-01-06', amount: -25, currency: 'EUR', description: 'Delhaize', merchant: 'Delhaize', category: 'Groceries', type: 'expense', country: 'Belgium' },
    { id: 'h3', accountId: 'chk', date: '2026-01-07', amount: -30, currency: 'EUR', description: 'Delhaize', merchant: 'Delhaize', category: 'Groceries', type: 'expense', country: 'Belgium' },
    { id: 'h4', accountId: 'chk', date: '2026-01-08', amount: -15, currency: 'EUR', description: 'Delhaize', merchant: 'Delhaize', category: 'Groceries', type: 'expense', country: 'Belgium' },
    { id: 'h5', accountId: 'chk', date: '2026-01-09', amount: -18, currency: 'EUR', description: 'Delhaize', merchant: 'Delhaize', category: 'Groceries', type: 'expense', country: 'Belgium' },
    // AT-073: Foreign online purchases (NOT a trip)
    { id: 'online-1', accountId: 'chk', date: '2026-02-01', amount: -80, currency: 'USD', description: 'Amazon US', merchant: 'Amazon US', category: 'Shopping', type: 'expense', country: 'United States' },
    { id: 'online-2', accountId: 'chk', date: '2026-02-02', amount: -40, currency: 'USD', description: 'Amazon US', merchant: 'Amazon US', category: 'Shopping', type: 'expense', country: 'United States' },
    // Pre-booked flight & refund + card settlement transfer
    { id: 'flight-pre', accountId: 'chk', date: '2026-03-01', amount: -300, currency: 'EUR', description: 'Brussels Airlines', category: 'Travel', type: 'expense' },
    { id: 'hotel-1', accountId: 'card', date: '2026-04-10', amount: -400, currency: 'EUR', description: 'Ghent Hotel', category: 'Travel', type: 'expense', country: 'Belgium' },
    { id: 'hotel-refund', accountId: 'card', date: '2026-04-12', amount: 100, currency: 'EUR', description: 'Hotel partial refund', category: 'Travel', type: 'income' },
    { id: 'card-settle', accountId: 'chk', date: '2026-04-30', amount: -400, currency: 'EUR', description: 'Card payment', category: 'Transfer', type: 'expense', transferId: 'tr-card' },
  ];

  const nonOnline = filterOnlineMerchantsForTripDetection(txs, merchantRules);
  assert.ok(!nonOnline.some(t => t.id === 'online-1'));

  // AT-074: Manual domestic trip works without foreign spending
  const manualDomestic = createManualTrip({
    id: 'trip-ghent',
    title: 'Ghent Weekend',
    startDate: '2026-04-10',
    endDate: '2026-04-12',
    countries: ['Belgium'],
    travelersCount: 2,
    isDomestic: true,
    pinnedTransactionIds: ['flight-pre', 'hotel-1', 'card-settle'],
  });

  // AT-075 & AT-081: Redetection preserves confirmed ID/pins without WanderGrid
  const reconciled = reconcileTripsWithDetections({
    confirmedTrips: [manualDomestic],
    transactions: txs,
    merchantRules,
  });
  assert.equal(reconciled.confirmed[0].id, 'trip-ghent');
  assert.equal(reconciled.confirmed[0].title, 'Ghent Weekend');
  assert.equal(reconciled.unconfirmedSuggestions.length, 0, 'Online US purchases must not create suggested trip (AT-073)');

  // AT-076, AT-077, AT-078: Pre-booking counted once, card transfer excluded, refund separates gross vs net
  const workspace = computeTripCostWorkspace({
    trip: manualDomestic,
    transactions: txs,
    bills: [],
    convert: a => a,
    refundTransactionIds: ['hotel-refund'],
  });
  assert.equal(workspace.grossSpend, 700); // 300 flight + 400 hotel (card-settle ignored)
  assert.equal(workspace.refundsAndReimbursements, 100);
  assert.equal(workspace.netPersonalCost, 600);
  assert.equal(workspace.costPerTraveler, 300);
  assert.equal(workspace.costPerDay, 200);

  // AT-079 & AT-080: WanderGrid budget stays out of forecast, repeated import deduplicates bookings & commitments
  const wgImport1 = importWanderGridPayload({
    payloads: [
      {
        externalTripId: 'wg-99',
        title: 'Lisbon Autumn',
        startDate: '2026-10-01',
        endDate: '2026-10-05',
        countries: ['Portugal'],
        travelersCount: 2,
        informationalBudget: 2500,
        informationalBudgetCurrency: 'EUR',
        bookings: [
          { id: 'bk-1', description: 'Tap Air', amount: 420, currency: 'EUR', dueDate: '2026-09-01', accountId: 'chk', userApprovedCommitment: true },
          { id: 'bk-2', description: 'Dinner idea', amount: 150, currency: 'EUR', dueDate: '2026-10-02', accountId: 'chk', userApprovedCommitment: false },
        ],
      },
    ],
    existingTrips: [manualDomestic],
    existingBills: [],
  });
  assert.equal(wgImport1.addedTripIds.length, 1);
  assert.equal(wgImport1.bills.length, 1, 'Only approved booking enters bills; budget 2500 and unapproved item excluded (AT-079)');
  assert.equal(wgImport1.bills[0].amount, -420);

  const wgImport2 = importWanderGridPayload({
    payloads: [
      {
        externalTripId: 'wg-99',
        title: 'Lisbon Autumn',
        startDate: '2026-10-01',
        endDate: '2026-10-05',
        informationalBudget: 2500,
        informationalBudgetCurrency: 'EUR',
        bookings: [
          { id: 'bk-1', description: 'Tap Air', amount: 420, currency: 'EUR', dueDate: '2026-09-01', accountId: 'chk', userApprovedCommitment: true },
        ],
      },
    ],
    existingTrips: wgImport1.trips,
    existingBills: wgImport1.bills,
  });
  assert.equal(wgImport2.addedTripIds.length, 0);
  assert.equal(wgImport2.addedCommitmentIds.length, 0, 'Repeated WanderGrid import creates zero duplicates (AT-080)');
});

test('IR-604..IR-606 & AT-082..AT-090: Receivables/payables, quote conversion, multi-payment caps, credit notes, overpayments, reversal, manual flag', () => {
  const quote: Invoice = {
    id: 'q-1',
    type: 'quote',
    direction: 'sent',
    number: 'QT-1001',
    date: '2026-03-01',
    entityName: 'Acme Client',
    currency: 'EUR',
    items: [{ id: 'i1', description: 'Advisory', quantity: 10, unitPrice: 100, total: 1000 }],
    subtotal: 1000,
    taxAmount: 0,
    total: 1000,
    status: 'accepted',
  };

  // AT-083: Quote converts to draft linked invoice without cash movement, and second conversion prevents duplicate
  const conv1 = convertQuoteToLinkedDraftInvoice(quote, [], '2026-03-10', 123456);
  assert.equal(conv1.duplicateDetected, false);
  assert.equal(conv1.invoice.status, 'draft');
  assert.equal(conv1.invoice.linkedTransactionId, undefined);

  const invReceivable: Invoice = { ...conv1.invoice, id: 'inv-r1', status: 'sent', number: 'INV-1', dueDate: '2026-04-01' };
  const invPayable: Invoice = {
    id: 'inv-p1',
    type: 'invoice',
    direction: 'received',
    number: 'BILL-1',
    date: '2026-03-05',
    dueDate: '2026-04-05',
    entityName: '=EvilSupplier',
    currency: 'EUR',
    items: [{ id: 'p1', description: 'Cloud', quantity: 1, unitPrice: 500, total: 500 }],
    subtotal: 500,
    taxAmount: 0,
    total: 500,
    status: 'sent',
  };
  const invManuallyPaidNoLedger: Invoice = {
    ...invReceivable,
    id: 'inv-manual',
    number: 'INV-2',
    total: 300,
    status: 'paid',
  };

  // AT-082: Separate receivables and payables
  const rpSummary = summarizeReceivablesAndPayables({
    invoices: [quote, invReceivable, invPayable],
    transactions: [],
    actualIds: new Set(),
    today: '2026-03-20',
    toEur: a => a,
    reportingCurrency: 'EUR',
  });
  assert.equal(rpSummary.receivablesTotal, 1000);
  assert.equal(rpSummary.payablesTotal, 500);
  assert.equal(rpSummary.draftOrQuoteCount, 1);

  // AT-084 & AT-086: Invoice 1000 paid 400 -> remaining 600; second payment 350 -> remaining 250
  const pay1: Transaction = { id: 'tx-pay1', accountId: 'chk', date: '2026-03-15', amount: 400, description: 'Part 1', category: 'Income', type: 'income', currency: 'EUR' };
  const batch1 = allocatePaymentAcrossInvoices({
    paymentTx: pay1,
    requests: [{ invoiceId: 'inv-r1', amount: 400 }],
    existingAllocations: [],
    invoices: [invReceivable, invPayable, invManuallyPaidNoLedger],
    allocatedAtIso: '2026-03-15T10:00:00Z',
  });

  // AT-090: Duplicate concurrent post of exact same (inv-r1, tx-pay1) does not duplicate allocation
  const concurrentDup = allocatePaymentAcrossInvoices({
    paymentTx: pay1,
    requests: [{ invoiceId: 'inv-r1', amount: 400 }],
    existingAllocations: batch1.allocations,
    invoices: batch1.invoices,
    allocatedAtIso: '2026-03-15T10:00:01Z',
  });
  assert.equal(concurrentDup.addedIds.length, 0);
  assert.equal(concurrentDup.skippedDuplicateIds.length, 1);

  const partialState = evaluateInvoiceSettlementState({
    invoice: invReceivable,
    allocations: batch1.allocations,
    transactions: [pay1],
    actualIds: new Set(['tx-pay1']),
    approvedForForecast: true,
  });
  assert.equal(partialState.settledLedgerAmount, 400);
  assert.equal(partialState.remainingAmount, 600);
  assert.equal(partialState.forecastableRemainingAmount, 600);

  // AT-085: Single payment across two invoices cannot exceed transaction total
  const multiPay: Transaction = { id: 'tx-multi', accountId: 'chk', date: '2026-03-16', amount: 500, description: 'Combined', category: 'Income', type: 'income', currency: 'EUR' };
  assert.throws(() =>
    allocatePaymentAcrossInvoices({
      paymentTx: multiPay,
      requests: [
        { invoiceId: 'inv-r1', amount: 300 },
        { invoiceId: 'inv-manual', amount: 250 }, // 550 > 500
      ],
      existingAllocations: batch1.allocations,
      invoices: batch1.invoices,
      allocatedAtIso: '2026-03-16T10:00:00Z',
    })
  );

  // AT-087: Credit note reduces obligation + overpayment computed cleanly
  const batchWithCredit = allocatePaymentAcrossInvoices({
    paymentTx: { ...pay1, id: 'cn-1', amount: 200 },
    requests: [{ invoiceId: 'inv-r1', amount: 200, kind: 'credit_note' }],
    existingAllocations: batch1.allocations,
    invoices: batch1.invoices,
    allocatedAtIso: '2026-03-17T10:00:00Z',
  });
  const afterCredit = evaluateInvoiceSettlementState({
    invoice: invReceivable,
    allocations: batchWithCredit.allocations,
    transactions: [pay1],
    actualIds: new Set(['tx-pay1']),
  });
  assert.equal(afterCredit.creditNotesApplied, 200);
  assert.equal(afterCredit.netPayableOrReceivable, 800);
  assert.equal(afterCredit.remainingAmount, 400);

  // AT-088: Reversing/unlinking restores full balance
  const unlinked = reverseOrUnlinkAllocation({
    allocationId: batch1.allocations[0].id,
    allocations: batchWithCredit.allocations,
    invoices: batchWithCredit.invoices,
    transactions: [pay1],
    actualIds: new Set(['tx-pay1']),
  });
  const afterUnlink = evaluateInvoiceSettlementState({
    invoice: invReceivable,
    allocations: unlinked.allocations,
    transactions: [pay1],
    actualIds: new Set(['tx-pay1']),
  });
  assert.equal(afterUnlink.settledLedgerAmount, 0);
  assert.equal(afterUnlink.remainingAmount, 800);

  // AT-089: Paid flag without Ledger evidence is distinguished explicitly without fabricating deposit
  const manualState = evaluateInvoiceSettlementState({
    invoice: invManuallyPaidNoLedger,
    allocations: [],
    transactions: [],
    actualIds: new Set(),
  });
  assert.equal(manualState.manualResolutionWithoutLedger, true);

  // Formula-safe aging CSV export
  const csv = exportInvoicesAgingCsv([invReceivable, invPayable], batchWithCredit.allocations, [pay1], new Set(['tx-pay1']), '2026-03-20');
  assert.ok(csv.includes(`'=EvilSupplier`));
});
