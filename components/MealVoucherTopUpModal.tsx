import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Account, Category, MealVoucherTopUpConfig, Transaction } from '../types';
import { toLocalISOString } from '../utils';
import {
  buildVoucherTopUpTransaction,
  computeVoucherTopUpTotal,
  defaultVoucherConfig,
  formatVoucherTopUpDescription,
} from '../utils/mealVoucher';
import { parseAmountInput } from '../utils/scheduleModel';
import { Button } from './ui/Actions';
import { AmountInput, Checkbox, DateInput, TextInput } from './ui/Fields';
import { Amount } from './ui/Money';
import { Dialog } from './ui/Overlays';
import { Select } from './ui/Pickers';

interface MealVoucherTopUpModalProps {
  isOpen: boolean;
  account: Account;
  incomeCategories: Category[];
  onClose: () => void;
  onConfirm: (tx: Omit<Transaction, 'id'>, savedConfig?: MealVoucherTopUpConfig) => void;
}

const flattenCategoryNames = (categories: readonly Category[]): string[] => {
  const names: string[] = [];
  for (const cat of categories) {
    if (cat.name && !names.includes(cat.name)) names.push(cat.name);
    if (cat.subCategories?.length) {
      for (const sub of cat.subCategories) {
        if (sub.name && !names.includes(sub.name)) names.push(sub.name);
      }
    }
  }
  return names;
};

const MealVoucherTopUpModal: React.FC<MealVoucherTopUpModalProps> = ({
  isOpen,
  account,
  incomeCategories,
  onClose,
  onConfirm,
}) => {
  const categoryNames = useMemo(() => {
    const names = flattenCategoryNames(incomeCategories);
    const savedCat = account.mealVoucherConfig?.category;
    if (savedCat && !names.includes(savedCat)) return [savedCat, ...names];
    return names.length > 0 ? names : ['Meal Vouchers'];
  }, [account.mealVoucherConfig?.category, incomeCategories]);

  const [voucherValueInput, setVoucherValueInput] = useState('8');
  const [countInput, setCountInput] = useState('20');
  const [date, setDate] = useState(() => toLocalISOString(new Date()));
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [notes, setNotes] = useState('');
  const [saveDefaults, setSaveDefaults] = useState(true);

  useEffect(() => {
    if (!isOpen) return;
    const defaults = defaultVoucherConfig(account, categoryNames);
    setVoucherValueInput(String(defaults.voucherValue));
    setCountInput(String(defaults.vouchersPerMonth));
    setDate(toLocalISOString(new Date()));
    setMerchant(defaults.merchant ?? '');
    setCategory(defaults.category ?? categoryNames[0] ?? 'Meal Vouchers');
    setDescription(formatVoucherTopUpDescription(defaults.voucherValue, defaults.vouchersPerMonth, account.currency));
    setDescriptionTouched(false);
    setNotes(defaults.notes ?? '');
    setSaveDefaults(!account.mealVoucherConfig);
  }, [account, categoryNames, isOpen]);

  const voucherValue = parseAmountInput(voucherValueInput);
  const count = Math.floor(Number(countInput.replace(/[^\d]/g, '')) || 0);
  const total = computeVoucherTopUpTotal(voucherValue, count);
  const autoDescription = voucherValue > 0 && count > 0
    ? formatVoucherTopUpDescription(voucherValue, count, account.currency)
    : '';

  useEffect(() => {
    if (!descriptionTouched && autoDescription) {
      setDescription(autoDescription);
    }
  }, [autoDescription, descriptionTouched]);

  const isValid = voucherValue > 0 && count > 0 && Boolean(date);

  const handleSubmit = () => {
    if (!isValid) {
      toast.error('Enter a valid voucher value, count, and date.');
      return;
    }
    const tx = buildVoucherTopUpTransaction(account, {
      voucherValue,
      count,
      date,
      merchant,
      category,
      description,
      notes,
    });
    const nextConfig: MealVoucherTopUpConfig | undefined = saveDefaults
      ? {
          merchant: merchant.trim() || undefined,
          voucherValue,
          vouchersPerMonth: count,
          category: category.trim() || undefined,
          notes: notes.trim() || undefined,
        }
      : undefined;
    onConfirm(tx, nextConfig);
    onClose();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={account.mealVoucherConfig ? `Top up ${account.name}` : `Set up ${account.name} top-up`}
      description="Values are prefilled from your saved defaults and can be adjusted before saving."
      footer={close => (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button icon="add-circle" isDisabled={!isValid} onPress={handleSubmit}>
            Add top-up
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <AmountInput
            label="Voucher value"
            currency={account.currency}
            value={voucherValueInput}
            onChange={setVoucherValueInput}
          />
          <TextInput
            label="Number of vouchers"
            inputMode="numeric"
            value={countInput}
            onChange={val => setCountInput(val.replace(/[^\d]/g, ''))}
            placeholder="22"
          />
        </div>

        <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-line bg-surface-subtle px-4 py-3">
          <div>
            <p className="type-caption text-muted">Top-up total</p>
            {autoDescription && <p className="type-caption text-muted">{autoDescription}</p>}
          </div>
          <Amount value={total} currency={account.currency} className="type-figure-row text-money-in" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DateInput label="Date" value={date} onChange={setDate} />
          <TextInput label="Merchant" value={merchant} onChange={setMerchant} placeholder="Pluxee" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label="Category"
            options={categoryNames.map(name => ({ id: name, label: name }))}
            value={category}
            onChange={id => setCategory(id)}
          />
          <TextInput
            label="Description"
            value={description}
            onChange={val => {
              setDescriptionTouched(true);
              setDescription(val);
            }}
            placeholder={autoDescription || '€8 x 22 vouchers'}
          />
        </div>

        <TextInput label="Notes (optional)" value={notes} onChange={setNotes} placeholder="Monthly meal vouchers" />

        <Checkbox isSelected={saveDefaults} onChange={setSaveDefaults}>
          Save these details as my default for next time
        </Checkbox>
      </div>
    </Dialog>
  );
};

export default MealVoucherTopUpModal;
