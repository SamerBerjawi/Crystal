import type { ForecastEvent } from '../utils/forecastModel';
import { INCOME_LABELS } from './ScheduledIncomeFields';
import React from 'react';
import { getMainCurrency, parseLocalDate } from '../utils';
import type { Transaction } from '../types';
import type { Occurrence } from '../utils/scheduleModel';
import { describeGoalEvent, describeOccurrence, goalSourceHref, invoiceSourceHref, tripSourceHref } from '../utils/eventDetail';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { Amount } from './ui/Money';
import { SidePanel } from './ui/Overlays';

interface EventDetailSheetProps {
  occurrence: Occurrence;
  accountName: (id?: string) => string | undefined;
  transactionDate?: (id: string) => string | undefined;
  /** Projected total of the page's selected accounts after this payment, if the page has a projection. */
  balanceAfter?: number;
  fx?: ForecastEvent['fx'];
  onClose: () => void;
  /** Forecast-only change (amount, date, account, skip, leave out, resolve, reset). Works for derived items too. */
  onAdjust: (o: Occurrence) => void;
  /** Change the source record (series or bill). Not offered for derived payments. */
  onEditSource?: (o: Occurrence) => void;
  /** Post a real transaction for it (Ledger write). */
  onPost?: (o: Occurrence) => void;
  /** Bills only: payments linked to it and booked ones that could be, with match and unlink (P2-03). */
  payments?: { linked: Transaction[]; candidates: Transaction[]; onMatch: (txId: string) => void; onUnmatch: (txId: string) => void };
}

const shortDay = (date: string) => parseLocalDate(date.slice(0, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const longDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const openSource = (path: string) => {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-baseline justify-between gap-3 py-2">
    <dt className="type-caption text-muted">{label}</dt>
    <dd className="type-body text-right text-ink">{children}</dd>
  </div>
);

const ForecastRateRows = ({ fx }: { fx?: ForecastEvent['fx'] }) => (
  <>{fx?.map(({ from, to, rate }) => (
    <Row key={from + to} label="Forecast exchange rate">
      {rate === null ? `Unavailable for ${from} to ${to}` : `1 ${from} = ${rate.toLocaleString(undefined, { maximumSignificantDigits: 8 })} ${to}`}
    </Row>
  ))}</>
);

/**
 * One planned payment, the same on every page (Planning 3.0 P2-02): where it comes from, its status, due and expected
 * and paid dates, source and forecast amounts side by side, what was changed, and the actions that fit it.
 */
const EventDetailSheet: React.FC<EventDetailSheetProps> = ({ occurrence: o, accountName, transactionDate, balanceAfter, fx, onClose, onAdjust, onEditSource, onPost, payments }) => {
  const d = describeOccurrence(o, transactionDate);
  const invoiceHref = invoiceSourceHref(o);
  const tripHref = tripSourceHref(o.bill?.tripId);
  const sign = o.flow === 'in' ? 1 : -1;
  const isClosed = d.status === 'paid' || d.status === 'skipped' || d.status === 'left out' || d.status === 'resolved without transaction';
  const account = o.flow === 'move'
    ? `${accountName(o.accountId) ?? 'External'} to ${accountName(o.toAccountId) ?? 'External'}`
    : accountName(o.accountId) ?? 'No account';

  return (
    <SidePanel
      isOpen
      onClose={onClose}
      title={o.merchant || o.description}
      description={o.invoiceId ? d.sourceLabel : d.certainty === 'estimated' ? `${d.sourceLabel}, estimated by you` : `${d.sourceLabel}, ${d.certainty === 'contractual' ? 'set by the contract or account' : 'planned by you'}`}
      footer={
        <div className="flex flex-wrap gap-2">
          {onPost && !isClosed && !o.isReadOnly && <Button onPress={() => onPost(o)}>Post payment</Button>}
          <Button variant="secondary" onPress={() => onAdjust(o)}>Adjust in forecast</Button>
          {onEditSource && !o.isReadOnly && <Button variant="ghost" onPress={() => onEditSource(o)}>{o.source === 'recurring' ? 'Edit series' : 'Edit bill'}</Button>}
          {invoiceHref && <Button variant="ghost" onPress={() => { onClose(); openSource(invoiceHref); }}>Open invoice</Button>}
          {tripHref && <Button variant="ghost" onPress={() => { onClose(); openSource(tripHref); }}>Open trip</Button>}
          {d.sourceAccountId && <Button variant="ghost" onPress={() => { onClose(); openSource(`/accounts/${encodeURIComponent(d.sourceAccountId!)}`); }}>Open account</Button>}
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        <Badge tone={d.status === 'overdue' ? 'attention' : d.status === 'paid' ? 'positive' : 'neutral'}>{d.status[0].toUpperCase() + d.status.slice(1)}</Badge>
        {d.certainty === 'conditional' && <Badge tone="attention">Conditional income</Badge>}
        {(o.bill?.fixedPaymentDate || o.series?.fixedPaymentDate) && <Badge tone="neutral">Fixed date for suggestions</Badge>}
        {d.changed.length > 0 && <Badge tone="neutral">Changed in forecast</Badge>}
        {d.conflicts.length > 0 && <Badge tone="attention">Source changed</Badge>}
      </div>

      <dl className="divide-y divide-line">
        {d.incomeKind && <Row label="Income type">{INCOME_LABELS[d.incomeKind]}</Row>}
        <Row label={d.changed.includes('amount') ? 'Expected (your change)' : 'Expected'}><Amount value={sign * d.expectedAmount} currency={o.currency} /></Row>
        {(d.changed.includes('amount') || d.sourceAmount !== d.expectedAmount) && <Row label="From the source"><Amount value={sign * d.sourceAmount} currency={o.currency} /></Row>}
        {d.paidAmount > 0 && <Row label="Already paid"><Amount value={d.paidAmount} currency={o.currency} /></Row>}
        {d.principal !== undefined && d.interest !== undefined && (
          <Row label="Principal / interest"><Amount value={d.principal} currency={o.currency} /> / <Amount value={d.interest} currency={o.currency} /></Row>
        )}
        <Row label="Due">{d.dates.due ? longDay(d.dates.due) : 'No due date recorded'}</Row>
        {d.dates.expected !== d.dates.due && <Row label="Expected on">{longDay(d.dates.expected)}</Row>}
        {d.dates.paid && <Row label="Paid on">{longDay(d.dates.paid)}</Row>}
        <Row label="Account">{account}{d.changed.includes('account') ? ' (your change)' : ''}</Row>
        <Row label="Currency">{o.currency}{o.bill?.currencyUnverified && <> · Unverified currency</>}</Row>
        <ForecastRateRows fx={fx} />
        {balanceAfter !== undefined && !isClosed && <Row label="Balance after (selected accounts)"><Amount value={balanceAfter} currency={getMainCurrency()} /></Row>}
      </dl>

      {!isClosed && d.reopeningReason && <p className="type-caption mt-3 text-muted">{d.reopeningReason}</p>}
      {d.missingPaymentCount > 0 && (
        <p className="type-caption mt-3 text-attention-text">
          {d.missingPaymentCount === 1 ? 'One linked payment could not be found in the ledger.' : d.missingPaymentCount + ' linked payments could not be found in the ledger.'}
        </p>
      )}
      {(d.changed.length > 0 || d.reason) && (
        <p className="type-caption mt-3 text-muted">
          Changed in the forecast only{d.changedAt ? ` on ${new Date(d.changedAt).toLocaleDateString()}` : ''}{d.reason ? `: ${d.reason}` : ''}. The {o.source === 'recurring' ? 'series' : 'source record'} and your transactions are unchanged.
        </p>
      )}
      {d.conflicts.length > 0 && (
        <p className="type-caption mt-2 text-attention-text">The source changed since your edit ({d.conflicts.join(', ')}). Your values still apply; reset them under Adjust in forecast.</p>
      )}
      {payments && (payments.linked.length > 0 || (!isClosed && payments.candidates.length > 0)) && (
        <section className="mt-4" aria-label="Payments">
          {payments.linked.length > 0 && (
            <>
              <h3 className="type-caption text-muted">Paid with</h3>
              <ul className="divide-y divide-line">
                {payments.linked.map(tx => (
                  <li key={tx.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="type-body min-w-0 truncate text-ink">{shortDay(tx.date)} · {tx.merchant || tx.description}</span>
                    <span className="flex items-center gap-2">
                      <Amount value={tx.amount} currency={tx.currency} />
                      <Button size="sm" variant="ghost" onPress={() => payments.onUnmatch(tx.id)} aria-label={`Unlink the ${shortDay(tx.date)} payment`}>Unlink</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!isClosed && payments.candidates.length > 0 && (
            <>
              <h3 className="type-caption mt-3 text-muted">Already paid? Match a booked payment</h3>
              <ul className="divide-y divide-line">
                {payments.candidates.map(tx => (
                  <li key={tx.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="type-body min-w-0 truncate text-ink">{shortDay(tx.date)} · {tx.merchant || tx.description}</span>
                    <span className="flex items-center gap-2">
                      <Amount value={tx.amount} currency={tx.currency} />
                      <Button size="sm" variant="secondary" onPress={() => payments.onMatch(tx.id)} aria-label={`Match the ${shortDay(tx.date)} payment`}>Match</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {d.status === 'resolved without transaction' && (
        <p className="type-caption mt-2 text-muted">Marked as settled by hand. No transaction was recorded, so no cash moved in Crystal.</p>
      )}
    </SidePanel>
  );
};

export function GoalEventDetailSheet({ event, accountName, onClose, onEditGoal, onAdjust }: {
  event: ForecastEvent;
  accountName: (id?: string) => string | undefined;
  onClose: () => void;
  onEditGoal?: () => void;
  onAdjust?: (occurrence: Occurrence) => void;
}) {
  const d = describeGoalEvent(event);
  const href = goalSourceHref(event.goalId);
  const edit = onEditGoal ?? (href ? () => { onClose(); openSource(href); } : undefined);
  const currency = getMainCurrency();
  const occurrence = event.goalOccurrence;
  const excluded = occurrence?.status === 'skipped';
  return (
    <SidePanel isOpen onClose={onClose} title={event.description}
      description={d.internalTransfer ? 'Planned transfer between selected accounts' : 'Planned goal movement'}
      footer={<div className="flex flex-wrap gap-2">
        {edit && <Button variant="secondary" onPress={edit}>Edit goal</Button>}
        {occurrence && onAdjust && <Button onPress={() => onAdjust(occurrence)}>Adjust in forecast</Button>}
      </div>}
    >
      <Badge tone={event.overdue && !excluded ? 'attention' : 'neutral'}>
        {occurrence?.manualResolution ? 'Resolved without transaction' : excluded ? 'Excluded' : event.overdue ? 'Overdue' : 'Planned'}
      </Badge>
      <dl className="divide-y divide-line">
        {event.dueDate !== d.date && <Row label="Original due date">{longDay(event.dueDate)}</Row>}
        <Row label="Expected on">{longDay(d.date)}</Row>
        {occurrence?.sourceValues && occurrence.sourceValues.amount !== occurrence.amount && (
          <Row label="Source amount"><Amount value={occurrence.sourceValues.amount} currency={d.native.currency} /></Row>
        )}
        <Row label="Planned amount"><Amount value={Math.abs(d.native.amount)} currency={d.native.currency} /></Row>
        {d.legs.map(leg => (
          <Row key={leg.accountId ?? 'unassigned'} label={accountName(leg.accountId ?? undefined) ?? 'Unassigned'}>
            <Amount value={leg.amount} currency={currency} tone="flow" />
          </Row>
        ))}
        <ForecastRateRows fx={event.fx} />
        <Row label="Cash change (selected accounts)"><Amount value={excluded || event.overdue ? 0 : d.effect} currency={currency} /></Row>
      </dl>
      {event.overdue && !excluded && <p className="type-caption text-muted">Choose an expected date to include this overdue movement in projected cash.</p>}
    </SidePanel>
  );
}

export default EventDetailSheet;
