import React, { useMemo, useState } from 'react';
import type { Account, Category, Currency, RecurringTransaction, Transaction } from '../types';
import { getMainCurrency } from '../utils';
import { makeConverter } from '../utils/scheduleModel';
import {
  buildSpendingCoveragePreview,
  detectAllowanceCollisions,
  type AllowanceOccurrenceTarget,
} from '../utils/spendingAllowances';
import { Badge } from './ui/Display';
import Icon from './ui/Icon';
import { Amount } from './ui/Money';
import SegmentedControl from './ui/SegmentedControl';

export interface AllowanceReconciliationPreviewProps {
  today: Date;
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  recurringTransactions: RecurringTransaction[];
  occurrences: readonly AllowanceOccurrenceTarget[];
  displayCurrency?: Currency;
}

const PERIOD_ITEMS = [
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
];

const GROUP_ITEMS = [
  { id: 'account', label: 'By account' },
  { id: 'category', label: 'By category' },
];

const AllowanceReconciliationPreview: React.FC<AllowanceReconciliationPreviewProps> = ({
  today,
  accounts,
  transactions,
  categories,
  recurringTransactions,
  occurrences,
  displayCurrency = getMainCurrency(),
}) => {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [groupBy, setGroupBy] = useState<'account' | 'category'>('account');
  const convert = useMemo(() => makeConverter(displayCurrency), [displayCurrency]);

  const preview = useMemo(
    () =>
      buildSpendingCoveragePreview({
        period,
        today,
        accounts,
        transactions,
        categories,
        occurrences,
        convert,
      }),
    [period, today, accounts, transactions, categories, occurrences, convert],
  );

  const collisions = useMemo(
    () =>
      detectAllowanceCollisions({
        recurringTransactions,
        occurrences,
        accounts,
      }),
    [recurringTransactions, occurrences, accounts],
  );

  return (
    <section aria-label="Spending coverage preview" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="type-card-title text-ink">Spending coverage preview</h2>
          <p className="type-caption text-muted">
            Actual booked spend vs remaining allowance estimates, fixed scheduled obligations, and pending authorizations ({preview.periodStart} – {preview.periodEnd}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SegmentedControl items={PERIOD_ITEMS} activeId={period} onChange={id => setPeriod(id as 'week' | 'month')} />
          <SegmentedControl items={GROUP_ITEMS} activeId={groupBy} onChange={id => setGroupBy(id as 'account' | 'category')} />
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
          <span className="type-caption block text-muted">Actual booked</span>
          <span className="type-figure-md text-ink"><Amount value={preview.totals.actualBooked} currency={displayCurrency} /></span>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
          <span className="type-caption block text-muted">Remaining estimates</span>
          <span className="type-figure-md text-ink"><Amount value={preview.totals.remainingEstimate} currency={displayCurrency} /></span>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
          <span className="type-caption block text-muted">Known scheduled</span>
          <span className="type-figure-md text-ink"><Amount value={preview.totals.knownScheduled} currency={displayCurrency} /></span>
        </div>
        <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
          <span className="type-caption block text-muted">Pending auths</span>
          <span className="type-figure-md text-muted"><Amount value={preview.totals.pendingAuthorizations} currency={displayCurrency} /></span>
        </div>
      </div>

      {collisions.length > 0 && (
        <ul aria-label="Coverage collision checks" className="mt-4 space-y-2">
          {collisions.map(item => (
            <li
              key={item.id}
              className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3 py-2.5 ${
                item.severity === 'warning'
                  ? 'border-line bg-amber-soft/40 text-attention-text'
                  : 'border-line bg-inset text-muted'
              }`}
            >
              <Icon name={item.severity === 'warning' ? 'alert-02' : 'info'} size={16} className="mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="type-caption font-medium text-ink">{item.title}</p>
                <p className="type-caption text-muted">{item.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4">
        {groupBy === 'account' ? (
          preview.byAccount.length === 0 ? (
            <p className="type-body text-muted">No spending or scheduled outflows in this {period}.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line type-caption text-muted">
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 px-3 text-right font-medium">Booked</th>
                    <th className="py-2 px-3 text-right font-medium">Remaining est.</th>
                    <th className="py-2 px-3 text-right font-medium">Scheduled</th>
                    <th className="py-2 pl-3 text-right font-medium">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {preview.byAccount.map(row => (
                    <tr key={row.accountId}>
                      <td className="py-2.5 pr-3">
                        <span className="type-body-strong text-ink">{row.accountName}</span>
                        <span className="ml-2 inline-flex items-center gap-1">
                          <Badge tone="neutral">{row.currency}</Badge>
                          {row.accountType === 'Credit Card' && <Badge tone="neutral">Card</Badge>}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.actualBooked} currency={row.currency} /></td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.remainingEstimate} currency={row.currency} /></td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.knownScheduled} currency={row.currency} /></td>
                      <td className="py-2.5 pl-3 text-right type-figure-row text-muted"><Amount value={row.pendingAuthorizations} currency={row.currency} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : preview.byCategory.length === 0 ? (
          <p className="type-body text-muted">No category activity in this {period}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line type-caption text-muted">
                  <th className="py-2 pr-3 font-medium">Category</th>
                  <th className="py-2 px-3 text-right font-medium">Booked</th>
                  <th className="py-2 px-3 text-right font-medium">Remaining est.</th>
                  <th className="py-2 px-3 text-right font-medium">Scheduled</th>
                  <th className="py-2 pl-3 text-right font-medium">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {preview.byCategory.map(row => (
                  <tr key={row.categoryName}>
                    <td className="py-2.5 pr-3 type-body-strong text-ink">{row.categoryName}</td>
                    <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.actualBooked} currency={displayCurrency} /></td>
                    <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.remainingEstimate} currency={displayCurrency} /></td>
                    <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.knownScheduled} currency={displayCurrency} /></td>
                    <td className="py-2.5 pl-3 text-right type-figure-row text-muted"><Amount value={row.pendingAuthorizations} currency={displayCurrency} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

export default AllowanceReconciliationPreview;
