import { getMainCurrency } from '../utils';
import React, { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Account, BillPayment, FinancialGoal, GoalCategory, GoalKind, GoalMilestone, GoalPriority, GoalSourceLink, Invoice, RecurrenceFrequency, RecurringTransaction } from '../types';
import { FREQUENCIES } from '../constants';
import { GOAL_KIND_LABELS, GOAL_PRIORITY_LABELS, draftFromGoal, emptyGoalDraft, goalAccounts, planGoal, type GoalDraft } from '../utils/goalsModel';
import { sortAccountsByType } from '../utils/accountsModel';
import { Button } from './ui/Actions';
import { AmountInput, Checkbox, DateInput, Switch, TextInput } from './ui/Fields';
import { SidePanel } from './ui/Overlays';
import { Select, type PickerOption } from './ui/Pickers';
import { SmoothTab, type SwipeTabItem } from './ui/smooth-tab';

interface GoalScenarioModalProps {
  onClose: () => void;
  onSave: (goal: Omit<FinancialGoal, 'id'> & { id?: string }) => void;
  goalToEdit?: FinancialGoal | null;
  financialGoals: FinancialGoal[];
  parentId?: string;
  accounts: Account[];
  bills?: BillPayment[];
  recurringTransactions?: RecurringTransaction[];
  invoices?: Invoice[];
}

type Shape = 'by-date' | 'ongoing' | 'bucket';

const SHAPES: SwipeTabItem[] = [{ id: 'by-date', title: 'Target date' }, { id: 'ongoing', title: 'Recurring' }, { id: 'bucket', title: 'Bucket' }];
const CATEGORIES: PickerOption[] = [{ id: 'savings', label: 'Saving' }, { id: 'expense', label: 'Spending' }, { id: 'income', label: 'Income' }];
const GOAL_KINDS: PickerOption[] = [
  { id: 'auto', label: 'Automatic (from type & accounts)' },
  ...(Object.entries(GOAL_KIND_LABELS).map(([id, label]) => ({ id, label }))),
];
const PRIORITIES: PickerOption[] = (Object.entries(GOAL_PRIORITY_LABELS).map(([id, label]) => ({ id, label })));
const AMOUNT_LABELS = {
  savings: { target: 'Target amount', current: 'Saved so far' },
  expense: { target: 'Target budget', current: 'Spent so far' },
  income: { target: 'Target income', current: 'Earned so far' },
};
const NONE = 'none';

/** The goal form (GOL-01, GOL-02): short by default, and what a bucket doesn't need goes away. */
const GoalScenarioModal: React.FC<GoalScenarioModalProps> = ({
  onClose, onSave, goalToEdit, financialGoals, parentId, accounts, bills = [], recurringTransactions = [], invoices = [],
}) => {
  const isEditing = !!goalToEdit;
  const isSubGoal = !!parentId;
  const initial = useRef<GoalDraft>(goalToEdit ? draftFromGoal(goalToEdit) : emptyGoalDraft(getMainCurrency(), new Date(), parentId));
  const [draft, setDraft] = useState<GoalDraft>(initial.current);
  const update = (patch: Partial<GoalDraft>) => setDraft(prev => ({ ...prev, ...patch }));
  const [selectedSourceLinkKey, setSelectedSourceLinkKey] = useState<string>('');

  const isBucket = draft.category === 'bucket';
  const isOngoing = draft.timing === 'ongoing';
  const shape: Shape = isBucket ? 'bucket' : draft.timing;
  const category = (isBucket ? 'savings' : draft.category) as GoalCategory;
  const labels = AMOUNT_LABELS[category];
  const usesDay = isOngoing && (draft.frequency === 'monthly' || draft.frequency === 'yearly');

  const accountOptions = useMemo<PickerOption[]>(() => [
    { id: NONE, label: 'No account' },
    ...sortAccountsByType(goalAccounts(accounts)).map(account => ({
      id: account.id,
      label: account.name,
      description: account.type,
      group: account.type,
    })),
  ], [accounts]);

  const parentOptions = useMemo<PickerOption[]>(() => [
    { id: NONE, label: 'None' },
    ...financialGoals.filter(goal => goal.isBucket && goal.id !== goalToEdit?.id).map(goal => ({ id: goal.id, label: goal.name })),
  ], [financialGoals, goalToEdit]);

  const obligationOptions = useMemo<(PickerOption & { link: GoalSourceLink })[]>(() => {
    const out: (PickerOption & { link: GoalSourceLink })[] = [];
    for (const b of bills) {
      if (b.status === 'paid' || b.status === 'cancelled' || b.status === 'expired' || b.status === 'waived') continue;
      out.push({ id: `bill:${b.id}`, label: `Bill · ${b.description} (${b.dueDate})`, link: { kind: 'bill', id: b.id, label: b.description } });
    }
    for (const r of recurringTransactions) {
      if (r.isSynthetic || r.pausedAt) continue;
      out.push({ id: `recurring:${r.id}`, label: `Series · ${r.merchant || r.description}`, link: { kind: 'recurring', id: r.id, label: r.merchant || r.description } });
    }
    for (const inv of invoices) {
      if (inv.direction !== 'sent' || (inv.status !== 'sent' && inv.status !== 'overdue')) continue;
      out.push({ id: `invoice:${inv.id}`, label: `Invoice · ${inv.number || inv.entityName}`, link: { kind: 'invoice', id: inv.id, label: inv.number || inv.entityName } });
    }
    return out;
  }, [bills, recurringTransactions, invoices]);

  const setShape = (next: string) => {
    if (next === 'bucket') update({ category: 'bucket' });
    else update({ category: isBucket ? 'savings' : draft.category, timing: next as GoalDraft['timing'] });
  };

  const handleSave = () => {
    const plan = planGoal(draft, goalToEdit ?? undefined);
    if ('error' in plan) {
      toast.error(plan.error);
      return;
    }
    onSave(plan.goal);
    onClose();
  };

  const title = isEditing ? `Edit ${goalToEdit.name}` : isSubGoal ? 'Add an item' : 'New goal';

  return (
    <SidePanel
      isOpen
      onClose={onClose}
      title={title}
      isDirty={JSON.stringify(draft) !== JSON.stringify(initial.current)}
      footer={close => (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button onPress={handleSave}>{isEditing ? 'Save changes' : 'Save goal'}</Button>
        </div>
      )}
    >
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); handleSave(); }}>
        {!isEditing && !isSubGoal && <SmoothTab fullWidth className="w-full" items={SHAPES} value={shape} onChange={setShape} label="Goal structure" />}
        <TextInput label={isBucket ? 'Bucket name' : 'Goal name'} value={draft.name} onChange={name => update({ name })} autoFocus />

        {isBucket ? (
          <p className="type-body text-muted">A bucket holds other goals. Its total, progress and date come from the items you add.</p>
        ) : (
          <>
            <Select label="Goal type" options={CATEGORIES} value={category} onChange={id => update({ category: id as GoalCategory })} />
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <Select
                label="Lifecycle kind"
                options={GOAL_KINDS}
                value={draft.goalKind ?? 'auto'}
                onChange={id => {
                  const goalKind = id === 'auto' ? undefined : (id as GoalKind);
                  update({
                    goalKind,
                    ...(goalKind === 'virtual-reserve' ? { isVirtualReserve: true, category: 'savings' } : {}),
                    ...(goalKind === 'expected-income' ? { category: 'income' } : {}),
                    ...(goalKind === 'expense-milestone' || goalKind === 'project' ? { category: 'expense' } : {}),
                  });
                }}
              />
              <Select
                label="Priority"
                options={PRIORITIES}
                value={draft.priority}
                onChange={id => update({ priority: id as GoalPriority })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <AmountInput label={labels.target} currency={getMainCurrency()} value={draft.amount} onChange={amount => update({ amount })} />
              <AmountInput label={goalToEdit?.bookedContributions?.length ? 'Manual progress before booked contributions' : labels.current} currency={draft.currency} value={draft.saved} onChange={saved => update({ saved })} />
            </div>

            {isOngoing ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Select label="How often" options={FREQUENCIES.map(item => ({ id: item.value, label: item.label }))} value={draft.frequency} onChange={id => update({ frequency: id as RecurrenceFrequency })} />
                  <DateInput label="Starts" value={draft.startDate} onChange={startDate => update({ startDate })} />
                </div>
                {usesDay && <TextInput label="Day of the month" inputMode="numeric" value={draft.dayOfMonth} onChange={dayOfMonth => update({ dayOfMonth })} />}
              </>
            ) : (
              <DateInput label="Target date" value={draft.date} onChange={date => update({ date })} />
            )}

            <AmountInput
              label={isOngoing ? 'Contribution' : 'Monthly contribution'}
              currency={getMainCurrency()}
              value={draft.contribution}
              onChange={contribution => update({ contribution })}
              help={isOngoing ? undefined : 'Optional. Leave it blank to see what you would need.'}
            />
            <Select label="Account" options={accountOptions} value={draft.paymentAccountId || NONE} onChange={id => update({ paymentAccountId: id === NONE ? '' : id })} />
            {category === 'savings' && (
              <Select label="Saving into" options={accountOptions} value={draft.destinationAccountId || NONE} onChange={id => update({ destinationAccountId: id === NONE ? '' : id })} help="Optional. Contributions then show as a transfer in the forecast." />
            )}
            {category !== 'income' && (
              <div className="space-y-3 rounded-[var(--radius-md)] border border-line bg-inset/50 p-3">
                <Switch
                  isSelected={draft.isVirtualReserve}
                  onChange={isVirtualReserve => {
                    const defaultReserveAccount = accountOptions.find(opt => opt.id !== NONE)?.id ?? '';
                    const hasAccount = !!(draft.reserveAccountId || draft.destinationAccountId || draft.paymentAccountId);
                    update({
                      isVirtualReserve,
                      ...(isVirtualReserve && !draft.goalKind ? { goalKind: category === 'expense' ? 'expense-milestone' : 'virtual-reserve' } : {}),
                      ...(isVirtualReserve && !hasAccount && defaultReserveAccount ? { reserveAccountId: defaultReserveAccount } : {}),
                    });
                  }}
                >
                  Reserve funds virtually (sinking fund)
                </Switch>
                <p className="type-caption text-muted">Sets money aside in Discretionary cash without moving balances at your bank.</p>
                {draft.isVirtualReserve && (
                  <>
                    <Select
                      label="Reserve held in account"
                      options={accountOptions}
                      value={draft.reserveAccountId || draft.destinationAccountId || draft.paymentAccountId || NONE}
                      onChange={id => update({ reserveAccountId: id === NONE ? '' : id })}
                    />
                    <Switch
                      isSelected={draft.isEmergencyCushion}
                      onChange={isEmergencyCushion => update({ isEmergencyCushion })}
                    >
                      Count as part of emergency cushion (overlap detection)
                    </Switch>
                  </>
                )}
              </div>
            )}
            {category !== 'income' && accountOptions.length > 2 && (
              <div className="space-y-2 rounded-[var(--radius-md)] border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="type-label text-ink">Additional funding sources</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="add-01"
                    onPress={() => update({ fundingSources: [...draft.fundingSources, { accountId: accountOptions[1]?.id ?? '', sharePct: 50 }] })}
                  >
                    Add source
                  </Button>
                </div>
                {draft.fundingSources.map((src, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_92px_auto] items-end gap-2">
                    <Select
                      label={`Source ${idx + 1}`}
                      options={accountOptions.filter(o => o.id !== NONE)}
                      value={src.accountId}
                      onChange={accountId => {
                        const next = [...draft.fundingSources];
                        next[idx] = { ...src, accountId };
                        update({ fundingSources: next });
                      }}
                    />
                    <TextInput
                      label="Share %"
                      inputMode="decimal"
                      value={String(src.sharePct ?? '')}
                      onChange={val => {
                        const next = [...draft.fundingSources];
                        next[idx] = { ...src, sharePct: Number(val) || 0 };
                        update({ fundingSources: next });
                      }}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => update({ fundingSources: draft.fundingSources.filter((_, i) => i !== idx) })}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {!isOngoing && (
              <section aria-label="Project milestones" className="space-y-2.5 rounded-[var(--radius-md)] border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="type-label text-ink">Project milestones</span>
                    <p className="type-caption text-muted">Split deposits, installments, and final payments across exact dates.</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="add-01"
                    onPress={() => {
                      const nextMilestone: GoalMilestone = {
                        id: `ms-${Date.now()}-${draft.milestones.length + 1}`,
                        name: draft.milestones.length === 0 ? 'Deposit' : 'Installment',
                        kind: draft.milestones.length === 0 ? 'deposit' : 'installment',
                        amount: 0,
                        date: draft.date || new Date().toISOString().slice(0, 10),
                        accountId: draft.paymentAccountId || undefined,
                      };
                      update({ goalKind: 'project', milestones: [...draft.milestones, nextMilestone] });
                    }}
                  >
                    Add milestone
                  </Button>
                </div>
                {draft.milestones.map((ms, idx) => (
                  <div key={ms.id} className="space-y-2 rounded-[var(--radius-sm)] bg-inset/50 p-2.5">
                    <div className="grid grid-cols-[1fr_115px] gap-2 max-sm:grid-cols-1">
                      <TextInput
                        label={`Milestone ${idx + 1}`}
                        value={ms.name}
                        onChange={name => {
                          const next = [...draft.milestones];
                          next[idx] = { ...ms, name };
                          update({ milestones: next });
                        }}
                      />
                      <Select
                        label="Stage"
                        options={[
                          { id: 'deposit', label: 'Deposit' },
                          { id: 'installment', label: 'Installment' },
                          { id: 'final-payment', label: 'Final payment' },
                          { id: 'income', label: 'Expected inflow' },
                        ]}
                        value={ms.kind}
                        onChange={k => {
                          const next = [...draft.milestones];
                          next[idx] = { ...ms, kind: k as GoalMilestone['kind'] };
                          update({ milestones: next });
                        }}
                      />
                    </div>
                    <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 max-sm:grid-cols-1">
                      <TextInput
                        label="Amount"
                        inputMode="decimal"
                        value={ms.amount ? String(ms.amount) : ''}
                        onChange={val => {
                          const next = [...draft.milestones];
                          next[idx] = { ...ms, amount: Number(val) || 0 };
                          update({ milestones: next });
                        }}
                      />
                      <DateInput
                        label="Date"
                        value={ms.date}
                        onChange={date => {
                          const next = [...draft.milestones];
                          next[idx] = { ...ms, date };
                          update({ milestones: next });
                        }}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => update({ milestones: draft.milestones.filter((_, i) => i !== idx) })}
                      >
                        Remove
                      </Button>
                    </div>
                    <Checkbox
                      isSelected={!!ms.paid}
                      onChange={paid => {
                        const next = [...draft.milestones];
                        next[idx] = { ...ms, paid };
                        update({ milestones: next });
                      }}
                    >
                      Milestone already paid / settled
                    </Checkbox>
                  </div>
                ))}
                {draft.milestones.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      const total = draft.milestones.reduce((s, m) => s + (m.kind === 'income' ? 0 : m.amount), 0);
                      if (total > 0) update({ amount: String(total) });
                    }}
                  >
                    Match target to milestone expenses ({draft.milestones.reduce((s, m) => s + (m.kind === 'income' ? 0 : m.amount), 0)})
                  </Button>
                )}
              </section>
            )}

            {obligationOptions.length > 0 && (
              <div className="space-y-2 rounded-[var(--radius-md)] border border-line p-3">
                <span className="type-label text-ink">Link existing scheduled obligation (no double count)</span>
                <p className="type-caption text-muted">When linked, Schedule &amp; Bills stays authoritative so Forecast never projects it twice.</p>
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Select
                      label="Scheduled obligation"
                      placeholder="Choose a bill, series, or invoice"
                      options={obligationOptions}
                      value={selectedSourceLinkKey || null}
                      onChange={setSelectedSourceLinkKey}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={!selectedSourceLinkKey}
                    onPress={() => {
                      const opt = obligationOptions.find(o => o.id === selectedSourceLinkKey);
                      if (!opt) return;
                      if (!draft.sourceLinks.some(l => l.kind === opt.link.kind && l.id === opt.link.id)) {
                        update({ sourceLinks: [...draft.sourceLinks, opt.link] });
                      }
                      setSelectedSourceLinkKey('');
                    }}
                  >
                    Link
                  </Button>
                </div>
                {draft.sourceLinks.length > 0 && (
                  <ul className="space-y-1 pt-1">
                    {draft.sourceLinks.map(link => (
                      <li key={`${link.kind}:${link.id}`} className="flex items-center justify-between gap-2 text-xs text-muted">
                        <span className="truncate">{link.kind}: {link.label || link.id}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onPress={() => update({ sourceLinks: draft.sourceLinks.filter(l => !(l.kind === link.kind && l.id === link.id)) })}
                        >
                          Unlink
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <TextInput label="Notes" placeholder="Optional notes or milestone details" value={draft.notes} onChange={notes => update({ notes })} />
            {!isSubGoal && parentOptions.length > 1 && <Select label="Bucket" options={parentOptions} value={draft.parentId || NONE} onChange={id => update({ parentId: id === NONE ? '' : id })} />}
          </>
        )}
      </form>
    </SidePanel>
  );
};

export default GoalScenarioModal;
