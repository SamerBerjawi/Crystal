import React from 'react';
import { parseLocalDate } from '../utils';
import { occurrenceDates, type Occurrence } from '../utils/scheduleModel';
import { cn } from '../lib/utils';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { Menu, type MenuAction } from './ui/Menu';
import { Amount } from './ui/Money';
import { MerchantLogo } from './EntityIcon';
import SwipeableRow from './SwipeableRow';
import { useIsMobile } from '../hooks/useIsMobile';

export const SOURCE_LABEL = { recurring: 'Recurring', bill: 'One-time', loan: 'Loan', card: 'Card', property: 'Property' };

const shortDay = (date: string) => {
  const day = parseLocalDate(date);
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};

export interface OccurrenceActions {
  onPost: (o: Occurrence) => void;
  onEdit: (o: Occurrence) => void;
  onSkip: (o: Occurrence, skip: boolean) => void;
  onEndSeries: (o: Occurrence) => void;
  onExpire: (o: Occurrence) => void;
  onWithhold?: (o: Occurrence) => void;
  onDelete: (o: Occurrence) => void;
  /** Forecast-only change of one occurrence (amount, date, account, leave out, resolve). Works for derived items too. */
  onAdjust?: (o: Occurrence) => void;
  /** Open the shared event sheet (P2-02). */
  onOpen?: (o: Occurrence) => void;
}

interface OccurrenceRowProps extends OccurrenceActions {
  occurrence: Occurrence;
  accountName: (id?: string) => string | undefined;
  showDate?: boolean;
  /** Two lines, for the narrow day panel. */
  isCompact?: boolean;
  /** Looks up a linked Ledger row's date, to show when it was paid. */
  transactionDate?: (id: string) => string | undefined;
}

/** One payment or deposit: Post it, or open the menu for the rest (SCH-05, SCH-10 to SCH-13). */
const OccurrenceRow: React.FC<OccurrenceRowProps> = ({ occurrence: o, accountName, showDate, isCompact, transactionDate, onPost, onEdit, onSkip, onEndSeries, onExpire, onWithhold, onDelete, onAdjust, onOpen }) => {
  const isMobile = useIsMobile();
  const isSkipped = o.status === 'skipped';
  const isOverdue = o.status === 'overdue';
  const isWarrantTax = !!o.bill?.id?.startsWith('warrant-tax-');
  const signed = o.flow === 'in' ? o.amount : o.flow === 'out' ? -o.amount : o.amount;
  const account = o.flow === 'move' ? `${accountName(o.accountId) ?? 'External'} to ${accountName(o.toAccountId) ?? 'External'}` : accountName(o.accountId);
  const name = o.merchant || o.description;
  const title = onOpen
    ? <button type="button" onClick={() => onOpen(o)} className="cursor-pointer truncate text-left underline-offset-2 hover:underline" aria-label={`Details for ${name}`}>{name}</button>
    : name;
  // Due, expected and paid dates stay separate: a moved payment keeps its due date (P2-01).
  const dates = occurrenceDates(o, transactionDate);
  const dateNote = [
    dates.expected !== dates.due ? `due ${shortDay(dates.due)}, expected ${shortDay(dates.expected)}` : '',
    dates.paid ? `paid ${shortDay(dates.paid)}` : '',
    dates.partial ? 'part paid' : '',
  ].filter(Boolean).join(', ');

  const adjust: MenuAction[] = onAdjust && o.source !== 'recurring'
    ? [{ id: 'adjust', label: o.isReadOnly ? 'Adjust in forecast' : 'Adjust in forecast only', icon: 'chart-evaluation', onAction: () => onAdjust(o) }]
    : [];
  // Derived loan, card and property payments keep their source on the account; the forecast copy stays adjustable.
  const actions: MenuAction[] = o.isReadOnly ? adjust : [
    { id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onAction: () => onEdit(o) },
    ...adjust,
    ...(isWarrantTax && onWithhold ? [
      { id: 'withhold', label: 'Withheld from income', icon: 'checkmark-circle-02', onAction: () => onWithhold(o) },
    ] : []),
    ...(isOverdue ? [
      { id: 'expire', label: 'Mark as expired', icon: 'calendar-03', onAction: () => onExpire(o) },
      ...(o.source === 'recurring' ? [
        { id: 'end', label: 'End the series here', icon: 'cancel-circle', onAction: () => onEndSeries(o) },
      ] : []),
    ] : o.source === 'recurring' ? [
      { id: 'skip', label: isSkipped ? 'Include this one' : 'Skip this one', icon: 'refresh', onAction: () => onSkip(o, !isSkipped) },
      { id: 'end', label: 'End the series here', icon: 'cancel-circle', onAction: () => onEndSeries(o) },
    ] : [
      { id: 'expire', label: 'Mark as expired', icon: 'calendar-03', onAction: () => onExpire(o) },
    ]),
    { id: 'delete', label: o.source === 'recurring' ? 'Delete the series' : 'Delete', icon: 'delete-02', isDestructive: true, startsGroup: true, onAction: () => onDelete(o) },
  ];

  const figure = <span className="type-figure-row shrink-0 text-ink"><Amount value={signed} currency={o.currency} tone={o.flow === 'in' ? 'flow' : 'plain'} /></span>;
  const post = !isSkipped && !o.isReadOnly && <Button variant="secondary" size="sm" className="shrink-0" onPress={() => onPost(o)}>Post</Button>;
  const more = actions.length > 0 && <Menu title={o.description} trigger={<IconButton icon="more-horizontal" label={`Actions for ${o.description}`} tooltipPlacement="left" />} items={actions} />;

  const leftActions = !isSkipped && !o.isReadOnly
    ? [{ icon: 'checkmark-circle-02', label: 'Post', bgClass: 'bg-primary', colorClass: 'text-on-primary', onAction: () => onPost(o) }]
    : [];
  const rightActions = !o.isReadOnly
    ? [
        { icon: 'pencil-edit-02', label: 'Edit', bgClass: 'bg-inset', colorClass: 'text-ink', onAction: () => onEdit(o) },
        ...(o.source === 'recurring' && !isOverdue
          ? [{ icon: 'refresh', label: isSkipped ? 'Include' : 'Skip', bgClass: 'bg-amber', colorClass: 'text-ink', onAction: () => onSkip(o, !isSkipped) }]
          : []),
      ]
    : onAdjust
      ? [{ icon: 'chart-evaluation', label: 'Adjust', bgClass: 'bg-inset', colorClass: 'text-ink', onAction: () => onAdjust(o) }]
      : [];
  const canSwipe = isMobile && (leftActions.length > 0 || rightActions.length > 0);

  if (isCompact) {
    const inner = (
      <div className="flex items-center gap-2.5 py-2.5">
        <MerchantLogo name={name} size={28} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className={cn('flex items-baseline justify-between gap-2', isSkipped && 'opacity-60')}>
            <span className={cn('type-body-strong truncate text-ink flex items-center gap-1.5', isSkipped && 'line-through')}>
              {title}
              {isOverdue && <Badge tone="attention" icon="alert-02" className="h-5 px-1.5 text-[11px] font-bold bg-amber/25 text-attention-text border border-amber/40">Overdue</Badge>}
            </span>
            {figure}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className="type-caption truncate text-muted">{[showDate ? shortDay(o.date) : '', SOURCE_LABEL[o.source], account, dateNote].filter(Boolean).join(', ')}</span>
            <span className="flex shrink-0 items-center gap-1">{post}{more}</span>
          </div>
        </div>
      </div>
    );
    return (
      <li>
        {canSwipe ? (
          <SwipeableRow allowFullSwipe={false} leftActions={leftActions} rightActions={rightActions}>
            {inner}
          </SwipeableRow>
        ) : inner}
      </li>
    );
  }

  const inner = (
    <div className="flex min-h-14 items-center gap-3 py-2 transition-colors hover:bg-inset/30 -mx-2 px-2 rounded-[var(--radius-md)]">
      <MerchantLogo name={name} size={36} className="shrink-0" />
      <div className={cn('min-w-0 flex-1', isSkipped && 'opacity-60')}>
        <p className="flex flex-wrap items-center gap-2">
          <span className={cn('type-body-strong truncate text-ink', isSkipped && 'line-through')}>{title}</span>
          {isOverdue && <Badge tone="attention" icon="alert-02" className="bg-amber/25 text-attention-text border border-amber/40 font-bold">Overdue</Badge>}
          {isSkipped && <Badge tone="neutral">{o.suppressed ? 'Left out' : 'Skipped'}</Badge>}
          {o.manualResolution && <Badge tone="neutral">Resolved, no transaction</Badge>}
          {!!o.conflicts?.length && <Badge tone="attention">Source changed</Badge>}
          {o.isOverride && !isSkipped && <Badge tone="neutral">Changed</Badge>}
          {o.flow === 'in' && <Badge tone="positive">Income</Badge>}
        </p>
        <p className="type-caption mt-0.5 flex flex-wrap items-center gap-1.5 text-muted">
          {showDate && <span className="font-medium text-ink">{shortDay(o.date)}</span>}
          {showDate && <span>·</span>}
          <span>{SOURCE_LABEL[o.source]}</span>
          {account && (
            <>
              <span>·</span>
              <span className="truncate">{account}</span>
            </>
          )}
          {dateNote && (
            <>
              <span>·</span>
              <span>{dateNote}</span>
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {figure}
        {post}
        {more}
      </div>
    </div>
  );

  return (
    <li>
      {canSwipe ? (
        <SwipeableRow allowFullSwipe={false} leftActions={leftActions} rightActions={rightActions}>
          {inner}
        </SwipeableRow>
      ) : inner}
    </li>
  );
};

export default OccurrenceRow;
