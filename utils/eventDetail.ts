import type { ForecastEvent } from './forecastModel';
import type { BillPayment, ScheduledIncomeKind } from '../types';
import { billLinkIds, occurrenceDates, owningAccountId, scheduledIncomeDetails, type Occurrence, type OccurrenceDates } from './scheduleModel';

import { isSpendingAllowance, type AllowanceOccurrenceState } from './spendingAllowances';

/**
 * What the shared event sheet shows for one planned payment (Planning 3.0 P2-02): where it comes from, how certain
 * it is, its status, its amounts and dates side by side, and what the user changed in the forecast. Pure, so every
 * page that opens the sheet (Calendar, Forecast) shows the same facts.
 */
export interface EventDetail {
  sourceLabel: string;
  /** contractual: loan, card, property, tax term. scheduled: user series or bill. estimated: explicit spending allowance. */
  certainty: 'contractual' | 'scheduled' | 'conditional' | 'estimated';
  incomeKind?: ScheduledIncomeKind;
  status: 'open' | 'overdue' | 'part paid' | 'paid' | 'skipped' | 'left out' | 'resolved without transaction' | 'closed period';
  allowance?: AllowanceOccurrenceState;
  dates: OccurrenceDates;
  /** From the source record, before any forecast change. */
  sourceAmount: number;
  /** What the forecast counts now (what is still open after a part payment). */
  expectedAmount: number;
  /** Already settled by linked transactions. */
  paidAmount: number;
  reopeningReason?: string;
  missingPaymentCount: number;
  /** Fields the user changed in the forecast only. */
  changed: ('amount' | 'date' | 'account')[];
  changedAt?: string;
  reason?: string;
  /** Source values that moved since the user changed them. */
  conflicts: ('amount' | 'date' | 'accountId')[];
  /** Derived payments: the account that owns the schedule (loan, card, property). */
  sourceAccountId?: string;
  principal?: number;
  interest?: number;
}

const isTax = (o: Occurrence) => !!o.bill?.id?.startsWith('warrant-tax-');

const SOURCE_LABEL: Record<Occurrence['source'], string> = {
  recurring: 'Recurring series',
  bill: 'One-time bill',
  loan: 'Loan schedule',
  card: 'Card statement',
  property: 'Property cost',
};

const REOPENING_REASON: Record<NonNullable<BillPayment['reopeningReason']>, string> = {
  deleted: 'A linked payment was deleted.',
  reversed: 'A linked payment was reversed.',
  'coverage-reduced': 'The linked ledger payments now cover less of this bill.',
};

export const invoiceSourceHref = (event: { invoiceId?: string }): string | undefined =>
  event.invoiceId ? `/invoices?invoice=${encodeURIComponent(event.invoiceId)}` : undefined;

export const goalSourceHref = (goalId?: string): string | undefined =>
  goalId ? `/goals?goal=${encodeURIComponent(goalId)}` : undefined;

export const tripSourceHref = (tripId?: string): string | undefined =>
  tripId ? `/trips?trip=${encodeURIComponent(tripId)}` : undefined;

export const describeOccurrence = (o: Occurrence, transactionDate?: (id: string) => string | undefined): EventDetail => {
  const dates = occurrenceDates(o, transactionDate);
  const ov = o.override;
  const reopeningReason = o.reopeningReason ?? o.bill?.reopeningReason;
  const income = scheduledIncomeDetails(o);
  const isAllowance = isSpendingAllowance(o.series);
  const status: EventDetail['status'] =
    o.status === 'skipped' ? (o.suppressed ? 'left out' : 'skipped')
      : o.allowanceState?.closedPeriod ? 'closed period'
        : o.manualResolution ? 'resolved without transaction'
          : o.status === 'paid' ? 'paid'
            : dates.partial ? 'part paid'
              : o.status === 'overdue' ? 'overdue'
                : 'open';
  return {
    sourceLabel: o.invoiceId ? 'Issued invoice' : o.bill?.tripId ? 'Trip payment' : isTax(o) ? 'Tax payment term' : isAllowance ? 'Spending allowance' : SOURCE_LABEL[o.source],
    incomeKind: income?.kind,
    certainty: income?.conditional ? 'conditional' : isAllowance ? 'estimated' : isTax(o) || o.invoiceId || o.source === 'loan' || o.source === 'card' || o.source === 'property' ? 'contractual' : 'scheduled',
    status,
    allowance: o.allowanceState,
    dates,
    sourceAmount: o.sourceValues?.amount ?? o.originalAmount ?? o.amount,
    expectedAmount: o.amount,
    paidAmount: o.allocatedAmount ?? 0,
    missingPaymentCount: o.bill && transactionDate ? billLinkIds(o.bill).filter(id => !transactionDate(id)).length : 0,
    reopeningReason: reopeningReason === 'coverage-reduced' && o.source === 'recurring'
      ? 'A linked ledger payment was reduced.'
      : reopeningReason ? REOPENING_REASON[reopeningReason] : undefined,
    changed: [
      ...(ov?.amount !== undefined ? ['amount' as const] : []),
      ...(ov?.date ? ['date' as const] : []),
      ...(ov?.accountId ? ['account' as const] : []),
    ],
    changedAt: ov?.updatedAt,
    reason: ov?.reason || undefined,
    conflicts: o.conflicts ?? [],
    sourceAccountId: o.series ? owningAccountId(o.series) : undefined,
    principal: o.principalAmount,
    interest: o.interestAmount,
  };
};

/** Pick the first forecast occurrence of each recurring expense charged to this card. */
export const nextCardRecurringEvents = <T extends { occurrence?: Occurrence }>(events: T[], accountId: string): Map<string, T> => {
  const next = new Map<string, T>();
  for (const event of events) {
    const o = event.occurrence;
    if (o?.source !== 'recurring' || o.type !== 'expense' || o.accountId !== accountId || next.has(o.sourceId)) continue;
    next.set(o.sourceId, event);
  }
  return next;
};

/** Use forecast legs as displayed in the current account scope. */
export const describeGoalEvent = (event: ForecastEvent) => ({
  date: event.date,
  native: event.native,
  effect: event.amount,
  legs: event.legs,
  internalTransfer: event.legs.length > 1 && event.legs.every(leg => !!leg.accountId) && Math.abs(event.amount) < 0.005,
});
