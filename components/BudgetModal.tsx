import React, { useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Budget, Category } from '../types';
import { formatCurrency, getMainCurrency, round2 } from '../utils';
import { parseAmount } from '../utils/budgetModel';
import { Button } from './ui/Actions';
import { AmountInput, Switch, TextInput } from './ui/Fields';
import { Amount, PrivacyContext } from './ui/Money';
import { Dialog } from './ui/Overlays';
import { Combobox, type PickerOption } from './ui/Pickers';
import SegmentedControl from './ui/SegmentedControl';

interface BudgetModalProps {
  onClose: () => void;
  onSave: (budget: Omit<Budget, 'id'> & { id?: string }) => void;
  budgetToEdit?: Budget | null;
  /** Shown as a Delete button when editing; the caller is responsible for confirming. */
  onDelete?: () => void;
  categoryNameToCreate?: string;
  existingBudgets: Budget[];
  expenseCategories: Category[];
  historyByCategory?: Map<string, { label: string; spent: number }[]>;
}

const WEEKS_IN_MONTH = 4.33;
const DAYS_IN_MONTH = 30;
const CLASSIFICATION_OPTIONS = [
  { id: 'unset', label: 'Unspecified' },
  { id: 'essential', label: 'Essential' },
  { id: 'discretionary', label: 'Discretionary' },
];
const MONTH_LABELS = Array.from({ length: 12 }, (_, idx) => ({
  key: String(idx + 1),
  label: new Date(2026, idx, 1).toLocaleString('default', { month: 'short' }),
}));

const BudgetModal: React.FC<BudgetModalProps> = ({ onClose, onSave, budgetToEdit, onDelete, categoryNameToCreate, existingBudgets, expenseCategories, historyByCategory }) => {
  const isEditing = !!budgetToEdit;
  const startCategory = budgetToEdit?.categoryName ?? categoryNameToCreate ?? '';
  const startAmount = budgetToEdit ? String(budgetToEdit.amount) : '';
  const startClassification = budgetToEdit?.classification ?? 'unset';
  const startRollover = !!budgetToEdit?.rollover;
  const startSeasonal = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(budgetToEdit?.seasonalAmounts ?? {})) {
      if (Number.isFinite(v) && v >= 0) out[k] = String(v);
    }
    return out;
  }, [budgetToEdit]);

  const [categoryName, setCategoryName] = useState(startCategory);
  const [amount, setAmount] = useState(startAmount);
  const [classification, setClassification] = useState<'unset' | 'essential' | 'discretionary'>(startClassification);
  const [rollover, setRollover] = useState(startRollover);
  const [seasonalInputs, setSeasonalInputs] = useState<Record<string, string>>(startSeasonal);
  const [showSeasonal, setShowSeasonal] = useState(Object.keys(startSeasonal).length > 0);

  const options = useMemo<PickerOption[]>(() => expenseCategories
    .filter(category => category.name === startCategory || !existingBudgets.some(budget => budget.categoryName === category.name))
    .map(category => ({ id: category.name, label: category.name, icon: category.icon })), [expenseCategories, existingBudgets, startCategory]);

  const currency = budgetToEdit?.currency || getMainCurrency();
  const cap = parseAmount(amount);
  const isValid = !isNaN(cap) && cap > 0;

  const isDirty =
    categoryName !== startCategory ||
    amount !== startAmount ||
    classification !== startClassification ||
    rollover !== startRollover ||
    JSON.stringify(seasonalInputs) !== JSON.stringify(startSeasonal);

  const handleSave = () => {
    if (!categoryName) {
      toast.error('Choose a category');
      return;
    }
    if (!isValid) {
      toast.error('Enter an amount');
      return;
    }
    const seasonalAmounts: Record<string, number> = {};
    for (const { key, label } of MONTH_LABELS) {
      const raw = (seasonalInputs[key] ?? '').trim();
      if (!raw) continue;
      const parsed = parseAmount(raw);
      if (isNaN(parsed) || parsed < 0) {
        toast.error(`Enter a valid amount for ${label}`);
        return;
      }
      seasonalAmounts[key] = round2(parsed);
    }
    const matchedCategory = expenseCategories.find(c => c.name === categoryName);
    onSave({
      id: budgetToEdit?.id,
      categoryId: matchedCategory?.id ?? budgetToEdit?.categoryId,
      categoryName,
      amount: cap,
      period: 'monthly',
      currency,
      classification: classification === 'unset' ? undefined : classification,
      rollover: rollover ? true : undefined,
      seasonalAmounts: Object.keys(seasonalAmounts).length ? seasonalAmounts : undefined,
    });
    onClose();
  };

  const isPrivate = useContext(PrivacyContext);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={isEditing ? `Edit ${budgetToEdit.categoryName}` : 'Set a budget'}
      isDirty={isDirty}
      footer={close => (
        <div className="flex items-center justify-between gap-2">
          {isEditing && onDelete ? <Button variant="ghost" className="text-money-out" onPress={onDelete}>Delete</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="ghost" onPress={close}>Cancel</Button>
            <Button onPress={handleSave}>{isEditing ? 'Save changes' : 'Set budget'}</Button>
          </div>
        </div>
      )}
    >
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); handleSave(); }}>
        <Combobox label="Category" options={options} value={categoryName || null} onChange={id => setCategoryName(id ?? '')} placeholder="Search categories" />
        <AmountInput
          label="Monthly budget"
          currency={currency}
          value={amount}
          onChange={setAmount}
          help={isValid ? (isPrivate ? 'About ••• a day, or ••• a week.' : `About ${formatCurrency(cap / DAYS_IN_MONTH, currency)} a day, or ${formatCurrency(cap / WEEKS_IN_MONTH, currency)} a week.`) : undefined}
        />
        <div>
          <span className="type-label mb-1.5 block text-ink">Category priority</span>
          <SegmentedControl
            items={CLASSIFICATION_OPTIONS}
            activeId={classification}
            onChange={id => setClassification(id as 'unset' | 'essential' | 'discretionary')}
          />
        </div>
        <Switch isSelected={rollover} onChange={setRollover}>
          Roll over unused or overspent balance each month
        </Switch>
        <div className="rounded-[var(--radius-md)] border border-line bg-inset/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="type-body-strong text-ink">Seasonal monthly limits</p>
              <p className="type-caption text-muted">Override specific months without changing your base cap.</p>
            </div>
            <Button size="sm" variant="ghost" onPress={() => setShowSeasonal(prev => !prev)}>
              {showSeasonal ? 'Hide' : 'Customize'}
            </Button>
          </div>
          {showSeasonal && (
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {MONTH_LABELS.map(m => (
                <TextInput
                  key={m.key}
                  label={m.label}
                  inputMode="decimal"
                  placeholder={amount || 'Base'}
                  value={seasonalInputs[m.key] ?? ''}
                  onChange={val => setSeasonalInputs(prev => ({ ...prev, [m.key]: val }))}
                />
              ))}
            </div>
          )}
        </div>
        {categoryName && historyByCategory?.get(categoryName) && (
          <div className="rounded-[var(--radius-md)] border border-line bg-inset p-3">
            <p className="type-caption font-medium text-muted">Past 3 months in {categoryName}</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {historyByCategory.get(categoryName)!.map(entry => (
                <div key={entry.label} className="rounded-[var(--radius-sm)] bg-surface px-2.5 py-1.5">
                  <span className="type-caption block text-muted">{entry.label}</span>
                  <span className="type-figure-row text-ink"><Amount value={entry.spent} currency={getMainCurrency()} /></span>
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
};

export default BudgetModal;
