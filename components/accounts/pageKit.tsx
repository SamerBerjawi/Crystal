import { canArchive } from '../../utils/accountsModel';
import { toLocalISOString } from '../../utils';
import React from 'react';
import type { Account, Category, DisplayTransaction, LoanPaymentOverrides, MileageLog, ScheduledPayment, Transaction } from '../../types';
import type { EarlyLoanPaymentItem } from '../../utils/scheduleModel';
import { parseLocalDate } from '../../utils';
import { DetailList, Panel } from '../AccountFrame';
import { Amount } from '../ui/Money';
import { Banner } from '../ui/States';
import type { ShellAction, ShellTab } from './AccountShell';

export interface AccountPanelProps {
  account: Account;
  transactions: Transaction[];
  accountTransactions: { tx: Transaction; parsedDate: Date; convertedAmount: number }[];
  categories: Category[];
  accounts: Account[];
  loanOverrides: LoanPaymentOverrides;
  showBalanceAdjustments: boolean;
  onTransactionClick: (tx: DisplayTransaction) => void;
  onAddTransaction: () => void;
  /** Meal voucher accounts: open the prefilled voucher top-up dialog. */
  onTopUpMealVoucher?: () => void;
  /** AT-404: record a transfer out of this account. */
  onAddTransfer?: (prefill?: { from: string; to: string; amount: number; date: string }) => void;
  /** AT-404: this account's rows waiting in the Queue, and the way there. */
  reviewCount?: number;
  onOpenReview?: () => void;
  onOpenLedger?: () => void;
  onAdjustBalance: () => void;
  onBack: () => void;
  onOpenAccount: (id: string) => void;
  onOpenGoals?: () => void;
  onOpenHolding?: (symbol: string) => void;
  onSaveAccount?: (account: Account) => void;
  onSync?: () => void;
  onUpdateValuation: () => void;
  onCloseAsset: () => void;
  onRevertClosure?: () => void;
  onOverridesChange: (overrides: Record<number, Partial<ScheduledPayment>>) => void;
  onMakePayment: (payment: ScheduledPayment, description: string) => void;
  onRecordEarlyPayments?: (items: EarlyLoanPaymentItem[], paymentDate: string) => void;
  onAddLog: () => void;
  onEditLog: (log?: MileageLog) => void;
  onDeleteLog: (id: string) => void;
  onEditAccount?: () => void;
}

export const day = (value?: string) => (value ? parseLocalDate(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : undefined);
export const shortDay = (value?: string | Date) => {
  if (!value) return '';
  const date = typeof value === 'string' ? parseLocalDate(value) : value;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
export const money = (value: number, account: Pick<Account, 'currency'>, tone?: 'plain' | 'flow' | 'loss') => <Amount value={value} currency={account.currency} tone={tone} />;
export const pct = (value: number, digits = 0) => `${Number.isFinite(value) ? value.toFixed(digits) : '0'}%`;
export const daysUntil = (date: Date, today = new Date()) => Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);

/** AT-406: Archive a closed account at zero, or bring an archived one back. */
const archiveActions = ({ account, onSaveAccount }: AccountPanelProps): ShellAction[] => !onSaveAccount ? [] : [
  ...(canArchive(account) ? [{ id: 'archive', label: 'Archive', icon: 'archive-02', onPress: () => onSaveAccount({ ...account, archivedOn: toLocalISOString(new Date()) }) }] : []),
  ...(account.archivedOn ? [{ id: 'unarchive', label: 'Unarchive', icon: 'archive-02', onPress: () => onSaveAccount({ ...account, archivedOn: undefined }) }] : []),
];

export const commonActions = (props: AccountPanelProps, withAdjust = true): ShellAction[] => [
  ...(props.reviewCount && props.onOpenReview ? [{ id: 'review', label: `Review ${props.reviewCount}`, icon: 'tick-02', onPress: props.onOpenReview }] : []),
  ...(props.onAddTransfer ? [{ id: 'transfer', label: 'Transfer', icon: 'arrow-data-transfer-horizontal', onPress: () => props.onAddTransfer!() }] : []),
  ...(props.onSync ? [{ id: 'sync', label: 'Sync', icon: 'refresh', onPress: props.onSync }] : []),
  ...(props.onEditAccount ? [{ id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onPress: props.onEditAccount }] : []),
  ...(withAdjust ? [{ id: 'adjust', label: 'Adjust balance', icon: 'sliders-horizontal', onPress: props.onAdjustBalance }] : []),
  ...archiveActions(props),
];

export const valuationActions = (props: AccountPanelProps, closeLabel: string): ShellAction[] => {
  const isClosed = props.account.status === 'closed';
  return [
    ...(props.onSync ? [{ id: 'sync', label: 'Sync', icon: 'refresh', onPress: props.onSync }] : []),
    ...(props.onEditAccount ? [{ id: 'edit', label: 'Edit', icon: 'pencil-edit-02', onPress: props.onEditAccount }] : []),
    ...(!isClosed ? [{ id: 'close', label: closeLabel, icon: 'tag-01', onPress: props.onCloseAsset }] : []),
    ...(isClosed && props.onRevertClosure ? [{ id: 'reopen', label: 'Reopen', icon: 'clock-01', onPress: props.onRevertClosure }] : []),
    ...archiveActions(props),
  ];
};

export const addAction = (props: AccountPanelProps, label = 'Add transaction'): ShellAction => ({ id: 'add', label, icon: 'add-01', onPress: props.onAddTransaction });

export const detailsTab = (items: { label: string; value?: React.ReactNode; copy?: string }[], extra?: React.ReactNode): ShellTab => ({
  id: 'details',
  label: 'Details',
  content: (
    <>
      <Panel title="Details"><DetailList items={items} /></Panel>
      {extra}
    </>
  ),
});

export const bankDetails = (account: Account) => [
  { label: 'Bank', value: account.financialInstitution },
  { label: 'Type', value: account.type },
  { label: 'Currency', value: account.currency },
  { label: 'Opened', value: day(account.openingDate) },
  { label: 'Account number', value: account.accountNumber, copy: account.accountNumber },
  { label: 'Routing number', value: account.routingNumber, copy: account.routingNumber },
  { label: 'Website', value: account.website },
  { label: 'Last synced', value: account.balanceLastSyncedAt ? day(account.balanceLastSyncedAt.slice(0, 10)) : undefined },
  ...bankObservationDetails(account),
];

/** Neutral bank report for a linked account (binding decision A): shown as information, never as a difference to fix. */
export const bankObservationDetails = (account: Account) => {
  const seen = account.bankObservation;
  if (!seen && account.balanceSource !== 'enable_banking') return [];
  return [
    { label: 'Balance set by', value: account.balancePolicy === 'manual' ? 'You' : 'Bank sync' },
    ...(seen ? [{ label: 'Bank reported', value: <><Amount value={seen.amount} currency={seen.currency} /> on {day(seen.observedAt.slice(0, 10))}</> }] : []),
  ];
};

export const closureBanner = (account: Account, title: string, accounts: Account[], onOpenAccount: (id: string) => void) => {
  if (account.status !== 'closed' || !account.closureDetails) return undefined;
  const into = account.closureDetails.incomeAccountId ? accounts.find(item => item.id === account.closureDetails!.incomeAccountId) : undefined;
  return (
    <Banner tone="info">
      <strong>{title}</strong> {account.closureDetails.closureType} on {day(account.closureDetails.date)}, at <Amount value={account.closureDetails.value || 0} currency={account.currency} />.
      {into && <> Paid into <button type="button" className="cursor-pointer font-bold underline" onClick={() => onOpenAccount(into.id)}>{into.name}</button>.</>}
      {account.closureDetails.closureType === 'Sold' && account.purchasePrice ? (() => {
        // AT-605: the result against what you paid, less selling costs you entered; costs of owning are not in it.
        const result = (account.closureDetails!.value || 0) - (account.closureDetails!.fees ?? 0) - account.purchasePrice!;
        return <> Result <Amount value={result} currency={account.currency} tone="flow" /> against the <Amount value={account.purchasePrice!} currency={account.currency} /> paid{account.closureDetails!.fees ? ', after selling costs' : ''}.</>;
      })() : null}
      {account.closureDetails.notes && ` ${account.closureDetails.notes}`}
    </Banner>
  );
};

/** Two columns on wide screens, one on phones. */
export const Grid2: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={`grid gap-4 lg:grid-cols-2 ${className ?? ''}`}>{children}</div>
);
