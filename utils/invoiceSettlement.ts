import { v4 as uuidv4 } from 'uuid';
import type { Currency, Invoice, Transaction } from '../types';
import { getMainCurrency, round2, safeAdd, safeSubtract } from '../utils';
import { documentNumber, effectiveStatus, invoiceFromQuote, invoicePaymentIds } from './invoicesModel';

export interface InvoiceAllocation {
  id: string;
  invoiceId: string;
  transactionId: string;
  amount: number;
  kind: 'payment' | 'credit_note';
  currency: Currency;
  allocatedAt: string;
}

export interface InvoiceSettlementEvaluation {
  invoiceId: string;
  direction: Invoice['direction'];
  documentTotal: number;
  creditNotesApplied: number;
  netPayableOrReceivable: number;
  settledLedgerAmount: number;
  remainingAmount: number;
  overpaymentCredit: number;
  forecastableRemainingAmount: number;
  manualResolutionWithoutLedger: boolean;
  settlementLabel: string;
}

export interface ReceivablesPayablesSummary {
  reportingCurrency: Currency;
  receivablesTotal: number;
  receivablesSettled: number;
  receivablesOutstanding: number;
  receivablesOverdue: number;
  payablesTotal: number;
  payablesSettled: number;
  payablesOutstanding: number;
  payablesOverdue: number;
  draftOrQuoteCount: number;
}

export interface AllocationBatchResult {
  allocations: InvoiceAllocation[];
  invoices: Invoice[];
  addedIds: string[];
  skippedDuplicateIds: string[];
}

export function convertQuoteToLinkedDraftInvoice(
  quote: Invoice,
  existingInvoices: Invoice[],
  today: string,
  now: number
): { invoice: Omit<Invoice, 'id'>; duplicateDetected: boolean } {
  const quoteTag = `[quote:${quote.id}]`;
  const existing = existingInvoices.find(
    inv => inv.type === 'invoice' && (inv.notes?.includes(quoteTag) || inv.notes?.includes(`From Quote ${quote.number}`))
  );
  if (existing) {
    return {
      invoice: existing,
      duplicateDetected: true,
    };
  }
  const base = invoiceFromQuote(quote, today, now);
  return {
    invoice: {
      ...base,
      number: documentNumber('invoice', now),
      status: 'draft',
      linkedTransactionId: undefined,
      paidDate: undefined,
      paymentAccountId: undefined,
      notes: [base.notes, quoteTag].filter(Boolean).join(' '),
    },
    duplicateDetected: false,
  };
}

/**
 * Allocates one Ledger payment transaction across one or more invoices while enforcing:
 * - Strict cap: total allocations from `paymentTx` cannot exceed `|paymentTx.amount|` (AT-085).
 * - Idempotent concurrency guard: duplicate `(invoiceId, transactionId)` submissions never double-allocate (AT-090).
 */
export function allocatePaymentAcrossInvoices(input: {
  paymentTx: Transaction;
  requests: { invoiceId: string; amount: number; kind?: 'payment' | 'credit_note' }[];
  existingAllocations: InvoiceAllocation[];
  invoices: Invoice[];
  allocatedAtIso: string;
}): AllocationBatchResult {
  const txCap = round2(Math.abs(input.paymentTx.amount));
  const alreadyAllocatedFromTx = round2(
    input.existingAllocations
      .filter(a => a.transactionId === input.paymentTx.id)
      .reduce((s, a) => safeAdd(s, a.amount), 0)
  );
  let remainingTxCapacity = round2(Math.max(0, safeSubtract(txCap, alreadyAllocatedFromTx)));

  const nextAllocations = [...input.existingAllocations];
  const addedIds: string[] = [];
  const skippedDuplicateIds: string[] = [];
  const touchedInvoices = new Map<string, number>();

  for (const req of input.requests) {
    const reqAmt = round2(Math.max(0, req.amount));
    if (!(reqAmt > 0)) continue;

    const existingDup = nextAllocations.find(
      a => a.invoiceId === req.invoiceId && a.transactionId === input.paymentTx.id && a.kind === (req.kind ?? 'payment')
    );
    if (existingDup) {
      skippedDuplicateIds.push(existingDup.id);
      continue;
    }

    if (reqAmt > remainingTxCapacity + 0.0001) {
      throw new Error(
        `Allocation of ${reqAmt} exceeds available transaction balance (${remainingTxCapacity} of ${txCap}).`
      );
    }

    const inv = input.invoices.find(i => i.id === req.invoiceId);
    if (!inv) {
      throw new Error(`Invoice ${req.invoiceId} not found.`);
    }
    if (input.paymentTx.currency !== inv.currency) {
      throw new Error(`Currency mismatch between transaction (${input.paymentTx.currency}) and invoice (${inv.currency}).`);
    }

    const id = `alloc:${uuidv4()}`;
    nextAllocations.push({
      id,
      invoiceId: req.invoiceId,
      transactionId: input.paymentTx.id,
      amount: reqAmt,
      kind: req.kind ?? 'payment',
      currency: inv.currency,
      allocatedAt: input.allocatedAtIso,
    });
    addedIds.push(id);
    remainingTxCapacity = round2(safeSubtract(remainingTxCapacity, reqAmt));
    touchedInvoices.set(req.invoiceId, safeAdd(touchedInvoices.get(req.invoiceId) ?? 0, reqAmt));
  }

  const updatedInvoices = input.invoices.map(inv => {
    const state = evaluateInvoiceSettlementState({
      invoice: inv,
      allocations: nextAllocations,
      transactions: [input.paymentTx],
      actualIds: new Set([input.paymentTx.id]),
    });
    if (!touchedInvoices.has(inv.id)) return inv;
    return {
      ...inv,
      status: state.remainingAmount <= 0.005 ? ('paid' as const) : inv.status,
      linkedTransactionId: inv.linkedTransactionId ?? input.paymentTx.id,
    };
  });

  return {
    allocations: nextAllocations,
    invoices: updatedInvoices,
    addedIds,
    skippedDuplicateIds,
  };
}

export function reverseOrUnlinkAllocation(input: {
  allocationId: string;
  allocations: InvoiceAllocation[];
  invoices: Invoice[];
  transactions: Transaction[];
  actualIds: Set<string>;
}): { allocations: InvoiceAllocation[]; invoices: Invoice[] } {
  const target = input.allocations.find(a => a.id === input.allocationId);
  const nextAllocations = input.allocations.filter(a => a.id !== input.allocationId);
  if (!target) return { allocations: nextAllocations, invoices: input.invoices };

  const nextInvoices = input.invoices.map(inv => {
    if (inv.id !== target.invoiceId) return inv;
    const state = evaluateInvoiceSettlementState({
      invoice: inv,
      allocations: nextAllocations,
      transactions: input.transactions,
      actualIds: input.actualIds,
    });
    return {
      ...inv,
      status: state.remainingAmount > 0.005 && inv.status === 'paid' ? ('sent' as const) : inv.status,
      linkedTransactionId: inv.linkedTransactionId === target.transactionId ? undefined : inv.linkedTransactionId,
    };
  });

  return { allocations: nextAllocations, invoices: nextInvoices };
}

export function evaluateInvoiceSettlementState(input: {
  invoice: Invoice;
  allocations?: InvoiceAllocation[];
  transactions: Transaction[];
  actualIds: Set<string>;
  approvedForForecast?: boolean;
}): InvoiceSettlementEvaluation {
  const inv = input.invoice;
  const invAllocations = (input.allocations ?? []).filter(a => a.invoiceId === inv.id);

  let settledLedgerAmount = 0;
  let creditNotesApplied = 0;

  if (invAllocations.length > 0) {
    for (const a of invAllocations) {
      if (a.kind === 'credit_note') {
        creditNotesApplied = round2(safeAdd(creditNotesApplied, a.amount));
      } else {
        const linked = input.transactions.find(tx => tx.id === a.transactionId);
        if (!linked || input.actualIds.has(linked.id)) {
          settledLedgerAmount = round2(safeAdd(settledLedgerAmount, a.amount));
        }
      }
    }
  } else {
    const ids = new Set(invoicePaymentIds(inv));
    const links = input.transactions.filter(
      tx => (tx.linkedInvoiceId === inv.id || (ids.has(tx.id) && !tx.linkedInvoiceId)) && input.actualIds.has(tx.id)
    );
    const sign = inv.direction === 'sent' ? 1 : -1;
    settledLedgerAmount = round2(
      Math.max(0, links.reduce((sum, tx) => safeAdd(sum, sign * tx.amount), 0))
    );
  }

  const netPayableOrReceivable = round2(Math.max(0, safeSubtract(inv.total, creditNotesApplied)));
  const remainingAmount = round2(Math.max(0, safeSubtract(netPayableOrReceivable, settledLedgerAmount)));
  const overpaymentCredit = round2(Math.max(0, safeSubtract(settledLedgerAmount, netPayableOrReceivable)));
  const forecastableRemainingAmount = input.approvedForForecast ? remainingAmount : 0;
  const manualResolutionWithoutLedger = inv.status === 'paid' && settledLedgerAmount <= 0.005 && creditNotesApplied <= 0.005;

  const settlementLabel = manualResolutionWithoutLedger
    ? 'Marked settled manually (no Ledger cash link)'
    : overpaymentCredit > 0.005
      ? 'Overpaid'
      : remainingAmount <= 0.005
        ? 'Settled'
        : settledLedgerAmount > 0.005
          ? 'Partially settled'
          : 'Unsettled';

  return {
    invoiceId: inv.id,
    direction: inv.direction,
    documentTotal: round2(inv.total),
    creditNotesApplied,
    netPayableOrReceivable,
    settledLedgerAmount,
    remainingAmount,
    overpaymentCredit,
    forecastableRemainingAmount,
    manualResolutionWithoutLedger,
    settlementLabel,
  };
}

export function summarizeReceivablesAndPayables(input: {
  invoices: Invoice[];
  allocations?: InvoiceAllocation[];
  transactions: Transaction[];
  actualIds: Set<string>;
  today: string;
  toEur: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
}): ReceivablesPayablesSummary {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  let receivablesTotal = 0;
  let receivablesSettled = 0;
  let receivablesOutstanding = 0;
  let receivablesOverdue = 0;
  let payablesTotal = 0;
  let payablesSettled = 0;
  let payablesOutstanding = 0;
  let payablesOverdue = 0;
  let draftOrQuoteCount = 0;

  for (const inv of input.invoices) {
    if (inv.type === 'quote' || inv.status === 'draft' || inv.status === 'rejected') {
      draftOrQuoteCount += 1;
      continue;
    }
    const state = evaluateInvoiceSettlementState({
      invoice: inv,
      allocations: input.allocations,
      transactions: input.transactions,
      actualIds: input.actualIds,
    });
    const eff = effectiveStatus(inv, input.today);
    const tot = round2(input.toEur(state.netPayableOrReceivable, inv.currency));
    const settled = round2(input.toEur(state.settledLedgerAmount, inv.currency));
    const rem = round2(input.toEur(state.remainingAmount, inv.currency));

    if (inv.direction === 'sent') {
      receivablesTotal = round2(safeAdd(receivablesTotal, tot));
      receivablesSettled = round2(safeAdd(receivablesSettled, settled));
      receivablesOutstanding = round2(safeAdd(receivablesOutstanding, rem));
      if (eff === 'overdue') receivablesOverdue = round2(safeAdd(receivablesOverdue, rem));
    } else {
      payablesTotal = round2(safeAdd(payablesTotal, tot));
      payablesSettled = round2(safeAdd(payablesSettled, settled));
      payablesOutstanding = round2(safeAdd(payablesOutstanding, rem));
      if (eff === 'overdue') payablesOverdue = round2(safeAdd(payablesOverdue, rem));
    }
  }

  return {
    reportingCurrency,
    receivablesTotal,
    receivablesSettled,
    receivablesOutstanding,
    receivablesOverdue,
    payablesTotal,
    payablesSettled,
    payablesOutstanding,
    payablesOverdue,
    draftOrQuoteCount,
  };
}

function csvSafeCell(value: string | number): string {
  const raw = String(value ?? '');
  const safe = /^[\t\r\n]|^\s*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportInvoicesAgingCsv(
  invoices: Invoice[],
  allocations: InvoiceAllocation[],
  transactions: Transaction[],
  actualIds: Set<string>,
  today: string
): string {
  const headers = [
    'Number',
    'Kind',
    'Status',
    'Contact',
    'Date',
    'Due Date',
    'Currency',
    'Total',
    'Credit Notes',
    'Settled (Ledger)',
    'Remaining',
    'Overpayment',
    'Settlement Status',
  ];
  const lines = [headers.map(csvSafeCell).join(',')];

  for (const inv of invoices) {
    const state = evaluateInvoiceSettlementState({
      invoice: inv,
      allocations,
      transactions,
      actualIds,
    });
    lines.push(
      [
        inv.number,
        inv.direction === 'sent' ? 'Receivable' : 'Payable',
        effectiveStatus(inv, today),
        inv.entityName,
        inv.date,
        inv.dueDate ?? '',
        inv.currency,
        state.documentTotal.toFixed(2),
        state.creditNotesApplied.toFixed(2),
        state.settledLedgerAmount.toFixed(2),
        state.remainingAmount.toFixed(2),
        state.overpaymentCredit.toFixed(2),
        state.settlementLabel,
      ]
        .map(csvSafeCell)
        .join(',')
    );
  }
  return lines.join('\n');
}
