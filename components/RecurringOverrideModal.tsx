import { invoiceCashAccounts } from '../utils/invoicesModel';
import React, { useMemo, useState } from 'react';
import { getMainCurrency, parseLocalDate, safeRound } from '../utils';
import type { ProjectionImpact } from '../utils/forecastModel';
import type { Account, RecurringTransactionOverride } from '../types';
import type { Occurrence } from '../utils/scheduleModel';
import { parseAmountInput } from '../utils/scheduleModel';
import { applyOccurrenceAction, type OccurrenceAction } from '../utils/occurrenceOverrides';
import { isSpendingAllowance } from '../utils/spendingAllowances';
import { useAccountPickerOptions } from '../hooks/useAccountPickerOptions';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { AmountInput, DateInput, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Dialog } from './ui/Overlays';
import { Select } from './ui/Pickers';

interface RecurringOverrideModalProps {
  occurrence: Occurrence;
  accounts: Account[];
  recurringTransactionOverrides: RecurringTransactionOverride[];
  onClose: () => void;
  onSave: (override: RecurringTransactionOverride) => void;
  onDelete: (recurringTransactionId: string, originalDate: string) => void;
  /** What the draft does to the page's forecast before saving (P2-02). Pages without a projection leave it out. */
  preview?: (draft: RecurringTransactionOverride | null) => ProjectionImpact | null;
}

const shortDay = (date: string) => {
  const day = parseLocalDate(date);
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
const longDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * One planned payment, forecast only (SCH-10, Planning 3.0 P1-03/P1-05): change its expected amount, date or
 * account, skip it, leave it out of the forecast, or mark it resolved without a transaction. The source (series,
 * loan schedule, card statement, tax term) and the Ledger are never changed here. Reset brings back the source values.
 */
const RecurringOverrideModal: React.FC<RecurringOverrideModalProps> = ({ occurrence: o, accounts, recurringTransactionOverrides, onClose, onSave, onDelete, preview }) => {
  const existing = recurringTransactionOverrides.find(item => item.recurringTransactionId === o.sourceId && item.originalDate === o.originalDate);
  const source = o.sourceValues ?? { amount: o.originalAmount ?? o.amount, date: o.date, accountId: o.accountId };
  const openedRevision = useMemo(() => existing?.revision ?? 0, []); // eslint-disable-line react-hooks/exhaustive-deps
  const accountOptions = useAccountPickerOptions(accounts);
  const receivingAccounts = o.invoiceId ? invoiceCashAccounts(accounts, o.currency) : null;

  const startAmount = safeRound(Math.abs(existing?.amount ?? source.amount), 2).toFixed(2);
  const startDate = existing?.date || source.date;
  const startAccount = existing?.accountId || source.accountId || '';
  const [amount, setAmount] = useState(startAmount);
  const [date, setDate] = useState(startDate);
  const [accountId, setAccountId] = useState(startAccount);
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [error, setError] = useState<string | null>(null);
  const isDirty = amount !== startAmount || date !== startDate || accountId !== startAccount || reason !== (existing?.reason ?? '');

  const run = (action: OccurrenceAction) => {
    const result = applyOccurrenceAction(existing, { sourceId: o.sourceId, originalDate: o.originalDate, source }, action, new Date(), openedRevision);
    if (result.ok === false) { setError(result.conflict); return; }
    if (result.override) onSave(result.override);
    else onDelete(o.sourceId, o.originalDate);
    onClose();
  };

  // The edit the form describes; shared by Save and the preview so both mean the same thing.
  const editAction = (): OccurrenceAction | null => {
    const typed = parseAmountInput(amount);
    if (!Number.isFinite(typed)) return null;
    const amountChanged = Math.abs(typed - source.amount) > 0.005 || existing?.amount !== undefined;
    return { type: 'edit', ...(amountChanged ? { amount: typed } : {}), ...(date ? { date } : {}), accountId: accountId || undefined, reason };
  };

  const save = () => {
    if (receivingAccounts && date && !receivingAccounts.some(account => account.id === accountId)) {
      setError('Choose an available receiving account in the invoice currency.');
      return;
    }
    const action = editAction();
    if (!action) { setError('Enter an amount.'); return; }
    run(action);
  };

  const impact = useMemo(() => {
    if (!preview || !isDirty) return null;
    const action = editAction();
    if (!action) return null;
    const result = applyOccurrenceAction(existing, { sourceId: o.sourceId, originalDate: o.originalDate, source }, action, new Date(), openedRevision);
    return result.ok ? preview(result.override) : null;
  }, [preview, isDirty, amount, date, accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSkipped = !!existing?.isSkipped;
  const isSuppressed = !!existing?.suppressed;
  const isResolved = !!existing?.manualResolution;
  const isClosedPeriod = !!existing?.closedPeriod;
  const isAllowance = isSpendingAllowance(o.series);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={`Change ${o.merchant || o.description}`}
      description={!source.date ? "Set an expected date for this item in the forecast." : `Only the payment planned for ${longDay(o.invoiceId || o.goalId ? source.date : o.originalDate)}, in the forecast. ${o.source === 'recurring' ? 'The series' : 'The source record'} and your transactions stay as they are.`}
      isDirty={isDirty}
      footer={close => (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {(o.source === 'recurring' || o.goalId) && (
              <Button variant="ghost" onPress={() => run(isSkipped ? { type: 'reset', fields: ['skip'] } : { type: 'skip', reason })}>{isSkipped ? 'Include it' : 'Skip it'}</Button>
            )}
            {isAllowance && (
              <Button variant="ghost" onPress={() => run(isClosedPeriod ? { type: 'reset', fields: ['close'] } : { type: 'close', reason })}>{isClosedPeriod ? 'Reopen period' : 'Close period'}</Button>
            )}
            <Button variant="ghost" onPress={() => run(isSuppressed ? { type: 'reset', fields: ['suppress'] } : { type: 'suppress', reason })}>{isSuppressed ? 'Restore to forecast' : 'Leave out of forecast'}</Button>
            <Button variant="ghost" onPress={() => run(isResolved ? { type: 'reset', fields: ['resolve'] } : { type: 'resolve', reason })}>{isResolved ? 'Reopen' : 'Resolved, no transaction'}</Button>
            {existing && <Button variant="ghost" onPress={() => run({ type: 'reset' })}>Reset to source</Button>}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onPress={close}>Cancel</Button>
            <Button onPress={save}>Save changes</Button>
          </div>
        </div>
      )}
    >
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="rounded-[var(--radius-md)] bg-inset/50 p-3 type-caption text-muted" aria-label="Source values">
          <p className="flex flex-wrap items-center gap-2">
            <span>From the source:</span>
            <span className="font-medium text-ink"><Amount value={source.amount} currency={o.currency} /></span>
            <span>{source.date ? `on ${longDay(source.date)}` : 'No due date recorded'}</span>
            {!o.invoiceId && !o.goalId && source.date && source.date !== o.originalDate && <span>(moved from {longDay(o.originalDate)} by the {o.series?.nonBusinessDates?.length ? 'business-day' : 'weekend'} rule)</span>}
            {existing && <Badge tone="neutral">Changed{existing.updatedAt ? `, ${new Date(existing.updatedAt).toLocaleDateString()}` : ''}</Badge>}
            {isSuppressed && <Badge tone="neutral">Left out</Badge>}
            {isClosedPeriod && <Badge tone="neutral">Closed period</Badge>}
            {isResolved && <Badge tone="neutral">Resolved without transaction</Badge>}
          </p>
          {!!o.conflicts?.length && (
            <p className="mt-1 text-attention-text">The source changed since you edited this ({o.conflicts.join(', ')}). Your values still apply; reset to use the new ones.</p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <DateInput label="Expected date" value={date} onChange={setDate} />
          <AmountInput label="Expected amount" value={amount} onChange={setAmount} currency={o.currency} />
        </div>
        {(o.flow !== 'move' || o.goalId) && (
          <Select label={o.flow === 'in' ? "Receiving account" : "Paying account"} options={accountOptions({ selected: accountId }).filter(option => receivingAccounts ? receivingAccounts.some(account => account.id === option.id) : !o.goalId || accounts.some(account => account.id === option.id && account.currency === o.currency && account.status !== 'closed'))} value={accountId || null} onChange={setAccountId} placeholder="No account" />
        )}
        <TextInput label="Reason (optional)" value={reason} onChange={setReason} />
        {impact && (
          <div className="rounded-[var(--radius-md)] bg-inset/50 p-3" aria-live="polite" aria-label="Effect on the forecast">
            <p className="type-caption text-muted">If you save, for the selected accounts:</p>
            <dl className="mt-1 grid grid-cols-2 gap-2">
              <div>
                <dt className="type-caption text-muted">Lowest point</dt>
                <dd className="type-body text-ink">
                  {impact.lowestBefore && <><Amount value={impact.lowestBefore.value} currency={getMainCurrency()} /> → </>}
                  {impact.lowestAfter && <><Amount value={impact.lowestAfter.value} currency={getMainCurrency()} /> <span className="type-caption text-muted">on {shortDay(impact.lowestAfter.date)}</span></>}
                </dd>
              </div>
              <div>
                <dt className="type-caption text-muted">End of horizon</dt>
                <dd className="type-body text-ink"><Amount value={impact.endBefore} currency={getMainCurrency()} /> → <Amount value={impact.endAfter} currency={getMainCurrency()} /></dd>
              </div>
            </dl>
          </div>
        )}
        {error && <p role="alert" className="type-caption text-negative">{error}</p>}
      </form>
    </Dialog>
  );
};

export default RecurringOverrideModal;
