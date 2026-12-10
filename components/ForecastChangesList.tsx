import React from 'react';
import type { Currency, RecurringTransactionOverride } from '../types';
import { parseLocalDate } from '../utils';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';
import { MerchantLogo } from './EntityIcon';

interface ForecastChangesListProps {
  overrides: RecurringTransactionOverride[];
  /** Name and currency of a live source; undefined when the source no longer exists. */
  sourceOf: (sourceId: string) => { name: string; currency: Currency } | undefined;
  onRestore: (override: RecurringTransactionOverride) => void;
  onForget: (override: RecurringTransactionOverride) => void;
}

const day = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Planning 3.0 (P1-03, Calendar archive): payments you skipped, left out of the forecast or resolved without a
 * transaction, at any date, so none of them is lost. Overrides whose source is gone are shown, never re-attached.
 */
const ForecastChangesList: React.FC<ForecastChangesListProps> = ({ overrides, sourceOf, onRestore, onForget }) => {
  const rows = overrides
    .filter(o => o.isSkipped || o.suppressed || o.manualResolution || !sourceOf(o.recurringTransactionId))
    .sort((a, b) => b.originalDate.localeCompare(a.originalDate));
  if (rows.length === 0) return null;
  return (
    <section aria-label="Changed in the forecast" className="surface-card rounded-[var(--radius-xl)] p-5 max-md:p-4">
      <div className="flex items-center gap-2 border-b border-line pb-4">
        <h2 className="type-card-title text-ink">Changed in the forecast</h2>
        <Badge tone="neutral">{rows.length}</Badge>
      </div>
      <p className="type-caption mt-2 text-muted">Left out, skipped or resolved by hand. The source and your transactions were not changed.</p>
      <ul className="mt-3 divide-y divide-line">
        {rows.map(o => {
          const source = sourceOf(o.recurringTransactionId);
          const isInvoice = o.recurringTransactionId.startsWith('invoice:');
          const due = isInvoice || o.source?.date === '' ? o.source?.date : o.originalDate;
          const state = !source ? 'Source no longer exists' : o.suppressed ? 'Left out' : o.manualResolution ? 'Resolved, no transaction' : 'Skipped';
          return (
            <li key={`${o.recurringTransactionId}|${o.originalDate}`} className="-mx-2 flex min-h-14 flex-wrap items-center gap-3 rounded-[var(--radius-md)] px-2 py-2.5">
              <MerchantLogo name={source?.name ?? '?'} size={36} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="type-body-strong truncate text-ink">{source?.name ?? o.recurringTransactionId}</span>
                  <Badge tone={source ? 'neutral' : 'attention'}>{state}</Badge>
                </p>
                <p className="type-caption mt-0.5 text-muted">
                  {due ? `Due ${day(due)}` : 'No due date recorded'}{o.reason ? ` · ${o.reason}` : ''}{o.updatedAt ? ` · changed ${new Date(o.updatedAt).toLocaleDateString()}` : ''}
                </p>
              </div>
              {o.source && source && <span className="type-figure-row shrink-0 text-ink"><Amount value={isInvoice ? o.source.amount : -o.source.amount} currency={source.currency} /></span>}
              {source
                ? <Button variant="secondary" size="sm" icon="refresh" onPress={() => onRestore(o)}>Restore</Button>
                : <Button variant="ghost" size="sm" onPress={() => onForget(o)}>Remove change</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default ForecastChangesList;
