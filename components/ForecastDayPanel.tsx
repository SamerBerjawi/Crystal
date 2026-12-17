import React from 'react';
import { parseLocalDate, getMainCurrency } from '../utils';
import { addDays, iso } from '../utils/scheduleModel';
import type { ForecastEvent } from '../utils/forecastModel';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { DateInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { SidePanel } from './ui/Overlays';

const KIND_LABEL = { recurring: 'Recurring', bill: 'One-time', loan: 'Loan', card: 'Card', property: 'Property', goal: 'Goal', ledger: 'Booked' };

interface ForecastDayPanelProps {
  date: string;
  events: ForecastEvent[];
  balance?: number;
  /** Set when the panel opened on a group of bubbles, which can span a week. */
  title?: string;
  /** Day after the next expected income, for quick-rescheduling a payment. */
  nextIncomeDate?: string;
  onClose: () => void;
  onEdit: (event: ForecastEvent) => void;
  onMove: (event: ForecastEvent, toDate: string) => void;
  onSkip?: (event: ForecastEvent) => void;
  onWithhold?: (event: ForecastEvent) => void;
  onAdd: () => void;
  /** Open the shared event sheet for a scheduled or derived payment (P2-02). */
  onDetails?: (event: ForecastEvent) => void;
}

const fullDate = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const movable = (event: ForecastEvent) => (event.kind === 'recurring' || event.kind === 'bill') && !event.occurrence?.isReadOnly;

/** A day or a bubble: what happens, what it leaves you with, and a date field to move it (FCT-05). */
const ForecastDayPanel: React.FC<ForecastDayPanelProps> = ({ date, events, balance, title, nextIncomeDate, onClose, onEdit, onMove, onSkip, onWithhold, onAdd, onDetails }) => {
  const net = events.reduce((sum, event) => sum + event.amount, 0);
  return (
    <SidePanel
      isOpen
      onClose={onClose}
      title={title ?? fullDate(date)}
      footer={<Button variant="secondary" icon="add-01" onPress={onAdd}>Add to this day</Button>}
    >
      <dl className="mb-4 flex gap-8">
        <div><dt className="type-label text-muted">Net change</dt><dd className="type-figure-lg text-ink"><Amount value={net} currency={getMainCurrency()} tone="flow" /></dd></div>
        {balance !== undefined && <div><dt className="type-label text-muted">Balance</dt><dd className="type-figure-lg text-ink"><Amount value={balance} currency={getMainCurrency()} /></dd></div>}
      </dl>
      {events.length === 0 ? (
        <p className="type-body text-muted">Nothing is planned for this day.</p>
      ) : (
        <ul className="space-y-4">
          {events.map(event => (
            <li key={event.key} className="rounded-[var(--radius-lg)] bg-inset p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {onDetails && event.occurrence
                    ? <button type="button" onClick={() => onDetails(event)} aria-label={`Details for ${event.description}`} className="type-body-strong block max-w-full cursor-pointer truncate text-left text-ink underline-offset-2 hover:underline">{event.description}</button>
                    : <p className="type-body-strong truncate text-ink">{event.description}</p>}
                  <p className="type-caption mt-0.5 flex flex-wrap items-center gap-1.5 text-muted">
                    {KIND_LABEL[event.kind]}
                    {event.overdue && <Badge tone="attention">Overdue</Badge>}
                    {event.transferInfo?.inTransitDelta && event.transferInfo.inTransitDelta > 0 && (
                      <Badge tone="attention">In transit until {event.transferInfo.toDate}</Badge>
                    )}
                    {event.transferInfo?.feeAmount && event.transferInfo.feeAmount > 0 && (
                      <Badge tone="neutral">Fee <Amount value={event.transferInfo.feeAmount} currency={getMainCurrency()} /></Badge>
                    )}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="type-figure-row text-ink"><Amount value={event.amount} currency={getMainCurrency()} tone="flow" /></p>
                  <p className="type-caption text-muted">Leaves <Amount value={event.balanceAfter} currency={getMainCurrency()} /></p>
                </div>
              </div>
              {movable(event) ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-end gap-2">
                    <DateInput className="min-w-0 flex-1" label="Date" value={event.date} onChange={value => { if (value && value !== event.date) onMove(event, value); }} />
                    <Button variant="secondary" onPress={() => onEdit(event)}>Edit</Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onMove(event, iso(addDays(parseLocalDate(event.date), 7)))}
                      className="type-caption cursor-pointer rounded-full border border-line bg-solid px-2.5 py-1 font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface"
                    >
                      +1 week
                    </button>
                    {nextIncomeDate && nextIncomeDate > event.date && event.amount < 0 && (
                      <button
                        type="button"
                        onClick={() => onMove(event, nextIncomeDate)}
                        className="type-caption cursor-pointer rounded-full border border-line bg-solid px-2.5 py-1 font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface"
                      >
                        After next income
                      </button>
                    )}
                    {onWithhold && event.occurrence?.bill?.id?.startsWith('warrant-tax-') && (
                      <button
                        type="button"
                        onClick={() => onWithhold(event)}
                        className="type-caption cursor-pointer rounded-full border border-line bg-solid px-2.5 py-1 font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface"
                      >
                        Withheld from income
                      </button>
                    )}
                    {onSkip && (
                      <button
                        type="button"
                        onClick={() => onSkip(event)}
                        className="type-caption cursor-pointer rounded-full border border-line bg-solid px-2.5 py-1 font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                      >
                        {event.occurrence?.bill?.id?.startsWith('warrant-tax-') ? 'Mark as expired' : 'Skip this one'}
                      </button>
                    )}
                  </div>
                </div>
              ) : event.kind === 'goal' ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {onDetails && <Button variant="secondary" onPress={() => onDetails(event)}>Details</Button>}
                  <Button variant="secondary" onPress={() => onEdit(event)}>Edit goal</Button>
                </div>
              ) : event.kind === 'ledger' ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {onDetails && !!event.ledgerTransactionIds?.length &&
                    <Button variant="secondary" onPress={() => onDetails(event)}>Ledger details</Button>}
                  <span className="type-caption text-muted">Booked for a future date</span>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="secondary" onPress={() => onEdit(event)}>Adjust in forecast</Button>
                  <span className="type-caption text-muted">The account keeps its own schedule.</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SidePanel>
  );
};

export default ForecastDayPanel;
