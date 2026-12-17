interface InvoiceTerm {
  id: string;
  amount: number;
  dueDate: string;
  label: string;
  status: string;
  currency?: string;
  accountId?: string;
  paidAmount?: number;
  linkedTransactionId?: string;
  linkedTransactionIds?: string[];
}
interface InvoiceRecord {
  id: string;
  type: string;
  direction?: string;
  status: string;
  total: number;
  currency: string;
  paymentTerms?: InvoiceTerm[];
  paymentAccountId?: string;
  dueDate?: string;
}
interface InvoiceReceipt { id: string; amount: number }
interface InvoiceOverride {
  amount?: number;
  date?: string;
  accountId?: string;
  suppressed?: boolean;
  isSkipped?: boolean;
  manualResolution?: boolean;
}

export const invoiceDateKey = '1970-01-01';
export const invoiceOccurrenceId = (id: string, termId?: string) =>
  termId === undefined ? `invoice:${id}` : `invoice:${id}:term:${encodeURIComponent(termId)}`;
const invoiceTermPaymentIds = (term: InvoiceTerm) =>
  [...new Set([term.linkedTransactionId, ...(Array.isArray(term.linkedTransactionIds) ? term.linkedTransactionIds : [])]
    .filter((id): id is string => typeof id === 'string' && !!id))];
const isCommitmentDate = (date: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
};

export function invoiceScheduleRows<Override extends InvoiceOverride>(
  invoice: InvoiceRecord, payments: InvoiceReceipt[], eligibleAccounts: ReadonlySet<string>,
  lookupOverride: (sourceId: string) => Override | undefined,
  { round2, safeAdd, safeSubtract }: {
    round2: (amount: number) => number;
    safeAdd: (a: number, b: number) => number;
    safeSubtract: (a: number, b: number) => number;
  },
) {
  if (invoice.type !== 'invoice' || invoice.direction !== 'sent'
      || (invoice.status !== 'sent' && invoice.status !== 'overdue') || !Number.isFinite(invoice.total) || invoice.total <= 0) return [];
  const root = invoiceOccurrenceId(invoice.id);
  const rootOverride = lookupOverride(root);
  const terms = Array.isArray(invoice.paymentTerms) ? invoice.paymentTerms.filter(term => term && typeof term === 'object') : [];
  const scheduled = round2(terms.reduce((sum, term) => safeAdd(sum, Number.isFinite(term.amount) ? term.amount : 0), 0));
  const validSchedule = terms.length > 0 && scheduled <= round2(invoice.total) &&
    new Set(terms.map(term => term.id)).size === terms.length &&
    terms.every(term => typeof term.id === 'string' && term.id && Number.isFinite(term.amount) && term.amount > 0 && (!term.currency || term.currency === invoice.currency));
  // A pre-existing whole-invoice override stays in force until reset.
  const usingTerms = validSchedule && !rootOverride;
  const termRows = usingTerms ? [...terms].sort((a, b) =>
    (isCommitmentDate(a.dueDate) ? a.dueDate : '~').localeCompare(isCommitmentDate(b.dueDate) ? b.dueDate : '~') ||
    a.id.localeCompare(b.id)) : [];
  const terminal = new Set(['expired', 'withheld', 'waived', 'cancelled']);

  let available = round2(Math.max(0, payments.reduce((net, tx) => safeAdd(net, tx.amount), 0)));
  const explicit = new Map<string, { amount: number; tx: InvoiceReceipt }>();
  const termClaims = new Map<string, number>();
  for (const term of termRows) {
    for (const id of invoiceTermPaymentIds(term)) termClaims.set(id, (termClaims.get(id) ?? 0) + 1);
  }
  const paymentById = new Map(payments.map(tx => [tx.id, tx]));
  for (const term of termRows) {
    if (terminal.has(term.status)) continue;
    for (const id of invoiceTermPaymentIds(term)) {
      if (termClaims.get(id) !== 1) continue;
      const tx = paymentById.get(id);
      if (!tx || tx.amount <= 0) continue;
      const prior = explicit.get(term.id)?.amount ?? 0;
      const amount = Math.min(available, Math.max(0, round2(safeSubtract(term.amount, prior))), round2(tx.amount));
      if (amount <= 0) continue;
      explicit.set(term.id, { amount: round2(safeAdd(prior, amount)), tx });
      available = round2(safeSubtract(available, amount));
    }
  }

  const rows: { sourceId: string; label: string; amount: number; date: string; accountId?: string; term?: InvoiceTerm }[] = termRows.map(term => ({
    sourceId: invoiceOccurrenceId(invoice.id, term.id),
    label: term.label, amount: round2(term.amount), date: term.dueDate,
    accountId: term.accountId ?? invoice.paymentAccountId, term,
  }));
  const remainder = usingTerms ? round2(safeSubtract(invoice.total, scheduled)) : round2(invoice.total);
  if (remainder > 0) rows.push({
    sourceId: usingTerms ? `${root}:balance` : root,
    label: usingTerms ? 'Unscheduled balance' : '',
    amount: remainder,
    date: usingTerms || (terms.length > 0 && !validSchedule && !rootOverride) ? '' : invoice.dueDate ?? '',
    accountId: invoice.paymentAccountId, term: undefined,
  });

  return rows.flatMap(row => {
    if (row.term && terminal.has(row.term.status)) return [];
    const ov = lookupOverride(row.sourceId);
    const sourceDate = isCommitmentDate(row.date) ? row.date : '';
    const date = ov?.date ?? sourceDate;
    const accountId = ov?.accountId && eligibleAccounts.has(ov.accountId) ? ov?.accountId : row.accountId;
    const sourceValues = { amount: row.amount, date: sourceDate, accountId: row.accountId };
    const gross = ov?.amount ?? row.amount;
    const targeted = row.term ? explicit.get(row.term.id) : undefined;
    const targetedAmount = targeted?.amount ?? 0;
    const general = Math.min(available, Math.max(0, round2(safeSubtract(row.amount, targetedAmount))));
    available = round2(safeSubtract(available, general));
    const isLinked = row.term && invoiceTermPaymentIds(row.term).length > 0;
    const recorded = !isLinked && row.term?.status === 'paid' ? row.amount :
      !isLinked && row.term?.status === 'partial' ? row.term.paidAmount ?? 0 : 0;
    const paid = Math.min(gross, Math.max(0, recorded, round2(safeAdd(targetedAmount, general))));
    const amount = round2(Math.max(0, safeSubtract(gross, paid)));
    const datedCash = isCommitmentDate(date) && accountId !== undefined && eligibleAccounts.has(accountId);
    return [{
      sourceId: row.sourceId, termId: row.term?.id, label: row.label, date, datedCash,
      amount, accountId, sourceValues, gross, paid, override: ov,
      matchedTransactionId: targeted?.tx.id ?? (!usingTerms && general > 0 ? payments[payments.length - 1]?.id : undefined),
    }];
  });
}

export default { invoiceScheduleRows, invoiceDateKey, invoiceOccurrenceId };
