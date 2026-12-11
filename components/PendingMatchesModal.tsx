import { useInvoicesContext } from '../contexts/DomainProviders';
import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Suggestion } from '../hooks/useTransactionMatcher';
import { previewBillMatch, type SyncedBillMatchSuggestion } from '../hooks/useSyncedBillMatcher';
import type { Account, Transaction } from '../types';
import { convertToMain, getMainCurrency, parseLocalDate } from '../utils';
import { useAccountsContext, useTransactionsContext, useWarrantsContext } from '../contexts/DomainProviders';
import { useGoalsContext, useScheduleContext } from '../contexts/FinancialDataContext';
import { useInsightsView } from '../contexts/InsightsViewContext';
import { useLocalDate } from '../hooks/useLocalDay';
import { defaultForecastAccounts, forecastFromData, horizonEnd, mergeWarrantTaxBills, type ForecastData, type ProjectionImpact } from '../utils/forecastModel';
import { useReview } from '../contexts/ReviewContext';
import MatcherConfigPanel from './MatcherConfigPanel';
import { Button, IconButton, SelectionBar } from './ui/Actions';
import { Badge } from './ui/Display';
import { Checkbox, controlStyles } from './ui/Fields';
import Icon from './ui/Icon';
import { Amount } from './ui/Money';
import { ConfirmDialog, Dialog } from './ui/Overlays';
import SegmentedControl from './ui/SegmentedControl';
import { EmptyState } from './ui/States';
import { currentApprovalItems } from '../utils/reviewApproval';
import { cn } from '../lib/utils';

export interface PendingMatchesModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFilter?: 'all' | 'transfer' | 'bill';
  onOpenFullQueue?: () => void;
  /** Open straight on the "Approve likely" preview (the Dashboard's quick approve goes through it too). */
  previewLikely?: boolean;
  approvalOnly?: { title: string; items: MatchItem[] };
  onApproved?: () => void;
}

export type MatchItem =
  | { kind: 'transfer'; id: string; score: number; match: Suggestion }
  | { kind: 'bill'; id: string; score: number; match: SyncedBillMatchSuggestion };

const day = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** What bulk "Approve likely" takes: likely, and never a payment that fits two planned items (P2-03). */
export const isBulkLikely = (item: MatchItem) => item.score >= 80 && !(item.kind === 'bill' && item.match.alternatives?.length);

const PREVIEW_ROWS = 8;

/** One line per match in the bulk preview: the payment and what it will be matched to. */
const previewLine = (item: MatchItem) => item.kind === 'transfer'
  ? { key: item.id, date: item.match.expenseTx.date, label: `${item.match.expenseTx.description} → transfer`, amount: item.match.expenseTx.amount, currency: item.match.expenseTx.currency, note: '' }
  : { key: item.id, date: item.match.transaction.date, label: `${item.match.transaction.merchant || item.match.transaction.description} → ${item.match.matchedName}`, amount: item.match.transaction.amount, currency: item.match.transaction.currency, note: item.match.alternatives?.length ? 'ambiguous' : '' };

const confidence = (score: number) => (
  score >= 80
    ? { word: 'Likely', tone: 'positive' as const }
    : score >= 60
    ? { word: 'Possible', tone: 'attention' as const }
    : { word: 'Unsure', tone: 'neutral' as const }
);

const TxCard: React.FC<{ tx: Transaction; account?: Account; label: string; tone?: 'flow' | 'plain' }> = ({ tx, account, label, tone }) => (
  <div className="flex-1 min-w-0 rounded-[var(--radius-lg)] bg-inset p-3">
    <div className="flex items-center justify-between gap-2">
      <span className="type-caption text-muted truncate">{label}</span>
      {account && <span className="type-caption text-muted truncate">{account.name}</span>}
    </div>
    <p className="type-body-strong truncate text-ink mt-0.5">{tx.merchant || tx.description}</p>
    <div className="flex items-center justify-between gap-2 mt-1">
      <span className="type-caption text-muted">{day(tx.date)}</span>
      <span className="type-figure-row shrink-0 text-ink">
        <Amount value={tx.amount} currency={tx.currency} tone={tone ?? 'flow'} />
      </span>
    </div>
  </div>
);

const BillMatchEvidence = ({ match, account, impact }: { match: SyncedBillMatchSuggestion; account?: Account; impact?: ProjectionImpact }) => {
  const tx = match.transaction;
  const currency = getMainCurrency();
  return (
    <div className="space-y-1 type-caption text-muted">
      <p className="break-words">
        {tx.isReversed ? 'Reversed ledger entry' : tx.isPending ? 'Pending ledger entry' : 'Ledger entry'} · {tx.description}
        {' · '}{account?.name ?? 'Unknown account'} · {day(tx.date)} · <Amount value={tx.amount} currency={tx.currency} />
      </p>
      {impact && (
        <div>
          <p>Forecast impact if matched individually · Default accounts · Next 12 months</p>
          {impact.lowestBefore && impact.lowestAfter && (
            <p>Lowest cash <Amount value={impact.lowestBefore.value} currency={currency} /> ({day(impact.lowestBefore.date)}) → <Amount value={impact.lowestAfter.value} currency={currency} /> ({day(impact.lowestAfter.date)})</p>
          )}
          <p>Closing cash <Amount value={impact.endBefore} currency={currency} /> → <Amount value={impact.endAfter} currency={currency} /></p>
        </div>
      )}
    </div>
  );
};

export const PendingMatchesModal: React.FC<PendingMatchesModalProps> = ({
  isOpen,
  onClose,
  initialFilter = 'all',
  onOpenFullQueue,
  previewLikely = false,
  approvalOnly,
  onApproved,
}) => {
  const review = useReview();
  const { accounts } = useAccountsContext();
  const { transactions } = useTransactionsContext();
  const { warrants } = useWarrantsContext();
  const { financialGoals } = useGoalsContext();
  const { activeGoalIds } = useInsightsView();
  const { recurringTransactions, recurringTransactionOverrides, billsAndPayments, loanPaymentOverrides } = useScheduleContext();
  const today = useLocalDate();
  const { invoices } = useInvoicesContext();
  const impacts = useMemo(() => {
    const results = new Map<string, ProjectionImpact>();
    if (!isOpen || !review.billMatches.length) return results;
    const selected = defaultForecastAccounts(accounts);
    if (!selected.length) return results;
    const data: ForecastData = {
      accounts, transactions, recurring: recurringTransactions, overrides: recurringTransactionOverrides,
      bills: billsAndPayments, invoices, loanPaymentOverrides,
    };
    const end = horizonEnd('1Y', today);
    const project = (input: ForecastData) => forecastFromData(
      { ...input, bills: mergeWarrantTaxBills(input.bills, warrants, selected, accounts) },
      selected, financialGoals, activeGoalIds, today, end, convertToMain,
    );
    const before = project(data);
    for (const match of review.billMatches) results.set(match.id, previewBillMatch(match, data, today, before, project));
    return results;
  }, [isOpen, review.billMatches, accounts, transactions, recurringTransactions, recurringTransactionOverrides,
    billsAndPayments, invoices, loanPaymentOverrides, warrants, financialGoals, activeGoalIds, today]);

  const accountMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);

  const [filter, setFilter] = useState<'all' | 'transfer' | 'bill'>(initialFilter);
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | 'likely' | 'possible'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isSettingsOpen, setSettingsOpen] = useState(false);

  // Sync the active filter whenever the modal opens so clicking "Bills to match" never leaves "Transfers" hidden later.
  useEffect(() => {
    if (isOpen) {
      setFilter(initialFilter);
      setSelected(new Set());
    }
  }, [isOpen, initialFilter]);

  const allItems = useMemo<MatchItem[]>(() => [
    ...review.transfers.map(match => ({ kind: 'transfer' as const, id: `transfer-${match.id}`, score: match.matchScore, match })),
    ...review.billMatches.map(match => ({ kind: 'bill' as const, id: `bill-${match.id}`, score: match.matchScore, match })),
  ].sort((a, b) => b.score - a.score), [review.transfers, review.billMatches]);

  const counts = {
    all: allItems.length,
    transfer: review.transfers.length,
    bill: review.billMatches.length,
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter(item => {
      if (filter !== 'all' && item.kind !== filter) return false;
      if (confidenceFilter === 'likely' && item.score < 80) return false;
      if (confidenceFilter === 'possible' && item.score >= 80) return false;

      if (q) {
        if (item.kind === 'transfer') {
          const t = item.match;
          const expAcc = accountMap.get(t.expenseTx.accountId)?.name || '';
          const incAcc = accountMap.get(t.incomeTx.accountId)?.name || '';
          const text = `${t.expenseTx.merchant || ''} ${t.expenseTx.description} ${t.incomeTx.merchant || ''} ${t.incomeTx.description} ${expAcc} ${incAcc}`.toLowerCase();
          if (!text.includes(q)) return false;
        } else {
          const b = item.match;
          const acc = accountMap.get(b.transaction.accountId)?.name || '';
          const text = `${b.transaction.merchant || ''} ${b.transaction.description} ${b.matchedName} ${acc}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
      }
      return true;
    });
  }, [allItems, filter, confidenceFilter, search, accountMap]);

  const toggle = (id: string, isOn: boolean) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (isOn) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const selectedItems = allItems.filter(item => selected.has(item.id));
  const selectedTransfers = selectedItems.flatMap(item => (item.kind === 'transfer' ? [item.match] : []));
  const selectedBills = selectedItems.flatMap(item => (item.kind === 'bill' ? [item.match] : []));

  // Bulk approval always goes through a preview of exactly what will be applied (P2-03).
  const [bulk, setBulk] = useState<{ title: string; items: MatchItem[]; clearSelection: boolean } | null>(null);
  const likelyItems = allItems.filter(isBulkLikely);
  const approval = approvalOnly ?? bulk;
  const closeApproval = () => {
    if (approvalOnly) onClose();
    else setBulk(null);
  };
  const applyBulk = () => {
    if (!approval) return;
    const items = currentApprovalItems(approval.items, allItems);
    if (!items) {
      toast.info('These suggestions changed. Review them again before approving.');
      closeApproval();
      return;
    }
    const undo = review.confirmMatches(
      items.flatMap(item => (item.kind === 'transfer' ? [item.match] : [])),
      items.flatMap(item => (item.kind === 'bill' ? [item.match] : [])),
    );
    const n = items.length;
    toast.success(`Approved ${n} ${n === 1 ? 'match' : 'matches'}`, { action: { label: 'Undo', onClick: undo } });
    if (bulk?.clearSelection) setSelected(new Set());
    onApproved?.();
    closeApproval();
  };
  const openLikelyPreview = () => setBulk({ title: `Approve ${likelyItems.length} likely ${likelyItems.length === 1 ? 'match' : 'matches'}?`, items: likelyItems, clearSelection: false });
  useEffect(() => {
    if (isOpen && previewLikely && likelyItems.length) openLikelyPreview();
    // Only when the modal opens: the list changing under an open preview must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, previewLikely]);
  const handleConfirmSelected = () => setBulk({ title: `Approve ${selectedItems.length} selected?`, items: selectedItems, clearSelection: true });

  const handleDismissSelected = () => {
    review.dismissMatches(selectedTransfers, selectedBills);
    setSelected(new Set());
  };

  const approvalDialog = (
      <ConfirmDialog
        isOpen={isOpen && !!approval}
        onClose={closeApproval}
        onConfirm={applyBulk}
        title={approval?.title ?? ''}
        confirmLabel="Approve"
        message={approval && (
          <div className="flex flex-col gap-3" aria-label="Matches to approve">
            <p className="type-body text-muted">
              {[
                approval.items.some(item => item.kind === 'bill') && 'Bank payments are linked to planned items. Partially covered items can remain open.',
                approval.items.some(item => item.kind === 'transfer') && 'Transfer pairs are joined into one transfer.',
              ].filter(Boolean).join(' ')}
            </p>
            <ul className="divide-y divide-line">
              {approval.items.filter((item, index) => index < PREVIEW_ROWS || item.kind === 'bill').map(item => {
                const line = previewLine(item);
                return (
                  <li key={line.key} className="flex items-start justify-between gap-3 py-1.5">
                    <div className="min-w-0">
                      <span className="type-body block break-words text-ink">{day(line.date)} · {line.label}</span>
                      {line.note && <span className="type-caption block text-attention-text">Also fits another planned item</span>}
                      {item.kind === 'bill' && <BillMatchEvidence match={item.match} account={accountMap.get(item.match.transaction.accountId)} impact={impacts.get(item.match.id)} />}
                    </div>
                    <span className="shrink-0 whitespace-nowrap"><Amount value={line.amount} currency={line.currency} /></span>
                  </li>
                );
              })}
            </ul>
            {approval.items.slice(PREVIEW_ROWS).some(item => item.kind === 'transfer') && <p className="type-caption text-muted">and {approval.items.slice(PREVIEW_ROWS).filter(item => item.kind === 'transfer').length} more transfers.</p>}
          </div>
        )}
      />

  );

  if (approvalOnly) return approvalDialog;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      width={720}
      title="Pending matches"
      description="Reconcile internal transfers and match bank transactions against planned bills."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <IconButton
              icon="sliders-horizontal"
              label="Matching settings"
              tooltipPlacement="top"
              onPress={() => setSettingsOpen(true)}
            />
            {onOpenFullQueue && (
              <Button size="sm" variant="ghost" onPress={() => { onClose(); onOpenFullQueue(); }}>
                Open full queue
              </Button>
            )}
            {allItems.length > 0 && (
              <Button size="sm" variant="ghost" onPress={() => { review.dismissAll(); onClose(); }}>
                Dismiss all ({allItems.length})
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {likelyItems.length > 0 && (
              <Button size="sm" variant="soft" onPress={openLikelyPreview}>
                Approve likely ({likelyItems.length})
              </Button>
            )}
            <Button size="sm" variant="secondary" onPress={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            scrollable
            items={[
              { id: 'all', label: 'All', badge: counts.all },
              { id: 'transfer', label: 'Transfers', badge: counts.transfer },
              { id: 'bill', label: 'Bills', badge: counts.bill },
            ]}
            activeId={filter}
            onChange={id => setFilter(id as 'all' | 'transfer' | 'bill')}
          />
          <SegmentedControl
            scrollable
            items={[
              { id: 'all', label: 'All confidence' },
              { id: 'likely', label: 'Likely (≥80%)' },
              { id: 'possible', label: 'Needs review' },
            ]}
            activeId={confidenceFilter}
            onChange={id => setConfidenceFilter(id as 'all' | 'likely' | 'possible')}
          />
          <div className="relative min-w-0 flex-1 md:max-w-xs">
            <Icon name="search-01" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              aria-label="Search matches"
              placeholder="Search matches"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className={cn(controlStyles, 'h-9 pl-9 pr-3 text-sm')}
            />
          </div>
        </div>

        {/* Matches List */}
        {filteredItems.length === 0 ? (
          <EmptyState
            icon="tick-02"
            title={search ? 'No matches found' : 'All caught up'}
            description={search ? `Nothing matches "${search}".` : 'No pending matches waiting for review.'}
            actionLabel={search ? 'Clear search' : review.ignoredCount > 0 ? `Restore ${review.ignoredCount} dismissed` : undefined}
            onAction={search ? () => setSearch('') : review.ignoredCount > 0 ? review.clearIgnoredMatches : undefined}
          />
        ) : (
          <div className="space-y-3">
            {filteredItems.map(item => {
              const conf = confidence(item.score);
              const isSelected = selected.has(item.id);

              return (
                <div
                  key={item.id}
                  className={cn(
                    'rounded-[var(--radius-xl)] surface-card border border-line p-4 transition-all',
                    isSelected && 'border-primary ring-1 ring-primary/20'
                  )}
                >
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-3">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        isSelected={isSelected}
                        onChange={isOn => toggle(item.id, isOn)}
                        aria-label={`Select ${item.id}`}
                      >
                        {null}
                      </Checkbox>
                      <Badge tone="neutral">
                        {item.kind === 'transfer' ? 'Transfer match' : 'Bill match'}
                      </Badge>
                      <span className="type-caption text-muted">
                        {item.kind === 'transfer'
                          ? item.match.daysDiff === 0 ? 'Same day' : `${item.match.daysDiff}d variance`
                          : item.match.daysDiff === 0 ? 'Exact date' : `±${item.match.daysDiff}d variance`}
                      </span>
                    </div>
                    <Badge tone={conf.tone}>{conf.word}, {Math.round(item.score)}%</Badge>
                  </div>

                  {/* Card Body Comparison */}
                  {item.kind === 'transfer' ? (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <TxCard
                        tx={item.match.expenseTx}
                        account={accountMap.get(item.match.expenseTx.accountId)}
                        label="Money out"
                        tone="flow"
                      />
                      <div className="flex items-center justify-center shrink-0 p-1 text-muted">
                        <Icon name="arrow_forward" size={18} className="rotate-90 sm:rotate-0" />
                      </div>
                      <TxCard
                        tx={item.match.incomeTx}
                        account={accountMap.get(item.match.incomeTx.accountId)}
                        label="Money in"
                        tone="flow"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <TxCard
                        tx={item.match.transaction}
                        account={accountMap.get(item.match.transaction.accountId)}
                        label="Synced bank transaction"
                      />
                      <div className="flex items-center justify-center shrink-0 p-1 text-muted">
                        <Icon name="arrow_forward" size={18} className="rotate-90 sm:rotate-0" />
                      </div>
                      <div className="flex-1 min-w-0 rounded-[var(--radius-lg)] bg-inset p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="type-caption text-muted truncate">
                            Planned {item.match.itemType === 'bill' ? 'bill' : 'recurring item'}
                          </span>
                          <span className="type-caption text-muted">Target date</span>
                        </div>
                        <p className="type-body-strong truncate text-ink mt-0.5">{item.match.matchedName}</p>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="type-caption text-muted">{day(item.match.matchedDate)}</span>
                          <span className="type-figure-row shrink-0 text-ink">
                            <Amount
                              value={item.match.matchedAmount}
                              currency={item.match.matchedCurrency ?? item.match.transaction.currency}
                            />
                          </span>
                        </div>
                        {item.match.alternatives?.length ? (
                          <p className="type-caption mt-2 text-attention-text" role="note">
                            Also fits {item.match.alternatives.map(alt => `the ${alt.itemType === 'bill' ? 'bill' : 'recurring item'} ${alt.name} (${day(alt.date)})`).join(', ')}. Not included in Approve likely: check it, or dismiss it and match it from the Calendar.
                          </p>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {item.kind === 'bill' && (
                    <div className="mt-3">
                      <BillMatchEvidence match={item.match} account={accountMap.get(item.match.transaction.accountId)} impact={impacts.get(item.match.id)} />
                    </div>
                  )}

                  {/* Card Actions */}
                  <div className="flex items-center justify-end gap-2 pt-3 mt-3 border-t border-line">
                    {item.kind === 'transfer' ? (
                      <>
                        <Button size="sm" variant="ghost" onPress={() => review.dismissTransfer(item.match)}>
                          Not a transfer
                        </Button>
                        <Button size="sm" variant="primary" onPress={() => review.confirmTransfer(item.match)}>
                          Match as transfer
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="ghost" onPress={() => review.dismissBill(item.match)}>
                          Not this bill
                        </Button>
                        <Button size="sm" variant="primary" onPress={() => { const undo = review.confirmBill(item.match); toast.success('Matched as paid', { action: { label: 'Undo', onClick: undo } }); }}>
                          Match as paid
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Selection Bar for multi-select */}
        {selected.size > 0 && (
          <SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="ghost" onPress={handleConfirmSelected}>
              Approve {selected.size} selected
            </Button>
            <Button size="sm" variant="ghost" onPress={handleDismissSelected}>
              Dismiss selected
            </Button>
          </SelectionBar>
        )}
      </div>

      {approvalDialog}

      <Dialog isOpen={isSettingsOpen} onClose={() => setSettingsOpen(false)} title="Matching settings">
        <MatcherConfigPanel
          config={review.config}
          onChange={review.updateConfig}
          onReset={review.resetConfig}
          ignoredCount={review.ignoredCount}
          onRestoreDismissed={review.clearIgnoredMatches}
        />
      </Dialog>
    </Dialog>
  );
};

export default PendingMatchesModal;
