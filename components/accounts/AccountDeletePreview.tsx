import React, { useMemo } from 'react';
import type { Account } from '../../types';
import { useAccountsContext, useTransactionsContext } from '../../contexts/DomainProviders';
import { useGoalsContext, useScheduleContext } from '../../contexts/FinancialDataContext';
import { accountDeletionImpact } from '../../utils/accountDeletion';
import { Amount } from '../ui/Money';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What deleting this account removes, keeps and unlinks (AT-406). Shown in the delete dialog before you confirm. */
const AccountDeletePreview: React.FC<{ account: Account; bankLinked?: boolean }> = ({ account, bankLinked }) => {
  const { accounts } = useAccountsContext();
  const { transactions } = useTransactionsContext();
  const { recurringTransactions, billsAndPayments } = useScheduleContext();
  const { financialGoals } = useGoalsContext();
  const impact = useMemo(
    () => accountDeletionImpact(account.id, { accounts, transactions, recurringTransactions, billsAndPayments, financialGoals }),
    [account.id, accounts, transactions, recurringTransactions, billsAndPayments, financialGoals],
  );
  const nameOf = (id: string) => accounts.find(a => a.id === id)?.name ?? 'another account';
  const keptOn = [...new Set(impact.keptTransferLegs.map(tx => nameOf(tx.accountId)))];

  const removed = [
    impact.transactions && plural(impact.transactions, 'transaction', 'transactions'),
    impact.schedules && plural(impact.schedules, 'scheduled payment', 'scheduled payments'),
    impact.bills && plural(impact.bills, 'bill', 'bills'),
  ].filter(Boolean) as string[];
  const kept = [
    impact.keptTransferLegs.length > 0 && `${plural(impact.keptTransferLegs.length, 'transfer', 'transfers')} ${impact.keptTransferLegs.length === 1 ? 'stays' : 'stay'} on ${keptOn.join(', ')} as ordinary payments, so those balances don't change`,
    impact.linkedAccounts.length > 0 && `${impact.linkedAccounts.map(a => a.name).join(', ')} will no longer be linked to it`,
    impact.goals.length > 0 && `${impact.goals.map(g => g.name).join(', ')} will no longer use it`,
    bankLinked && 'its bank link is released; the bank connection itself stays',
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-3 type-body text-muted">
      <p>This removes the account. For a few seconds afterwards you can undo it from the message that appears.</p>
      <div className="rounded-[var(--radius-lg)] bg-inset p-3 space-y-2">
        <p className="flex items-center justify-between gap-3 text-ink">
          <span>Balance leaving your totals</span>
          <Amount value={account.balance} currency={account.currency} />
        </p>
        <p><span className="text-ink">Removed with it:</span> {removed.length ? removed.join(', ') : 'nothing else'}.</p>
        {kept.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {kept.map(line => <li key={line}>{line[0].toUpperCase() + line.slice(1)}.</li>)}
          </ul>
        )}
      </div>
      <p>To keep its history instead, close the account.</p>
    </div>
  );
};

export default AccountDeletePreview;
