import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type {
  Account,
  BillPayment,
  Category,
  Invoice,
  LoanPaymentOverrides,
  RecurringTransaction,
  RecurringTransactionOverride,
  Transaction,
} from '../types';
import { useLocalDate } from '../hooks/useLocalDay';
import { parseLocalDate } from '../utils';
import { applyOccurrenceAction } from '../utils/occurrenceOverrides';
import { addDays, buildOccurrences, cadenceLabel, iso, type Occurrence } from '../utils/scheduleModel';
import { pauseService, resumeService } from '../utils/subscriptionsModel';
import { allowanceMonthlyTotals, isSpendingAllowance } from '../utils/spendingAllowances';
import EventDetailSheet from './EventDetailSheet';
import RecurringOverrideModal from './RecurringOverrideModal';
import SpendingAllowanceModal, { type SpendingAllowanceModalProps } from './SpendingAllowanceModal';
import { Button } from './ui/Actions';
import { Badge } from './ui/Display';
import { Menu } from './ui/Menu';
import { Amount } from './ui/Money';
import { ConfirmDialog } from './ui/Overlays';
import { EmptyState } from './ui/States';

export interface SpendingAllowancePanelProps {
  accounts: Account[];
  transactions: Transaction[];
  expenseCategories: Category[];
  recurringTransactions: RecurringTransaction[];
  recurringTransactionOverrides: RecurringTransactionOverride[];
  billsAndPayments: BillPayment[];
  invoices?: Invoice[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  onSaveSeries: (series: Omit<RecurringTransaction, 'id'> & { id?: string }) => void;
  onDeleteSeries: (id: string) => void;
  onSaveOverride: (override: RecurringTransactionOverride) => void;
  onDeleteOverride: (recurringTransactionId: string, originalDate: string) => void;
  externalPrefill?: SpendingAllowanceModalProps['prefill'] | null;
  onClearExternalPrefill?: () => void;
}

const shortDay = (date: string) =>
  parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const SpendingAllowancePanel: React.FC<SpendingAllowancePanelProps> = ({
  accounts,
  transactions,
  expenseCategories,
  recurringTransactions,
  recurringTransactionOverrides,
  billsAndPayments,
  invoices,
  loanPaymentOverrides,
  onSaveSeries,
  onDeleteSeries,
  onSaveOverride,
  onDeleteOverride,
  externalPrefill,
  onClearExternalPrefill,
}) => {
  const today = useLocalDate();
  const todayStr = iso(today);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringTransaction | null>(null);
  const [copying, setCopying] = useState<RecurringTransaction | null>(null);
  const [detailOccKey, setDetailOccKey] = useState<string | null>(null);
  const [adjustingOcc, setAdjustingOcc] = useState<Occurrence | null>(null);
  const [deleting, setDeleting] = useState<RecurringTransaction | null>(null);

  const allowances = useMemo(
    () => recurringTransactions.filter(isSpendingAllowance),
    [recurringTransactions],
  );

  const occurrences = useMemo(() => {
    if (!allowances.length) return [];
    return buildOccurrences({
      recurring: recurringTransactions,
      overrides: recurringTransactionOverrides,
      bills: billsAndPayments,
      invoices,
      categories: expenseCategories,
      accounts,
      transactions,
      loanPaymentOverrides,
      from: addDays(today, -31),
      to: addDays(today, 90),
      today,
      overdueDays: 31,
      includeSynthetic: false,
    });
  }, [
    allowances.length,
    recurringTransactions,
    recurringTransactionOverrides,
    billsAndPayments,
    invoices,
    expenseCategories,
    accounts,
    transactions,
    loanPaymentOverrides,
    today,
  ]);

  const occurrencesBySeries = useMemo(() => {
    const map = new Map<string, Occurrence[]>();
    for (const o of occurrences) {
      if (o.source !== 'recurring' || !isSpendingAllowance(o.series)) continue;
      const list = map.get(o.sourceId) ?? [];
      list.push(o);
      map.set(o.sourceId, list);
    }
    return map;
  }, [occurrences]);

  const accountName = (id?: string) => accounts.find(a => a.id === id)?.name;
  const transactionDates = useMemo(() => new Map(transactions.map(t => [t.id, t.date])), [transactions]);
  const detailOcc = useMemo(
    () => (detailOccKey ? occurrences.find(o => o.key === detailOccKey) ?? null : null),
    [detailOccKey, occurrences],
  );

  const toggleExclusion = (series: RecurringTransaction, txId: string) => {
    const current = series.spendingAllowance?.excludedTransactionIds ?? [];
    const exists = current.includes(txId);
    const nextIds = exists ? current.filter(id => id !== txId) : [...current, txId];
    onSaveSeries({
      ...series,
      spendingAllowance: {
        ...(series.spendingAllowance ?? { kind: 'allowance', mode: 'manual' }),
        excludedTransactionIds: nextIds.length ? nextIds : undefined,
      },
    });
    toast.success(exists ? 'Transaction included in allowance' : 'Transaction excluded from allowance');
  };

  const applyQuickAction = (occ: Occurrence, action: { type: 'skip' | 'close'; reason?: string }) => {
    const existing = recurringTransactionOverrides.find(
      o => o.recurringTransactionId === occ.sourceId && o.originalDate === occ.originalDate,
    );
    const source = occ.sourceValues ?? { amount: occ.originalAmount ?? occ.amount, date: occ.date, accountId: occ.accountId };
    const result = applyOccurrenceAction(existing, { sourceId: occ.sourceId, originalDate: occ.originalDate, source }, action, new Date(), existing?.revision ?? 0);
    if (result.ok === false) {
      toast.error(result.conflict);
      return;
    }
    if (result.override) onSaveOverride(result.override);
    else onDeleteOverride(occ.sourceId, occ.originalDate);
    toast.success(action.type === 'close' ? 'Allowance period closed' : 'Allowance occurrence skipped');
  };

  const handleBatchReconcile = (occ: Occurrence, nextAmount: number, reason: string) => {
    const existing = recurringTransactionOverrides.find(
      o => o.recurringTransactionId === occ.sourceId && o.originalDate === occ.originalDate,
    );
    const source = occ.sourceValues ?? { amount: occ.originalAmount ?? occ.amount, date: occ.date, accountId: occ.accountId };
    const result = applyOccurrenceAction(
      existing,
      { sourceId: occ.sourceId, originalDate: occ.originalDate, source },
      { type: 'edit', amount: nextAmount, reason },
      new Date(),
      existing?.revision ?? 0,
    );
    if (result.ok === false) {
      toast.error(result.conflict);
      return;
    }
    if (result.override) onSaveOverride(result.override);
    else onDeleteOverride(occ.sourceId, occ.originalDate);
    toast.success('Manual batch reconciliation saved');
  };

  const upcomingTimeline = useMemo(
    () =>
      occurrences
        .filter(
          o =>
            o.allowanceState &&
            !o.allowanceState.closedPeriod &&
            o.status !== 'skipped' &&
            !o.suppressed &&
            o.allowanceState.periodEndExclusive > todayStr,
        )
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 6),
    [occurrences, todayStr],
  );

  const modalVisible = isModalOpen || !!externalPrefill;

  return (
    <section aria-label="Explicit spending allowances" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="type-card-title text-ink">Explicit spending allowances</h2>
          <p className="type-caption text-muted">
            Weekly or periodic estimates you confirm for everyday spending. Legacy recurring estimates stay unchanged until you opt in.
          </p>
        </div>
        <Button
          icon="add-01"
          onPress={() => {
            setEditing(null);
            setCopying(null);
            setIsModalOpen(true);
          }}
        >
          New allowance
        </Button>
      </div>

      {allowances.length === 0 ? (
        <EmptyState
          icon="wallet-02"
          title="No spending allowances yet"
          description="Create an explicit weekly estimate for groceries or discretionary spending, or confirm one from your spending suggestions. Existing recurring payments continue to work as before."
          actionLabel="Create spending allowance"
          onAction={() => {
            setEditing(null);
            setCopying(null);
            setIsModalOpen(true);
          }}
        />
      ) : (
        <ul className="divide-y divide-line">
          {allowances.map(series => {
            const cfg = series.spendingAllowance!;
            const isPaused = !!series.pausedAt;
            const list = occurrencesBySeries.get(series.id) ?? [];
            const activeOcc =
              list.find(o => o.allowanceState && o.allowanceState.periodStart <= todayStr && todayStr < o.allowanceState.periodEndExclusive)
              ?? list.find(o => !o.allowanceState?.closedPeriod && o.date >= todayStr)
              ?? list[0];
            const state = activeOcc?.allowanceState;
            const monthly = allowanceMonthlyTotals(series, recurringTransactionOverrides, today.getFullYear(), today.getMonth());
            const splitAllocs = cfg.accountAllocations;
            const fundingLabel = splitAllocs && splitAllocs.length > 1
              ? splitAllocs.map(a => `${accountName(a.accountId) ?? a.accountId} (${a.amount})`).join(' + ')
              : accountName(series.accountId) ?? 'Unassigned';

            return (
              <li key={series.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="type-body-strong text-ink">{series.description}</span>
                      <Badge tone={isPaused ? 'neutral' : cfg.mode === 'auto' ? 'positive' : 'neutral'}>
                        {isPaused ? 'Paused' : cfg.mode === 'auto' ? 'Auto-reconcile' : 'Manual'}
                      </Badge>
                      {series.category && <Badge tone="neutral">{series.category}</Badge>}
                      {(state?.overrun ?? 0) > 0 && (
                        <Badge tone="negative">Over by <Amount value={state!.overrun} currency={series.currency} /></Badge>
                      )}
                      {state?.overlapWarning && <Badge tone="attention">Overlap warning</Badge>}
                      {state?.lockConflict && <Badge tone="attention">Lock conflict</Badge>}
                      {(state?.collisionAllowanceIds.length ?? 0) > 0 && <Badge tone="attention">Shared category</Badge>}
                      {state?.cardFundedWarning && <Badge tone="attention">Card spend separate</Badge>}
                      {state && state.currencyMismatchCount > 0 && (
                        <Badge tone="attention">{state.currencyMismatchCount} other-currency ignored</Badge>
                      )}
                    </div>
                    <p className="type-caption text-muted">
                      <Amount value={series.amount} currency={series.currency} /> · {cadenceLabel(series)} · {fundingLabel}
                    </p>
                    <p className="type-caption text-muted">
                      This month ({monthly.occurrenceCount}×): <Amount value={monthly.exactTotal} currency={series.currency} /> · Average:{' '}
                      <Amount value={monthly.monthlyAverage} currency={series.currency} />/mo
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeOcc && (
                      <Button size="sm" variant="secondary" onPress={() => setDetailOccKey(activeOcc.key)}>
                        Inspect
                      </Button>
                    )}
                    <Menu
                      title={`Actions for ${series.description}`}
                      trigger={<Button size="sm" variant="ghost">Manage</Button>}
                      items={[
                        {
                          id: 'edit',
                          label: 'Edit allowance',
                          onAction: () => {
                            setCopying(null);
                            setEditing(series);
                            setIsModalOpen(true);
                          },
                        },
                        {
                          id: 'copy',
                          label: 'Copy allowance',
                          onAction: () => {
                            setEditing(null);
                            setCopying(series);
                            setIsModalOpen(true);
                          },
                        },
                        ...(activeOcc ? [
                          {
                            id: 'adjust',
                            label: 'Adjust current period',
                            onAction: () => setAdjustingOcc(activeOcc),
                          },
                          {
                            id: 'skip',
                            label: 'Skip current period',
                            onAction: () => applyQuickAction(activeOcc, { type: 'skip' }),
                          },
                          {
                            id: 'close',
                            label: 'Close period (no carry)',
                            onAction: () => applyQuickAction(activeOcc, { type: 'close' }),
                          },
                        ] : []),
                        {
                          id: 'pause',
                          label: isPaused ? 'Resume allowance' : 'Pause allowance',
                          onAction: () => {
                            onSaveSeries(isPaused ? resumeService(series, today) : pauseService(series, today));
                            toast.success(isPaused ? 'Allowance resumed' : 'Allowance paused');
                          },
                        },
                        {
                          id: 'delete',
                          label: 'Delete allowance',
                          isDestructive: true,
                          startsGroup: true,
                          onAction: () => setDeleting(series),
                        },
                      ]}
                    />
                  </div>
                </div>

                {state && !isPaused && (
                  <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-md)] bg-inset/60 px-3 py-2 sm:grid-cols-4">
                    <div>
                      <span className="type-caption block text-muted">Period ({shortDay(state.periodStart)}–{shortDay(state.periodEnd)})</span>
                      <span className="type-figure-row text-ink">
                        <Amount value={state.sourceAmount} currency={series.currency} />
                        {(state.carriedIn ?? 0) > 0 && (
                          <span className="type-caption ml-1 text-money-in">+<Amount value={state.carriedIn!} currency={series.currency} /> carry</span>
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="type-caption block text-muted">Eligible booked</span>
                      <span className="type-figure-row text-ink"><Amount value={state.actualSpent} currency={series.currency} /></span>
                    </div>
                    <div>
                      <span className="type-caption block text-muted">Remaining forecast</span>
                      <span className="type-figure-row text-ink"><Amount value={state.remainingEstimate} currency={series.currency} /></span>
                    </div>
                    <div>
                      <span className="type-caption block text-muted">Pending evidence</span>
                      <span className="type-figure-row text-muted"><Amount value={state.pendingAmount} currency={series.currency} /></span>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {upcomingTimeline.length > 0 && (
        <div className="border-t border-line pt-4" aria-label="Upcoming allowance timeline">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="type-body-strong text-ink">Upcoming period timeline</h3>
            <span className="type-caption text-muted">Select any period to inspect evidence or batch reconcile</span>
          </div>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {upcomingTimeline.map(occ => {
              const st = occ.allowanceState!;
              const pool = st.sourceAmount + (st.carriedIn ?? 0);
              const pct = pool > 0 ? Math.min(100, Math.round((st.actualSpent / pool) * 100)) : 0;
              return (
                <button
                  key={occ.key}
                  type="button"
                  onClick={() => setDetailOccKey(occ.key)}
                  className="cursor-pointer rounded-[var(--radius-md)] border border-line bg-inset/50 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-inset"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="type-caption font-medium text-ink truncate">{occ.description}</span>
                    <span className="type-caption shrink-0 text-muted">
                      {st.periodStart <= todayStr && todayStr < st.periodEndExclusive ? 'Current' : shortDay(occ.date)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="type-figure-row text-ink"><Amount value={st.remainingEstimate} currency={occ.currency} /></span>
                    <span className="type-caption text-muted">{pct}% used</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-solid">
                    <div
                      className={`h-full rounded-full ${st.overrun > 0 ? 'bg-amber' : 'bg-primary'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {modalVisible && (
        <SpendingAllowanceModal
          onClose={() => {
            setIsModalOpen(false);
            setEditing(null);
            setCopying(null);
            onClearExternalPrefill?.();
          }}
          onSave={series => {
            onSaveSeries(series);
            toast.success(series.id ? 'Spending allowance updated' : 'Spending allowance added to forecast');
          }}
          accounts={accounts}
          expenseCategories={expenseCategories}
          overrides={recurringTransactionOverrides}
          allowanceToEdit={editing}
          allowanceToCopy={copying}
          prefill={externalPrefill ?? undefined}
        />
      )}

      {detailOcc && (
        <EventDetailSheet
          occurrence={detailOcc}
          accountName={accountName}
          transactionDate={id => transactionDates.get(id)}
          transactions={transactions}
          onClose={() => setDetailOccKey(null)}
          onAdjust={occ => {
            setDetailOccKey(null);
            setAdjustingOcc(occ);
          }}
          onEditSource={occ => {
            setDetailOccKey(null);
            if (occ.series) {
              setCopying(null);
              setEditing(occ.series);
              setIsModalOpen(true);
            }
          }}
          onToggleAllowanceExclusion={toggleExclusion}
          onCloseAllowancePeriod={occ => {
            setDetailOccKey(null);
            applyQuickAction(occ, { type: 'close' });
          }}
          onBatchReconcileAllowance={(occ, nextAmount, reason) => {
            setDetailOccKey(null);
            handleBatchReconcile(occ, nextAmount, reason);
          }}
        />
      )}

      {adjustingOcc && (
        <RecurringOverrideModal
          occurrence={adjustingOcc}
          accounts={accounts}
          recurringTransactionOverrides={recurringTransactionOverrides}
          onClose={() => setAdjustingOcc(null)}
          onSave={onSaveOverride}
          onDelete={onDeleteOverride}
        />
      )}

      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) {
            onDeleteSeries(deleting.id);
            toast.success(`Deleted "${deleting.description}"`);
          }
          setDeleting(null);
        }}
        title={`Delete ${deleting?.description ?? 'spending allowance'}?`}
        message="This removes the spending allowance from your forecast. Your transactions and budgets stay as they are."
        confirmLabel="Delete allowance"
        isDestructive
      />
    </section>
  );
};

export default SpendingAllowancePanel;
