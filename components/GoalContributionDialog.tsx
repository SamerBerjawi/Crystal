import React, { useState } from 'react';
import { parseLocalDate, round2, safeAdd } from '../utils';
import type { FinancialGoal, Transaction } from '../types';
import type { GoalProgress } from '../utils/goalContributions';
import { goalLifecycleState, isVirtualReserveGoal } from '../utils/goalReserves';
import { parseAmountInput } from '../utils/scheduleModel';
import { Button } from './ui/Actions';
import { AmountInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Dialog } from './ui/Overlays';
import { Select } from './ui/Pickers';

interface Props {
  goal: FinancialGoal;
  progress: GoalProgress;
  candidates: Transaction[];
  expenseCandidates?: Transaction[];
  linkedExpenses?: Transaction[];
  onSave: (goal: FinancialGoal) => void;
  onClose: () => void;
}

const ledgerDate = (tx: Transaction) => parseLocalDate(tx.date.slice(0, 10)).toLocaleDateString();

export default function GoalContributionDialog({ goal, progress, candidates, expenseCandidates = [], linkedExpenses = [], onSave, onClose }: Props) {
  const [manualAmount, setManualAmount] = useState(goal.monthlyContribution ? String(goal.monthlyContribution) : '');
  const [transactionId, setTransactionId] = useState('');
  const [expenseTxId, setExpenseTxId] = useState('');
  const [manualOverlap, setManualOverlap] = useState('');
  const [error, setError] = useState('');
  const selected = candidates.find(tx => tx.id === transactionId);
  const selectedExpense = expenseCandidates.find(tx => tx.id === expenseTxId);
  const money = (amount: number) => <Amount value={amount} currency={goal.currency} />;
  const lifecycle = goalLifecycleState(goal);
  const isExpenseLifecycle = lifecycle.kind === 'expense-milestone' || lifecycle.kind === 'project' || isVirtualReserveGoal(goal);
  const recordManual = () => {
    const amount = parseAmountInput(manualAmount);
    if (!Number.isFinite(amount) || round2(amount) <= 0) { setError('Enter a positive contribution amount.'); return; }
    const currentAmount = round2(safeAdd(goal.currentAmount ?? 0, amount));
    const shouldAutoComplete = lifecycle.kind !== 'expense-milestone' && lifecycle.kind !== 'project';
    onSave({ ...goal, currentAmount, completed: shouldAutoComplete && currentAmount >= goal.amount ? true : goal.completed });
    setManualAmount('');
    setError('');
  };
  const linkExpense = () => {
    if (!selectedExpense) return;
    const nextIds = [...new Set([...(goal.expenseTransactionIds ?? []), selectedExpense.id])];
    onSave({ ...goal, expenseTransactionIds: nextIds });
    setExpenseTxId('');
    setError('');
  };
  const linkReceipt = () => {
    if (!selected) return;
    if (progress.availableManualOverlap > 0 && !manualOverlap.trim()) {
      setError('Enter how much is already recorded manually. Enter 0 for a new contribution.');
      return;
    }
    const overlap = round2(manualOverlap.trim() ? parseAmountInput(manualOverlap) : 0);
    if (!Number.isFinite(overlap) || overlap < 0 || overlap > Math.min(Math.abs(selected.amount), progress.availableManualOverlap)) {
      setError('The overlap must fit both the receipt and the available manual progress.');
      return;
    }
    onSave({ ...goal, bookedContributions: [...(goal.bookedContributions ?? []), { transactionId: selected.id, manualOverlap: overlap }] });
    setTransactionId('');
    setManualOverlap('');
    setError('');
  };

  return (
    <Dialog isOpen onClose={onClose} title={`Contributions for ${goal.name}`}
      footer={<Button variant="secondary" onPress={onClose}>Close</Button>}
    >
      <div className="space-y-5">
        <dl className="grid gap-2 rounded-[var(--radius-md)] bg-inset p-3 sm:grid-cols-3">
          <div><dt className="type-caption text-muted">Manual progress</dt><dd>{money(progress.manual)}</dd></div>
          <div><dt className="type-caption text-muted">Booked contributions</dt><dd>{money(progress.linked)}</dd></div>
          <div><dt className="type-caption text-muted">Total progress</dt><dd>{money(progress.total)}</dd></div>
        </dl>

        <section className="space-y-3" aria-label="Link booked contribution">
          <h3 className="type-body-strong">Link a booked contribution</h3>
          {candidates.length ? (
            <>
              <Select label="Booked transaction" value={transactionId || null}
                options={candidates.map(tx => ({ id: tx.id, label: `${tx.merchant || tx.description} · ${ledgerDate(tx)}`, description: new Intl.NumberFormat(undefined, { style: 'currency', currency: tx.currency }).format(Math.abs(tx.amount)) }))}
                onChange={id => { setTransactionId(id); setManualOverlap(''); setError(''); }}
                placeholder="Choose a transaction" />
              {selected && progress.availableManualOverlap > 0 && <AmountInput label="Already recorded manually" currency={goal.currency}
                value={manualOverlap} onChange={setManualOverlap}
                help="Enter the amount already included in manual progress. Enter 0 if this receipt is entirely new." />}
              <Button variant="secondary" isDisabled={!selected} onPress={linkReceipt}>Link contribution</Button>
            </>
          ) : <p className="type-caption text-muted">No unclaimed booked transactions match this goal’s accounts, direction, and currency.</p>}
        </section>

        {!!progress.links.length && (
          <section aria-label="Linked contributions">
            <h3 className="type-body-strong">Linked contributions</h3>
            <ul className="divide-y divide-line">
              {progress.links.map(({ link, transaction, amount, status }, index) => (
                <li key={`${link.transactionId}|${index}`} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="type-body break-words">{transaction?.merchant || transaction?.description || 'Missing ledger entry'}</p>
                    <p className="type-caption text-muted">
                      {transaction && <>{ledgerDate(transaction)} · </>}
                      {status === 'booked' ? money(amount) : status === 'conflict' ? 'Claimed by more than one contribution' : 'Unavailable for progress'}
                      {link.manualOverlap > 0 && <> · {money(link.manualOverlap)} attributed from manual progress</>}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" onPress={() => {
                    onSave({ ...goal, bookedContributions: (goal.bookedContributions ?? []).filter((_, i) => i !== index) });
                    setError('');
                  }}>Unlink</Button>
                </li>
              ))}
            </ul>
            <p className="type-caption text-muted">Unlinking returns any attributed amount to manual progress and keeps the ledger entry.</p>
          </section>
        )}

        <section className="space-y-3 border-t border-line pt-4" aria-label="Record manual contribution">
          <h3 className="type-body-strong">Record manual progress</h3>
          <AmountInput label="Contribution amount" currency={goal.currency} value={manualAmount} onChange={setManualAmount} />
          <Button variant="secondary" onPress={recordManual}>Add manual contribution</Button>
        </section>

        {isExpenseLifecycle && (
          <section className="space-y-3 border-t border-line pt-4" aria-label="Reserved expense settlement">
            <h3 className="type-body-strong">Reserved expense spending (releases virtual reserve)</h3>
            <p className="type-caption text-muted">Link the actual booked purchase so cash and virtual reserve are consumed once, without double counting.</p>
            {expenseCandidates.length ? (
              <>
                <Select
                  label="Booked expense transaction"
                  value={expenseTxId || null}
                  options={expenseCandidates.map(tx => ({ id: tx.id, label: `${tx.merchant || tx.description} · ${ledgerDate(tx)}`, description: new Intl.NumberFormat(undefined, { style: 'currency', currency: tx.currency }).format(Math.abs(tx.amount)) }))}
                  onChange={id => setExpenseTxId(id)}
                  placeholder="Choose an expense"
                />
                <Button variant="secondary" isDisabled={!selectedExpense} onPress={linkExpense}>Link spent expense</Button>
              </>
            ) : (
              <p className="type-caption text-muted">No unlinked same-currency booked expenses match yet.</p>
            )}
            {linkedExpenses.length > 0 && (
              <ul className="divide-y divide-line">
                {linkedExpenses.map(tx => (
                  <li key={tx.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="type-caption text-ink">{tx.merchant || tx.description} · {ledgerDate(tx)} · {money(Math.abs(tx.amount))}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => onSave({ ...goal, expenseTransactionIds: (goal.expenseTransactionIds ?? []).filter(id => id !== tx.id) })}
                    >
                      Unlink
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {error && <p role="alert" className="type-caption text-money-out">{error}</p>}
      </div>
    </Dialog>
  );
}
