import { useLocalDay } from '../hooks/useLocalDay';
import { actualAnalyticsTransactions } from '../utils/balanceEngine';
import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Account, Currency, Invoice, InvoiceStatus, InvoiceType } from '../types';
import { convertToMain, formatCurrency, parseLocalDate, getMainCurrency } from '../utils';
import {
  buildInvoicePaymentTransaction,
  canRecordInvoiceInLedger, invoiceLedgerStatus,
  effectiveStatus,
  INVOICE_STATUSES,
  invoiceFromQuote,
  invoiceSummary,
  QUOTE_STATUSES,
  renderPrintableInvoiceHtml,
  STATUS_LABELS,
  visibleDocuments,
} from '../utils/invoicesModel';
import {
  convertQuoteToLinkedDraftInvoice,
  exportInvoicesAgingCsv,
  summarizeReceivablesAndPayables,
} from '../utils/invoiceSettlement';
import { useAccountSelector, useInvoicesContext, usePreferencesSelector, useTransactionsContext } from '../contexts/DomainProviders';
import { useIsMobile } from '../hooks/useIsMobile';
import InvoiceModal from '../components/InvoiceModal';
import PageHeader, { type PageStat } from '../components/PageHeader';
import { BrandMark } from '../components/ServiceCard';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge, ShowMore } from '../components/ui/Display';
import { Checkbox, DateInput, TextInput } from '../components/ui/Fields';
import { Menu, type MenuAction } from '../components/ui/Menu';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog, Dialog } from '../components/ui/Overlays';
import { Select } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';

const PAGE_SIZE = 10;
const TYPES = [{ id: 'invoice', label: 'Invoices' }, { id: 'quote', label: 'Quotes' }];
const STATUS_TONES: Record<InvoiceStatus, 'neutral' | 'blue' | 'positive' | 'negative'> = { draft: 'neutral', sent: 'blue', paid: 'positive', overdue: 'negative', accepted: 'positive', rejected: 'neutral' };
/** Later buckets get hotter, so colour reads as urgency. */
const AGING_COLORS: Record<string, string> = { current: 'var(--chart-3)', days30: 'var(--amber)', days60: 'var(--chart-2)', older: 'var(--money-out)' };

const shortDate = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const DocumentRow: React.FC<{ ledgerStatus: string; doc: Invoice; today: string; isPhone: boolean; menu: MenuAction[]; onOpen: () => void }> = ({ ledgerStatus, doc, today, isPhone, menu, onOpen }) => {
  const status = effectiveStatus(doc, today);
  const due = doc.dueDate ? `Due ${shortDate(doc.dueDate)}` : shortDate(doc.date);
  const actions = <Menu title={doc.number} trigger={<IconButton icon="more-horizontal" label={`Actions for ${doc.number}`} tooltipPlacement="left" />} items={menu} />;
  const identity = (
    <span className="flex min-w-0 items-center gap-3">
      <BrandMark name={doc.entityName} />
      <span className="min-w-0">
        <span className="type-body-strong block truncate text-ink">{doc.entityName}</span>
        <span className="type-caption block truncate text-muted">{doc.number}{doc.direction === 'received' ? ', bill to pay' : ''}{ledgerStatus && ` · ${ledgerStatus}`}</span>
      </span>
    </span>
  );

  if (isPhone) {
    return (
      <li className="flex items-center gap-1">
        <button type="button" onClick={onOpen} className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-1.5 text-left">
          {identity}
          <span className="shrink-0 text-right">
            <span className="type-figure-row block text-ink"><Amount value={doc.total} currency={doc.currency} /></span>
            <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge>
          </span>
        </button>
        {actions}
      </li>
    );
  }

  return (
    <tr className="border-b border-line last:border-0">
      <td className="max-w-72 py-2 pr-3"><button type="button" onClick={onOpen} className="block w-full min-w-0 cursor-pointer text-left">{identity}</button></td>
      <td className="px-3 py-2"><Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge></td>
      <td className="type-caption px-3 py-2 text-muted">{due}</td>
      <td className="type-figure-row px-3 py-2 text-right text-ink"><Amount value={doc.total} currency={doc.currency} /></td>
      <td className="py-2 text-right">{actions}</td>
    </tr>
  );
};

interface InvoicePaymentDialogProps {
  invoice: Invoice;
  accounts: Account[];
  today: string;
  onClose: () => void;
  onConfirm: (accountId: string, paymentDate: string, recordInLedger: boolean) => void;
}

const InvoicePaymentDialog: React.FC<InvoicePaymentDialogProps> = ({
  invoice,
  accounts,
  today,
  onClose,
  onConfirm,
}) => {
  const activeAccounts = useMemo(() => accounts.filter(acc => acc.status !== 'closed'), [accounts]);
  const defaultAccountId = useMemo(() => {
    if (invoice.paymentAccountId && activeAccounts.some(a => a.id === invoice.paymentAccountId)) {
      return invoice.paymentAccountId;
    }
    const primary = activeAccounts.find(a => a.isPrimary) || activeAccounts.find(a => a.type === 'Checking') || activeAccounts[0];
    return primary?.id || '';
  }, [invoice.paymentAccountId, activeAccounts]);

  const [accountId, setAccountId] = useState(defaultAccountId);
  const [paymentDate, setPaymentDate] = useState(invoice.paidDate || today);
  const isAlreadyPaid = invoice.status === 'paid';
  const [recordInLedger, setRecordInLedger] = useState(true);

  const isIncome = invoice.direction === 'sent';
  const title = isAlreadyPaid ? 'Record in ledger' : 'Mark as paid';
  const accountOptions = useMemo(
    () => activeAccounts.map(acc => ({ id: acc.id, label: acc.name, description: acc.type })),
    [activeAccounts]
  );

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      description={`${invoice.number} · ${invoice.entityName}`}
      footer={close => (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button
            isDisabled={(recordInLedger || isAlreadyPaid) && !accountId}
            onPress={() => onConfirm(accountId, paymentDate, recordInLedger)}
          >
            {isAlreadyPaid ? 'Record in ledger' : 'Confirm'}
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="surface-inset flex items-center justify-between rounded-[var(--radius-md)] p-3">
          <div>
            <span className="type-caption block text-muted">
              {isIncome ? 'Payment received' : 'Bill payment'}
            </span>
            <span className="type-label block text-ink">{invoice.entityName}</span>
          </div>
          <div className="text-right">
            <span className="type-figure-row block text-ink font-semibold">
              <Amount value={invoice.total} currency={invoice.currency} />
            </span>
          </div>
        </div>

        {!isAlreadyPaid && (
          <Checkbox isSelected={recordInLedger} onChange={setRecordInLedger}>
            Record transaction in ledger
          </Checkbox>
        )}

        {(recordInLedger || isAlreadyPaid) && (
          <Select
            label={isIncome ? 'Deposit account' : 'Payment account'}
            options={accountOptions}
            value={accountId}
            onChange={setAccountId}
            placeholder="Select an account"
          />
        )}

        <DateInput
          label="Payment date"
          value={paymentDate}
          onChange={setPaymentDate}
          isRequired
        />
      </div>
    </Dialog>
  );
};

/** Talvo's aging above a table of documents. Phones get rows, and editing is a full-height sheet (D-017). */
const InvoicesPage: React.FC = () => {
  const { invoices, saveInvoice, deleteInvoice } = useInvoicesContext();
  const accounts = useAccountSelector(acc => acc);
  const { transactions, saveTransaction } = useTransactionsContext();
  const rates = usePreferencesSelector(p => p.conversionRates);
  const isPhone = useIsMobile();
  const today = useLocalDay();
  const ledgerStatuses = useMemo(() => {
    const actualIds = new Set(actualAnalyticsTransactions(transactions, today).map(tx => tx.id));
    return new Map(invoices.map(doc => [doc.id, invoiceLedgerStatus(doc, transactions, actualIds)]));
  }, [invoices, transactions, today]);
  const [type, setType] = useState<InvoiceType>('invoice');
  const [status, setStatus] = useState<InvoiceStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);
  const [editor, setEditor] = useState<{ type: InvoiceType; invoice?: Invoice } | null>(() => {
    const sourceId = new URLSearchParams(window.location.search).get('invoice');
    const source = sourceId ? invoices.find(invoice => invoice.id === sourceId) : undefined;
    return source ? { type: source.type, invoice: source } : null;
  });
  const [deleting, setDeleting] = useState<Invoice | null>(null);
  const [converting, setConverting] = useState<Invoice | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);

  useEffect(() => setShown(PAGE_SIZE), [type, status, search]);

  const summary = useMemo(() => invoiceSummary(invoices, today, (amount: number, currency: Currency) => convertToMain(amount, currency, rates)), [invoices, today, rates]);
  const actualTxIds = useMemo(() => new Set(actualAnalyticsTransactions(transactions, today).map(tx => tx.id)), [transactions, today]);
  const rpSummary = useMemo(
    () =>
      summarizeReceivablesAndPayables({
        invoices,
        transactions,
        actualIds: actualTxIds,
        today,
        toEur: (amount: number, currency: Currency) => convertToMain(amount, currency, rates),
        reportingCurrency: getMainCurrency(),
      }),
    [invoices, transactions, actualTxIds, today, rates]
  );
  const documents = useMemo(() => visibleDocuments(invoices, type, status, search, today), [invoices, type, status, search, today]);
  const openTotal = summary.aging.reduce((sum, bucket) => sum + bucket.total, 0);

  const convert = (quote: Invoice) => {
    const conv = convertQuoteToLinkedDraftInvoice(quote, invoices, today, Date.now());
    if (conv.duplicateDetected) {
      toast.info('A linked invoice already exists for this quote.');
      return;
    }
    saveInvoice(conv.invoice);
    saveInvoice({ ...quote, status: 'accepted' });
    setType('invoice');
    setStatus('all');
    toast.success('Draft invoice created');
  };

  const handleExportAgingCsv = () => {
    const csv = exportInvoicesAgingCsv(invoices, [], transactions, actualTxIds, today);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `crystal-invoices-aging-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success('Invoices aging exported');
  };

  const save = (doc: Omit<Invoice, 'id'> & { id?: string }) => {
    saveInvoice(doc);
    setType(doc.type);
    setStatus('all');
  };

  const handlePaymentConfirm = (accountId: string, paymentDate: string, recordInLedger: boolean) => {
    if (!payingInvoice) return;
    const targetAccount = accounts.find(a => a.id === accountId);

    if (recordInLedger && ledgerStatuses.get(payingInvoice.id)) {
      toast.error('Review the linked payment before recording another.');
      return;
    }
    if (recordInLedger) {
      if (!accountId) {
        toast.error('Select an account to record this transaction');
        return;
      }
      const { transaction, updatedInvoice } = buildInvoicePaymentTransaction({
        invoice: payingInvoice,
        accountId,
        paymentDate,
      });
      saveTransaction([transaction], []);
      saveInvoice(updatedInvoice);
      toast.success(
        payingInvoice.status === 'paid'
          ? `Recorded in ${targetAccount?.name ?? 'ledger'}`
          : `${payingInvoice.number} marked as paid & recorded in ${targetAccount?.name ?? 'ledger'}`
      );
    } else {
      saveInvoice({
        ...payingInvoice,
        status: 'paid',
        paidDate: paymentDate,
        paymentAccountId: accountId || undefined,
      });
      toast.success(`${payingInvoice.number} marked as paid`);
    }
    setPayingInvoice(null);
  };

  const printDocument = (doc: Invoice) => {
    const html = renderPrintableInvoiceHtml(doc, formatCurrency);
    // Print through a hidden same-origin iframe so iOS/iPadOS/macOS standalone PWAs open the native print/PDF sheet
    // instead of returning null from `window.open(..., 'noopener')`.
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      iframe.remove();
    };
    const fallbackTimer = window.setTimeout(cleanup, 60_000);

    iframe.onload = () => {
      const frameWin = iframe.contentWindow;
      if (!frameWin) {
        window.clearTimeout(fallbackTimer);
        cleanup();
        toast.error('Unable to open the print preview');
        return;
      }
      frameWin.addEventListener('afterprint', () => {
        window.clearTimeout(fallbackTimer);
        cleanup();
      }, { once: true });
      window.setTimeout(() => {
        try {
          frameWin.focus();
          frameWin.print();
        } catch {
          window.clearTimeout(fallbackTimer);
          cleanup();
          toast.error('Unable to open the print preview');
        }
      }, 100);
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  };

  const menuFor = (doc: Invoice): MenuAction[] => [
    { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => setEditor({ type: doc.type, invoice: doc }) },
    ...(doc.type === 'invoice' && doc.status !== 'paid'
      ? [{ id: 'mark-paid', label: 'Mark as paid', icon: 'checkmark-circle-02', onAction: () => setPayingInvoice(doc) }]
      : []),
    ...(canRecordInvoiceInLedger(doc) && !ledgerStatuses.get(doc.id)
      ? [{ id: 'record-ledger', label: 'Record in ledger', icon: 'checkmark-circle-02', onAction: () => setPayingInvoice(doc) }]
      : []),
    ...(doc.type === 'quote' && doc.status !== 'accepted'
      ? [{ id: 'mark-accepted', label: 'Mark as accepted', icon: 'checkmark-circle-02', onAction: () => { saveInvoice({ ...doc, status: 'accepted' }); toast.success(`${doc.number} accepted`); } }]
      : []),
    ...(doc.type === 'quote' ? [{ id: 'convert', label: 'Turn into invoice', icon: 'invoice-02', onAction: () => (doc.status === 'accepted' ? setConverting(doc) : convert(doc)) }] : []),
    { id: 'print', label: 'Print / PDF', icon: 'printer', onAction: () => printDocument(doc) },
    { id: 'delete', label: 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => setDeleting(doc) },
  ];

  const stats: PageStat[] = [
    { label: 'Paid this month', icon: 'checkmark-circle-02', value: summary.paidThisMonth, format: 'money', currency: getMainCurrency() },
    { label: 'Outstanding', icon: 'clock-01', value: summary.outstanding, format: 'money', currency: getMainCurrency() },
    { label: 'Overdue', icon: 'alert-02', value: summary.overdue, format: 'money', currency: getMainCurrency(), ...(summary.overdueCount > 0 ? { badge: `${summary.overdueCount} late`, badgeTone: 'tomato' as const } : {}) },
  ];

  const statusItems = [{ id: 'all', label: 'All' }, ...(type === 'quote' ? QUOTE_STATUSES : INVOICE_STATUSES).map(id => ({ id, label: STATUS_LABELS[id] }))];

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title="Invoices"
        stats={stats}
        actions={
          <div className="flex flex-wrap gap-2">
            {invoices.length > 0 && <Button variant="secondary" icon="download" onPress={handleExportAgingCsv}>Export CSV</Button>}
            <Button variant="secondary" onPress={() => setEditor({ type: 'quote' })}>New quote</Button>
            <Button icon="add-01" onPress={() => setEditor({ type: 'invoice' })}>New invoice</Button>
          </div>
        }
      />

      {invoices.length === 0 ? (
        <EmptyState icon="invoice-01" title="No invoices yet" description="Draft a quote or an invoice, and follow it until it's paid." actionLabel="New invoice" onAction={() => setEditor({ type: 'invoice' })} secondaryActionLabel="New quote" onSecondaryAction={() => setEditor({ type: 'quote' })} />
      ) : (
        <>
          <section aria-label="Money owed to you" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 className="type-card-title text-ink">Money owed to you</h2>
              <p className="type-caption text-muted">
                Receivable settled <Amount value={rpSummary.receivablesSettled} currency={rpSummary.reportingCurrency} /> · Open quotes <Amount value={summary.openQuotes} currency={getMainCurrency()} /> · Payables outstanding <Amount value={rpSummary.payablesOutstanding} currency={rpSummary.reportingCurrency} />
              </p>
            </div>
            <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-inset" aria-hidden>
              {summary.aging.filter(bucket => bucket.total > 0).map(bucket => <span key={bucket.id} className="h-full" style={{ width: `${(bucket.total / openTotal) * 100}%`, background: AGING_COLORS[bucket.id] }} />)}
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 min-[900px]:grid-cols-4">
              {summary.aging.map(bucket => (
                <div key={bucket.id}>
                  <dt className="type-label flex items-center gap-1.5 text-muted"><span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: AGING_COLORS[bucket.id] }} />{bucket.label}</dt>
                  <dd className="type-figure-row text-ink"><Amount value={bucket.total} currency={getMainCurrency()} /></dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-label="Documents" className="surface-card min-w-0 rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="flex flex-wrap items-end gap-3">
              <SegmentedControl items={TYPES} activeId={type} onChange={id => { setType(id as InvoiceType); setStatus('all'); }} />
              <TextInput className="min-w-0 flex-1 max-md:basis-full md:max-w-xs" label="Search" placeholder="Name or number" value={search} onChange={setSearch} />
              <SegmentedControl scrollable items={statusItems} activeId={status} onChange={id => setStatus(id as InvoiceStatus | 'all')} />
            </div>
            {documents.length === 0 ? (
              <p className="type-body py-10 text-center text-muted">Nothing matches this view.</p>
            ) : isPhone ? (
              <ul className="mt-2 divide-y divide-line">
                {documents.slice(0, shown).map(doc => <DocumentRow ledgerStatus={ledgerStatuses.get(doc.id) ?? ''} key={doc.id} doc={doc} today={today} isPhone menu={menuFor(doc)} onOpen={() => setEditor({ type: doc.type, invoice: doc })} />)}
              </ul>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th scope="col" className="type-label py-2 pr-3 text-muted">Name</th>
                      <th scope="col" className="type-label px-3 py-2 text-muted">Status</th>
                      <th scope="col" className="type-label px-3 py-2 text-muted">Date</th>
                      <th scope="col" className="type-label px-3 py-2 text-right text-muted">Total</th>
                      <th scope="col"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.slice(0, shown).map(doc => <DocumentRow ledgerStatus={ledgerStatuses.get(doc.id) ?? ''} key={doc.id} doc={doc} today={today} isPhone={false} menu={menuFor(doc)} onOpen={() => setEditor({ type: doc.type, invoice: doc })} />)}
                  </tbody>
                </table>
              </div>
            )}
            <ShowMore remaining={documents.length - shown} onPress={() => setShown(count => count + PAGE_SIZE)} />
          </section>
        </>
      )}

      {editor && <InvoiceModal invoice={editor.invoice} initialType={editor.type} onSave={save} onClose={() => setEditor(null)} />}
      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => { if (deleting) deleteInvoice(deleting.id); setDeleting(null); }}
        title={`Delete ${deleting?.number ?? 'this document'}?`}
        message="You can't undo this."
        confirmLabel="Delete"
        isDestructive
      />
      <ConfirmDialog
        isOpen={!!converting}
        onClose={() => setConverting(null)}
        onConfirm={() => { if (converting) convert(converting); setConverting(null); }}
        title="Create another invoice?"
        message="This quote is already accepted, so it may have an invoice."
        confirmLabel="Create invoice"
      />
      {payingInvoice && (
        <InvoicePaymentDialog
          invoice={payingInvoice}
          accounts={accounts}
          today={today}
          onClose={() => setPayingInvoice(null)}
          onConfirm={handlePaymentConfirm}
        />
      )}
    </div>
  );
};

export default InvoicesPage;
