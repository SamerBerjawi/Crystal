import React, { useMemo, useState } from 'react';
import { Account, AssetClosureDetails } from '../types';
import { currencySign, toLocalISOString } from '../utils';
import { sortAccountsByType } from '../utils/accountsModel';
import { loansForAsset } from '../utils/accountLinks';
import { parseAmountInput } from '../utils/scheduleModel';
import { Button } from './ui/Actions';
import { AmountInput, DateInput, Textarea } from './ui/Fields';
import { Dialog } from './ui/Overlays';
import { Select } from './ui/Pickers';

const CLOSURE_TYPES: { id: AssetClosureDetails['closureType']; label: string }[] = [
  { id: 'Sold', label: 'Sold' },
  { id: 'Returned', label: 'Returned' },
  { id: 'Gifted', label: 'Given away' },
  { id: 'Retired', label: 'Retired' },
  { id: 'Written Off', label: 'Written off' },
];

interface CloseAssetModalProps {
  onClose: () => void;
  account: Account;
  accounts: Account[];
  onConfirm: (details: AssetClosureDetails) => void;
}

const CloseAssetModal: React.FC<CloseAssetModalProps> = ({ onClose, account, accounts, onConfirm }) => {
  const [closureType, setClosureType] = useState<AssetClosureDetails['closureType']>('Sold');
  const [date, setDate] = useState(toLocalISOString(new Date()));
  const [value, setValue] = useState(account.balance.toString());
  const [incomeAccountId, setIncomeAccountId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [fees, setFees] = useState('');
  const loans = useMemo(() => loansForAsset(account, accounts).filter(loan => loan.status !== 'closed'), [account, accounts]);

  const isSold = closureType === 'Sold';
  const accountOptions = useMemo(
    () => sortAccountsByType(accounts.filter(item => item.type === 'Checking' || item.type === 'Savings')).map(item => ({
      id: item.id,
      label: item.name,
      group: item.type,
    })),
    [accounts]
  );

  const confirm = () => {
    onConfirm({
      closureType,
      date,
      value: parseAmountInput(value) || 0,
      incomeAccountId: isSold && incomeAccountId ? incomeAccountId : undefined,
      notes,
      ...(isSold && parseAmountInput(fees) > 0 ? { fees: parseAmountInput(fees) } : {}),
    });
    onClose();
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={`Close ${account.name}?`}
      isDirty={!!notes}
      footer={close => (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="ghost" onPress={close}>Cancel</Button>
          <Button variant="destructive" onPress={confirm}>Close asset</Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <Select label="What happened" options={CLOSURE_TYPES} value={closureType} onChange={id => setClosureType(id as AssetClosureDetails['closureType'])} />
        <AmountInput label={isSold ? 'Sold for' : 'Final value'} currency={currencySign(account.currency)} value={value} onChange={setValue} />
        <DateInput label="Date" value={date} onChange={setDate} isRequired />
        {isSold && <AmountInput label="Selling costs" help="Optional. Used for the result only; book the payments themselves as transactions." currency={currencySign(account.currency)} value={fees} onChange={setFees} />}
        {isSold && <Select label="Paid into" help="Books the sale money into this account. Leave empty to record it yourself later." options={accountOptions} value={incomeAccountId} onChange={setIncomeAccountId} placeholder="Don't book it now" />}
        {loans.length > 0 && <p className="type-caption text-muted">{loans.map(loan => loan.name).join(', ')} stays open. Record paying it off from the loan when it happens; closing this never settles it.</p>}
        <Textarea label="Notes" help="Optional." placeholder="Buyer or receipt reference" value={notes} onChange={setNotes} />
      </div>
    </Dialog>
  );
};

export default CloseAssetModal;
