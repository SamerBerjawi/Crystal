import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type {
  Account,
  AllowanceAccountAllocation,
  AllowanceCarryPolicy,
  AllowanceSeasonalAmount,
  Category,
  RecurrenceFrequency,
  RecurringTransaction,
  RecurringTransactionOverride,
  SpendingAllowanceMode,
  WeekendAdjustment,
} from '../types';
import { FREQUENCIES, LIQUID_ACCOUNT_TYPES, WEEKEND_ADJUSTMENTS } from '../constants';
import { useLocalDate } from '../hooks/useLocalDay';
import { useAccountPickerOptions } from '../hooks/useAccountPickerOptions';
import { usePreferencesSelector } from '../contexts/DomainProviders';
import { formatCurrency, getMainCurrency, parseLocalDate, round2, safeAdd } from '../utils';
import { addDays, buildOccurrences, iso, monthlyEquivalent, parseAmountInput } from '../utils/scheduleModel';
import {
  allowanceMonthlyTotals,
  validateAllowanceAllocations,
} from '../utils/spendingAllowances';
import CategoryPicker from './CategoryPicker';
import { Button, IconButton } from './ui/Actions';
import { AmountPad } from './ui/AmountPad';
import { Badge } from './ui/Display';
import { DateInput, Switch, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { SidePanel } from './ui/Overlays';
import { Combobox, MultiSelect, Select, type PickerOption } from './ui/Pickers';
import SegmentedControl from './ui/SegmentedControl';

export interface SpendingAllowanceModalProps {
  isOpen?: boolean;
  onClose: () => void;
  onSave: (series: Omit<RecurringTransaction, 'id'> & { id?: string }) => void;
  accounts: Account[];
  expenseCategories: Category[];
  overrides?: RecurringTransactionOverride[];
  allowanceToEdit?: RecurringTransaction | null;
  allowanceToCopy?: RecurringTransaction | null;
  prefill?: {
    description?: string;
    amount?: number;
    category?: string;
    accountId?: string;
    frequency?: RecurrenceFrequency;
    originBudgetCategory?: string;
    accountAllocations?: AllowanceAccountAllocation[];
  };
}

const MODE_OPTIONS = [
  { id: 'manual', label: 'Manual (default)' },
  { id: 'auto', label: 'Auto-reconcile' },
];

const FUNDING_MODE_OPTIONS = [
  { id: 'single', label: 'Single account' },
  { id: 'split', label: 'Split accounts' },
];

const CARRY_OPTIONS = [
  { id: 'none', label: "Don't carry unused (default)" },
  { id: 'carry-unused', label: 'Carry unused forward' },
];

const shortDay = (date: string) =>
  parseLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

const SpendingAllowanceModal: React.FC<SpendingAllowanceModalProps> = ({
  isOpen = true,
  onClose,
  onSave,
  accounts,
  expenseCategories,
  overrides = [],
  allowanceToEdit,
  allowanceToCopy,
  prefill,
}) => {
  const today = useLocalDate();
  const todayStr = iso(today);
  const userDateFormat = usePreferencesSelector(p => p.dateFormat);
  const accountOptions = useAccountPickerOptions(accounts);

  const source = allowanceToEdit ?? allowanceToCopy ?? null;
  const isEditing = !!allowanceToEdit;

  const openLiquid = useMemo(
    () => accounts.filter(a => a.status !== 'closed' && LIQUID_ACCOUNT_TYPES.includes(a.type)),
    [accounts],
  );
  const defaultAccount = useMemo(
    () => openLiquid.find(a => a.isPrimary)?.id ?? openLiquid[0]?.id ?? accounts[0]?.id ?? '',
    [openLiquid, accounts],
  );

  const initialAllocations = useMemo<AllowanceAccountAllocation[]>(() => {
    if (source?.spendingAllowance?.accountAllocations?.length) {
      return source.spendingAllowance.accountAllocations;
    }
    if (prefill?.accountAllocations?.length) {
      return prefill.accountAllocations;
    }
    return [];
  }, [source, prefill]);

  const [description, setDescription] = useState(
    source
      ? (allowanceToCopy ? `${source.description} (copy)` : source.description)
      : (prefill?.description ?? (prefill?.category ? `${prefill.category} allowance` : '')),
  );
  const [amountText, setAmountText] = useState(
    prefill?.amount !== undefined
      ? String(round2(prefill.amount))
      : source
        ? String(Math.abs(source.amount))
        : '',
  );
  const [category, setCategory] = useState(source?.category ?? prefill?.category ?? '');
  const [fundingKind, setFundingKind] = useState<'single' | 'split'>(
    initialAllocations.length > 1 ? 'split' : 'single',
  );
  const [accountId, setAccountId] = useState(
    source?.accountId ?? prefill?.accountId ?? initialAllocations[0]?.accountId ?? defaultAccount,
  );
  const [splitRows, setSplitRows] = useState<{ accountId: string; amount: string }[]>(() =>
    initialAllocations.length > 1
      ? initialAllocations.map(a => ({ accountId: a.accountId, amount: String(a.amount) }))
      : [
          { accountId: source?.accountId ?? prefill?.accountId ?? defaultAccount, amount: amountText || '' },
          { accountId: openLiquid.find(a => a.id !== (source?.accountId ?? defaultAccount))?.id ?? '', amount: '' },
        ],
  );

  const [frequency, setFrequency] = useState<RecurrenceFrequency>(
    source?.frequency ?? prefill?.frequency ?? 'weekly',
  );
  const [frequencyInterval, setFrequencyInterval] = useState(String(source?.frequencyInterval ?? 1));
  const [startDate, setStartDate] = useState(
    source ? (source.nextDueDate || source.startDate) : todayStr,
  );
  const [endDate, setEndDate] = useState(source?.endDate ?? '');
  const [weekendAdjustment, setWeekendAdjustment] = useState<WeekendAdjustment>(
    source?.weekendAdjustment ?? 'on',
  );

  const [mode, setMode] = useState<SpendingAllowanceMode>(
    source?.spendingAllowance?.mode ?? 'manual',
  );
  const [carryPolicy, setCarryPolicy] = useState<AllowanceCarryPolicy>(
    source?.spendingAllowance?.carryPolicy ?? 'none',
  );
  const [includePendingInAuto, setIncludePendingInAuto] = useState<boolean>(
    source?.spendingAllowance?.includePendingInAuto ?? false,
  );
  const [eligibleAccountIds, setEligibleAccountIds] = useState<string[]>(
    source?.spendingAllowance?.eligibleAccountIds ?? [],
  );
  const [eligibleCategories, setEligibleCategories] = useState<string[]>(
    source?.spendingAllowance?.eligibleCategories ?? [],
  );
  const [seasonalRows, setSeasonalRows] = useState<
    { id: string; fromDate: string; toDate: string; amount: string; label: string }[]
  >(() =>
    (source?.spendingAllowance?.seasonalAmounts ?? []).map(s => ({
      id: s.id,
      fromDate: s.fromDate,
      toDate: s.toDate,
      amount: String(s.amount),
      label: s.label ?? '',
    })),
  );
  const [error, setError] = useState<string | null>(null);

  const primaryAccountId = fundingKind === 'split' ? (splitRows[0]?.accountId || accountId) : accountId;
  const primaryAccount = accounts.find(a => a.id === primaryAccountId);
  const currency = primaryAccount?.currency ?? source?.currency ?? getMainCurrency();

  const liquidPickerOptions = useMemo(
    () => accountOptions({ exclude: a => !LIQUID_ACCOUNT_TYPES.includes(a.type), selected: primaryAccountId }),
    [accountOptions, primaryAccountId],
  );

  const eligibleAccountOptions = useMemo<PickerOption[]>(
    () =>
      accounts
        .filter(a => a.status !== 'closed' && LIQUID_ACCOUNT_TYPES.includes(a.type) && a.currency === currency)
        .map(a => ({ id: a.id, label: a.name, description: `${a.type} · ${a.currency}` })),
    [accounts, currency],
  );

  const categoryFilterOptions = useMemo<PickerOption[]>(
    () =>
      expenseCategories.flatMap(c => [
        { id: c.name, label: c.name },
        ...(c.subCategories ?? []).map(sub => ({ id: sub.name, label: `${c.name} · ${sub.name}` })),
      ]),
    [expenseCategories],
  );

  const parsedAmount = round2(parseAmountInput(amountText));

  const parsedSplitAllocations = useMemo<AllowanceAccountAllocation[]>(() => {
    if (fundingKind !== 'split') return [];
    return splitRows
      .filter(r => r.accountId)
      .map(r => ({ accountId: r.accountId, amount: round2(parseAmountInput(r.amount)) }));
  }, [fundingKind, splitRows]);

  const splitSum = useMemo(
    () => round2(parsedSplitAllocations.reduce((s, r) => safeAdd(s, Number.isFinite(r.amount) ? r.amount : 0), 0)),
    [parsedSplitAllocations],
  );

  const previewSeries = useMemo<RecurringTransaction | null>(() => {
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || !startDate || !primaryAccountId) return null;
    const seasonalAmounts: AllowanceSeasonalAmount[] = seasonalRows
      .filter(r => r.fromDate && r.toDate && Number.isFinite(parseAmountInput(r.amount)))
      .map(r => ({
        id: r.id,
        fromDate: r.fromDate,
        toDate: r.toDate,
        amount: round2(parseAmountInput(r.amount)),
        ...(r.label.trim() ? { label: r.label.trim() } : {}),
      }));
    return {
      id: source?.id ?? 'preview-allowance',
      accountId: primaryAccountId,
      description: description.trim() || `${category || 'Spending'} allowance`,
      amount: parsedAmount,
      category: category || undefined,
      type: 'expense',
      currency,
      frequency,
      frequencyInterval: Math.max(1, Math.floor(Number(frequencyInterval) || 1)),
      startDate: isEditing && source?.startDate && source.startDate < startDate ? source.startDate : startDate,
      nextDueDate: startDate,
      endDate: endDate || undefined,
      weekendAdjustment,
      spendingAllowance: {
        kind: 'allowance',
        mode,
        ...(fundingKind === 'split' && parsedSplitAllocations.length > 0 ? { accountAllocations: parsedSplitAllocations } : {}),
        ...(eligibleAccountIds.length > 0 ? { eligibleAccountIds } : {}),
        ...(eligibleCategories.length > 0 ? { eligibleCategories } : {}),
        ...(source?.spendingAllowance?.excludedTransactionIds?.length
          ? { excludedTransactionIds: source.spendingAllowance.excludedTransactionIds }
          : {}),
        carryPolicy,
        ...(seasonalAmounts.length > 0 ? { seasonalAmounts } : {}),
        ...(source?.spendingAllowance?.originBudgetCategory || prefill?.originBudgetCategory
          ? { originBudgetCategory: source?.spendingAllowance?.originBudgetCategory ?? prefill?.originBudgetCategory }
          : {}),
      },
    };
  }, [
    parsedAmount,
    startDate,
    primaryAccountId,
    seasonalRows,
    source,
    description,
    category,
    currency,
    frequency,
    frequencyInterval,
    isEditing,
    endDate,
    weekendAdjustment,
    mode,
    fundingKind,
    parsedSplitAllocations,
    eligibleAccountIds,
    eligibleCategories,
    carryPolicy,
    prefill?.originBudgetCategory,
  ]);

  const upcomingPreview = useMemo(() => {
    if (!previewSeries) return [];
    const from = parseLocalDate(startDate);
    const to = addDays(from, 90);
    return buildOccurrences({
      recurring: [previewSeries],
      overrides: isEditing ? overrides : [],
      bills: [],
      accounts,
      transactions: [],
      from,
      to,
      today,
      overdueDays: 0,
      includeSynthetic: false,
    }).slice(0, 6);
  }, [previewSeries, startDate, isEditing, overrides, accounts, today]);

  const monthTotals = useMemo(() => {
    if (!previewSeries) return null;
    return allowanceMonthlyTotals(previewSeries, isEditing ? overrides : [], today.getFullYear(), today.getMonth());
  }, [previewSeries, isEditing, overrides, today]);

  const handleSave = () => {
    setError(null);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an allowance amount greater than zero.');
      toast.error('Enter an amount');
      return;
    }
    const cleanDescription = description.trim() || (category ? `${category} allowance` : '');
    if (!cleanDescription) {
      setError('Enter an allowance name.');
      toast.error('Enter a name');
      return;
    }
    if (!startDate) {
      setError('Choose a start date.');
      toast.error('Choose a start date');
      return;
    }
    if (endDate && endDate < startDate) {
      setError('The end date cannot be before the start date.');
      toast.error('Invalid date range');
      return;
    }

    let finalAllocations: AllowanceAccountAllocation[] | undefined;
    let finalAccountId = accountId;

    if (fundingKind === 'split') {
      const check = validateAllowanceAllocations(parsedAmount, parsedSplitAllocations, accounts, currency);
      if (check.ok === false) {
        setError(check.error);
        toast.error(check.error);
        return;
      }
      finalAllocations = parsedSplitAllocations;
      finalAccountId = parsedSplitAllocations[0].accountId;
    } else if (!finalAccountId) {
      setError('Choose a funding account.');
      toast.error('Choose a funding account');
      return;
    }

    const seasonalAmounts: AllowanceSeasonalAmount[] = [];
    for (const row of seasonalRows) {
      if (!row.fromDate && !row.toDate && !row.amount.trim()) continue;
      const amt = round2(parseAmountInput(row.amount));
      if (!row.fromDate || !row.toDate || row.toDate < row.fromDate || !Number.isFinite(amt) || amt < 0) {
        setError('Each seasonal override needs valid start/end dates and a non-negative amount.');
        toast.error('Check seasonal override rows');
        return;
      }
      seasonalAmounts.push({
        id: row.id,
        fromDate: row.fromDate,
        toDate: row.toDate,
        amount: amt,
        ...(row.label.trim() ? { label: row.label.trim() } : {}),
      });
    }

    const originBudgetCategory = source?.spendingAllowance?.originBudgetCategory ?? prefill?.originBudgetCategory;
    const excludedTransactionIds = source?.spendingAllowance?.excludedTransactionIds;

    onSave({
      ...(isEditing && allowanceToEdit ? {
        id: allowanceToEdit.id,
        pausedAt: allowanceToEdit.pausedAt,
        deletedReceiptIds: allowanceToEdit.deletedReceiptIds,
        reducedReceiptAmounts: allowanceToEdit.reducedReceiptAmounts,
      } : {}),
      accountId: finalAccountId,
      description: cleanDescription,
      amount: parsedAmount,
      category: category || undefined,
      type: 'expense',
      currency,
      frequency,
      frequencyInterval: Math.max(1, Math.floor(Number(frequencyInterval) || 1)),
      startDate: isEditing && allowanceToEdit?.startDate && allowanceToEdit.startDate < startDate ? allowanceToEdit.startDate : startDate,
      nextDueDate: startDate,
      endDate: endDate || undefined,
      weekendAdjustment,
      spendingAllowance: {
        kind: 'allowance',
        mode,
        carryPolicy,
        includePendingInAuto: mode === 'auto' && includePendingInAuto ? true : undefined,
        accountAllocations: finalAllocations,
        eligibleAccountIds: eligibleAccountIds.length ? eligibleAccountIds : undefined,
        eligibleCategories: eligibleCategories.length ? eligibleCategories : undefined,
        excludedTransactionIds: excludedTransactionIds?.length ? excludedTransactionIds : undefined,
        seasonalAmounts: seasonalAmounts.length ? seasonalAmounts : undefined,
        originBudgetCategory,
      },
    });
    onClose();
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `Edit ${allowanceToEdit?.description}` : allowanceToCopy ? 'Copy spending allowance' : 'New spending allowance'}
      description="Explicit variable spending estimate in the forecast. Does not touch Budgets or create Ledger transactions."
      footer={close => (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button onPress={handleSave}>{isEditing ? 'Save changes' : 'Confirm allowance'}</Button>
        </div>
      )}
    >
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); handleSave(); }}>
        <div>
          <div className="type-label mb-1.5 text-muted">Allowance per period</div>
          <AmountPad
            autoFocus
            currency={currency}
            value={amountText}
            onChange={setAmountText}
            onBlur={() => {
              const num = parseAmountInput(amountText);
              if (Number.isFinite(num) && num > 0) setAmountText(round2(num).toFixed(2));
            }}
          />
        </div>

        <TextInput
          label="Name"
          placeholder="e.g. Weekly groceries"
          value={description}
          onChange={setDescription}
        />

        <CategoryPicker
          categories={expenseCategories}
          suggestions={category ? [category] : []}
          value={category || null}
          onChange={setCategory}
        />

        <div>
          <span className="type-label mb-1.5 block text-ink">Funding account(s)</span>
          <SegmentedControl
            items={FUNDING_MODE_OPTIONS}
            activeId={fundingKind}
            onChange={id => setFundingKind(id as 'single' | 'split')}
          />
          {fundingKind === 'single' ? (
            <div className="mt-2">
              <Combobox
                label="Account"
                options={liquidPickerOptions}
                value={accountId || null}
                onChange={id => setAccountId(id ?? '')}
                placeholder="Choose checking or savings"
              />
            </div>
          ) : (
            <div className="mt-2 space-y-2 rounded-[var(--radius-md)] border border-line bg-inset/50 p-3">
              {splitRows.map((row, index) => (
                <div key={index} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Combobox
                      label={`Account ${index + 1}`}
                      options={liquidPickerOptions}
                      value={row.accountId || null}
                      onChange={id =>
                        setSplitRows(prev => prev.map((r, i) => (i === index ? { ...r, accountId: id ?? '' } : r)))
                      }
                      placeholder="Select account"
                    />
                  </div>
                  <div className="w-28">
                    <TextInput
                      label="Amount"
                      inputMode="decimal"
                      value={row.amount}
                      onChange={val =>
                        setSplitRows(prev => prev.map((r, i) => (i === index ? { ...r, amount: val } : r)))
                      }
                    />
                  </div>
                  {splitRows.length > 2 && (
                    <IconButton
                      icon="delete-02"
                      label="Remove account split"
                      onPress={() => setSplitRows(prev => prev.filter((_, i) => i !== index))}
                    />
                  )}
                </div>
              ))}
              <div className="flex items-center justify-between pt-1">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="add-01"
                  onPress={() => setSplitRows(prev => [...prev, { accountId: '', amount: '' }])}
                >
                  Add account
                </Button>
                <span className="type-caption text-muted">
                  Allocated: <Amount value={splitSum} currency={currency} /> /{' '}
                  <Amount value={Number.isFinite(parsedAmount) ? parsedAmount : 0} currency={currency} />
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Select
            label="Cadence"
            options={FREQUENCIES.filter(f => f.value !== 'daily').map(f => ({ id: f.value, label: f.label }))}
            value={frequency}
            onChange={id => setFrequency(id as RecurrenceFrequency)}
          />
          <TextInput
            label="Every"
            inputMode="numeric"
            value={frequencyInterval}
            onChange={setFrequencyInterval}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <DateInput
            label="Anchor / next date"
            value={startDate}
            onChange={setStartDate}
            dateFormat={userDateFormat}
            isRequired
          />
          <DateInput
            label="Ends (optional)"
            value={endDate}
            onChange={setEndDate}
            dateFormat={userDateFormat}
          />
        </div>

        <Select
          label="Weekend handling"
          options={WEEKEND_ADJUSTMENTS.map(w => ({ id: w.value, label: w.label }))}
          value={weekendAdjustment}
          onChange={id => setWeekendAdjustment(id as WeekendAdjustment)}
        />

        <div>
          <span className="type-label mb-1.5 block text-ink">Consumption reconciliation mode</span>
          <SegmentedControl
            items={MODE_OPTIONS}
            activeId={mode}
            onChange={id => setMode(id as SpendingAllowanceMode)}
          />
          <p className="type-caption mt-1 text-muted">
            {mode === 'manual'
              ? 'Manual mode keeps your full estimate and warns if eligible spending occurs.'
              : 'Auto-reconcile deducts eligible booked spending in the same period once, down to zero.'}
          </p>
          {mode === 'auto' && (
            <div className="mt-2">
              <Switch isSelected={includePendingInAuto} onChange={setIncludePendingInAuto}>
                Deduct pending authorizations in auto mode
              </Switch>
            </div>
          )}
        </div>

        <Select
          label="Unused period policy"
          options={CARRY_OPTIONS}
          value={carryPolicy}
          onChange={id => setCarryPolicy(id as AllowanceCarryPolicy)}
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <MultiSelect
            label="Eligible accounts (optional)"
            options={eligibleAccountOptions}
            value={eligibleAccountIds}
            onChange={setEligibleAccountIds}
            placeholder="Funding account(s)"
          />
          <MultiSelect
            label="Eligible categories (optional)"
            options={categoryFilterOptions}
            value={eligibleCategories}
            onChange={setEligibleCategories}
            placeholder={category || 'Primary category'}
          />
        </div>

        <div className="rounded-[var(--radius-md)] border border-line bg-inset/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="type-body-strong text-ink">Effective-dated seasonal overrides</p>
              <p className="type-caption text-muted">Optional temporary weekly amounts for holidays or travel.</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              icon="add-01"
              onPress={() =>
                setSeasonalRows(prev => [
                  ...prev,
                  { id: `seas-${Date.now()}-${prev.length}`, fromDate: startDate, toDate: startDate, amount: '', label: '' },
                ])
              }
            >
              Add range
            </Button>
          </div>
          {seasonalRows.length > 0 && (
            <div className="mt-3 space-y-2">
              {seasonalRows.map((row, idx) => (
                <div key={row.id} className="grid grid-cols-12 items-end gap-2">
                  <div className="col-span-4">
                    <DateInput
                      label="From"
                      value={row.fromDate}
                      onChange={v => setSeasonalRows(prev => prev.map((r, i) => (i === idx ? { ...r, fromDate: v } : r)))}
                    />
                  </div>
                  <div className="col-span-4">
                    <DateInput
                      label="To"
                      value={row.toDate}
                      onChange={v => setSeasonalRows(prev => prev.map((r, i) => (i === idx ? { ...r, toDate: v } : r)))}
                    />
                  </div>
                  <div className="col-span-3">
                    <TextInput
                      label="Amount"
                      inputMode="decimal"
                      value={row.amount}
                      onChange={v => setSeasonalRows(prev => prev.map((r, i) => (i === idx ? { ...r, amount: v } : r)))}
                    />
                  </div>
                  <div className="col-span-1 pb-1">
                    <IconButton
                      icon="delete-02"
                      label="Remove seasonal rule"
                      onPress={() => setSeasonalRows(prev => prev.filter((_, i) => i !== idx))}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {previewSeries && monthTotals && (
          <div className="rounded-[var(--radius-md)] border border-line bg-inset p-3 space-y-2" aria-label="Allowance schedule preview">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="type-caption font-medium text-ink">
                This month ({monthTotals.occurrenceCount}×):{' '}
                <Amount value={monthTotals.exactTotal} currency={currency} />
              </span>
              <Badge tone="neutral">
                Monthly average: <Amount value={monthlyEquivalent(previewSeries)} currency={currency} />
              </Badge>
            </div>
            {upcomingPreview.length > 0 && (
              <p className="type-caption text-muted">
                Next dates:{' '}
                {upcomingPreview.map(o => `${shortDay(o.date)} (${formatCurrency(o.amount, currency)})`).join(' · ')}
              </p>
            )}
          </div>
        )}

        {error && <p role="alert" className="type-caption text-money-out">{error}</p>}
      </form>
    </SidePanel>
  );
};

export default SpendingAllowanceModal;
