import { useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { toast } from 'sonner';
import type { RecurringTransaction } from '../types';
import { parseLocalDate } from '../utils';
import { addDays, iso, proposeInPlaceOverrideRemaps, proposeSeriesOverrideRemaps } from '../utils/scheduleModel';
import { useScheduleContext } from '../contexts/FinancialDataContext';
import { Button } from '../components/ui/Actions';
import { Amount } from '../components/ui/Money';
import { Dialog } from '../components/ui/Overlays';
import { Select } from '../components/ui/Pickers';

const shortDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function useSeriesOverrideReview(today: string, accountName: (id: string) => string | undefined) {
  const { recurringTransactions, recurringTransactionOverrides, saveRecurringTransaction,
    saveRecurringOverride, deleteRecurringOverride } = useScheduleContext();
  const [remapReview, setRemapReview] = useState<{
    prior: RecurringTransaction;
    ended?: RecurringTransaction;
    successor: RecurringTransaction;
    splitDate: string;
    rows: ReturnType<typeof proposeSeriesOverrideRemaps>;
    choices: Record<string, string>;
    onSaved?: () => void;
  } | null>(null);

  const getRows = (prior: RecurringTransaction, successor: RecurringTransaction, splitDate: string, ended?: RecurringTransaction) =>
    ended ? proposeSeriesOverrideRemaps(prior, splitDate, successor, recurringTransactionOverrides)
      : proposeInPlaceOverrideRemaps(prior, successor, splitDate, recurringTransactionOverrides);

  const saveSeriesEdit = (draft: Omit<RecurringTransaction, 'id'> & { id?: string }, ended?: RecurringTransaction | null, onSaved?: () => void) => {
    const id = ended?.id || draft.id;
    if (!id) {
      saveRecurringTransaction(draft);
      onSaved?.();
      return true;
    }
    const prior = recurringTransactions.find(series => series.id === id);
    if (!prior || (ended && !ended.endDate)) {
      toast.error('The original series is unavailable. Reopen the series edit to review it.');
      return;
    }
    const currentEnded = ended ? { ...prior, endDate: ended.endDate } : undefined;
    const splitDate = ended?.endDate ? iso(addDays(parseLocalDate(ended.endDate), 1)) : today;
    const successor = { ...draft, id: ended ? `rec-${uuidv4()}` : id };
    if (!ended && prior.currency !== successor.currency && recurringTransactionOverrides.some(
      override => override.recurringTransactionId === id && override.originalDate >= today && override.amount !== undefined,
    )) {
      toast.error('Use a future-series edit to change currency when this series has amount overrides.');
      return;
    }
    const rows = getRows(prior, successor, splitDate, currentEnded);
    if (rows.length) {
      setRemapReview({ prior, ended: currentEnded, successor, splitDate, rows, choices: {}, onSaved });
    } else {
      if (currentEnded) saveRecurringTransaction(currentEnded);
      saveRecurringTransaction(successor);
      onSaved?.();
      return true;
    }
  };

  const confirmFutureEdit = () => {
    if (!remapReview) return;
    const { prior, ended, successor, splitDate, rows, choices } = remapReview;
    const current = recurringTransactions.find(series => series.id === prior.id);
    if (!current || JSON.stringify(current) !== JSON.stringify(prior)
      || JSON.stringify(getRows(current, successor, splitDate, ended)) !== JSON.stringify(rows)) {
      toast.error('The series or its overrides changed. Reopen the series edit to review the latest values.');
      setRemapReview(null);
      return;
    }
    if (rows.some(({ override }) => !choices[override.originalDate])) return;
    if (ended) saveRecurringTransaction(ended);
    saveRecurringTransaction(successor);
    const updatedAt = new Date().toISOString();
    for (const { override, target } of rows) {
      if (!target || choices[override.originalDate] !== 'carry') continue;
      if (!ended) deleteRecurringOverride(prior.id, override.originalDate);
      saveRecurringOverride({
        ...override, recurringTransactionId: successor.id, originalDate: target.originalDate,
        source: { amount: Math.abs(successor.amount), date: target.scheduledDate, accountId: successor.accountId },
        revision: 1, updatedAt,
      });
    }
    setRemapReview(null);
    remapReview.onSaved?.();
  };

  const reviewDialog = remapReview ? (
    <Dialog isOpen title="Review future overrides" onClose={() => setRemapReview(null)}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onPress={() => setRemapReview(null)}>Cancel</Button>
        <Button isDisabled={remapReview.rows.some(({ override }) => !remapReview.choices[override.originalDate])}
          onPress={confirmFutureEdit}>Apply series change</Button>
      </div>}
    >
      <p className="type-caption mb-3 text-muted">{remapReview.ended ? 'Choose how each override applies to the new series. Existing overrides stay on the original series.' : 'Choose whether each override follows the revised schedule or stays on its existing date.'}</p>
      <ul className="divide-y divide-line">
        {remapReview.rows.map(({ override, target }) => (
          <li key={override.originalDate} className="space-y-2 py-3">
            <p className="type-body-strong text-ink">{shortDay(override.originalDate)}</p>
            <div className="type-caption flex flex-wrap gap-2 text-muted">
              {override.suppressed && <span>Left out</span>}
              {override.isSkipped && <span>Skipped</span>}
              {override.manualResolution && <span>Resolved manually</span>}
              {override.amount !== undefined && <Amount value={Math.abs(override.amount)} currency={remapReview.prior.currency} />}
              {override.date && <span>Expected {shortDay(override.date)}</span>}
              {override.accountId && <span>{accountName(override.accountId) ?? 'Unavailable account'}</span>}
            </div>
            <Select label={`Override for ${shortDay(override.originalDate)}`} value={remapReview.choices[override.originalDate] ?? ''}
              placeholder="Choose what to do"
              options={[
                ...(target ? [{ id: 'carry', label: `Apply to ${shortDay(target.originalDate)}` }] : []),
                { id: 'keep', label: remapReview.ended ? 'Keep on original series only' : 'Keep on existing date' },
              ]}
              onChange={choice => setRemapReview(previous => previous && ({
                ...previous, choices: { ...previous.choices, [override.originalDate]: choice },
              }))}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  ) : null;
  return { saveSeriesEdit, reviewDialog };
}
