import React, { useMemo, useState } from 'react';
import type { Account, EnableBankingConnection, Transaction } from '../../types';
import { usePreferencesContext } from '../../contexts/DomainProviders';
import { useScheduleContext } from '../../contexts/FinancialDataContext';
import { dataQualityIssues, type DataIssue } from '../../utils/dataQuality';
import { Button } from '../ui/Actions';

const EMPTY: string[] = [];

/**
 * AT-802: structural problems in your data, on All accounts. Read-only: each one says what to look at; nothing is
 * changed for you, and bank balances are never compared with Crystal's. Dismissing is saved and can be undone.
 */
const DataChecks: React.FC<{ accounts: Account[]; transactions: Transaction[]; connections?: EnableBankingConnection[]; onOpen: (id: string) => void }> = ({ accounts, transactions, connections, onOpen }) => {
  const { preferences, setPreferences } = usePreferencesContext();
  const { recurringTransactions, billsAndPayments } = useScheduleContext();
  const [showDismissed, setShowDismissed] = useState(false);
  const dismissed = preferences.dismissedDataIssues ?? EMPTY;

  const issues = useMemo(
    () => dataQualityIssues({ accounts, transactions, recurringTransactions, billsAndPayments, enableBankingConnections: connections }, new Date(), preferences.conversionRates),
    [accounts, transactions, recurringTransactions, billsAndPayments, connections, preferences.conversionRates],
  );
  const openIssues = issues.filter(issue => !dismissed.includes(issue.id));
  const dismissedIssues = issues.filter(issue => dismissed.includes(issue.id));
  if (issues.length === 0) return null;

  const setDismissed = (issue: DataIssue, isDismissed: boolean) =>
    setPreferences(prev => {
      const current = prev.dismissedDataIssues ?? [];
      // Ids no longer produced are dropped, so the list doesn't grow forever.
      const live = current.filter(id => issues.some(item => item.id === id) && id !== issue.id);
      return { ...prev, dismissedDataIssues: isDismissed ? [...live, issue.id] : live };
    });

  const row = (issue: DataIssue, isDismissed: boolean) => (
    <li key={issue.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="type-body-strong text-ink">{issue.title}</p>
        <p className="type-caption text-muted">{issue.detail}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        {issue.accountId && <Button variant="secondary" size="sm" onPress={() => onOpen(issue.accountId!)}>Open account</Button>}
        <Button variant="ghost" size="sm" onPress={() => setDismissed(issue, !isDismissed)}>{isDismissed ? 'Reopen' : 'Dismiss'}</Button>
      </div>
    </li>
  );

  return (
    <section aria-label="Data checks" className="col-span-12 surface-card rounded-[var(--radius-xl)] p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-2 pb-3">
        <div>
          <h2 className="type-card-title text-ink">Data checks</h2>
          <p className="type-caption text-muted">Gaps and broken links that can make totals or plans incomplete. Nothing is changed for you.</p>
        </div>
        {dismissedIssues.length > 0 && (
          <Button variant="ghost" size="sm" onPress={() => setShowDismissed(value => !value)}>
            {showDismissed ? 'Hide dismissed' : `Show dismissed (${dismissedIssues.length})`}
          </Button>
        )}
      </header>
      {openIssues.length === 0 && !showDismissed && <p className="px-2 pt-3 type-caption text-muted">Nothing to look at.</p>}
      <ul className="divide-y divide-line px-2">
        {openIssues.map(issue => row(issue, false))}
        {showDismissed && dismissedIssues.map(issue => row(issue, true))}
      </ul>
    </section>
  );
};

export default DataChecks;
