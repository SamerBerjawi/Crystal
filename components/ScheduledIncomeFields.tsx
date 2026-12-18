import type { ScheduledIncomeDetails, ScheduledIncomeKind } from '../types';
import { Switch } from './ui/Fields';
import { Select } from './ui/Pickers';

export const INCOME_LABELS: Record<ScheduledIncomeKind, string> = {
  salary: 'Salary',
  bonus: 'Bonus',
  'holiday-pay': 'Holiday pay',
  'additional-salary': 'Additional annual salary',
  benefit: 'Benefit',
  reimbursement: 'Reimbursement',
  rent: 'Rent',
  refund: 'Refund',
  dividend: 'Dividend',
  'sale-proceeds': 'Planned sale proceeds',
  'credited-interest': 'Credited interest',
};

const incomeOptions = [{ id: 'other', label: 'Unspecified' }, ...Object.entries(INCOME_LABELS).map(([id, label]) => ({ id, label }))];

export default function ScheduledIncomeFields({ value, onChange }: { value?: ScheduledIncomeDetails; onChange: (value: ScheduledIncomeDetails) => void }) {
  return (
    <div className="space-y-3">
      <Select label="Income type" options={incomeOptions} value={value?.kind ?? 'other'}
        onChange={id => onChange({ ...value, kind: id === 'other' ? undefined : id as ScheduledIncomeKind })}
      />
      <Switch isSelected={!!value?.conditional} onChange={conditional => onChange({ ...value, conditional })}>Conditional income</Switch>
    </div>
  );
}
