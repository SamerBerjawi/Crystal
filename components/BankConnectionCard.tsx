import React, { useState } from 'react';
import { Account, EnableBankingAccount, EnableBankingConnection } from '../types';
import { BrandMark } from './ServiceCard';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { Menu } from './ui/Menu';
import { Amount } from './ui/Money';
import { Banner } from './ui/States';
import { accountKindLabel, accountSyncLine, balanceTypeLabel, getBankCoverageNote } from '../utils/bankCoverage';
import { parseApiError } from '../utils/apiError';
import { countDeleted } from '../utils/deletedSync';
import { describeConsentExpiry, getConsentExpiry } from '../utils/consentExpiry';

const STATUS: Record<EnableBankingConnection['status'], { label: string; tone: 'neutral' | 'attention' | 'positive' | 'negative' }> = {
  disconnected: { label: 'Disconnected', tone: 'neutral' },
  pending: { label: 'Waiting for approval', tone: 'attention' },
  ready: { label: 'Connected', tone: 'positive' },
  requires_update: { label: 'Needs reconnecting', tone: 'negative' },
};

const shortDate = (value: string) => new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });

interface BankConnectionCardProps {
  connection: EnableBankingConnection;
  accounts: Account[];
  onSync: (account?: EnableBankingAccount) => void;
  onReconnect: () => void;
  onDelete: () => void;
  onResetDeleted: () => void;
  onLink: (account: EnableBankingAccount) => void;
}

const BankConnectionCard: React.FC<BankConnectionCardProps> = ({ connection, accounts, onSync, onReconnect, onDelete, onResetDeleted, onLink }) => {
  const [expandedDiagnosticsId, setExpandedDiagnosticsId] = useState<string | null>(null);
  const heldBack = countDeleted(connection);
  const status = STATUS[connection.status] ?? STATUS.disconnected;
  const name = connection.selectedBank || 'Bank';
  const expiry = getConsentExpiry(connection.sessionExpiresAt);
  const daysUntilExpiry = expiry?.daysLeft ?? null;
  const isExpired = expiry?.level === 'expired';
  const isExpiringSoon = !!expiry && !isExpired;
  const coverageNote = getBankCoverageNote(connection.selectedBank, connection.accounts);
  const needsReconnect = connection.status === 'requires_update' || !connection.sessionId || isExpired;
  const maxConsentDays = connection.maximumConsentValidity ? Math.floor(connection.maximumConsentValidity / 86400) : null;
  const facts = [
    connection.lastSyncedAt ? `Synced ${shortDate(connection.lastSyncedAt)}` : 'Never synced',
    connection.sessionExpiresAt && (isExpired ? `Access expired ${shortDate(connection.sessionExpiresAt)}` : `Access ends ${shortDate(connection.sessionExpiresAt)}`),
    maxConsentDays && `${maxConsentDays}d consent`,
    connection.psuType === 'business' && 'Business',
  ].filter(Boolean);

  return (
    <article className="surface-card min-w-0 rounded-[var(--radius-xl)] p-5">
      <header className="flex flex-wrap items-center gap-3">
        <BrandMark name={name} logoUrl={connection.bankLogoUrl} />
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="type-body-strong truncate text-ink">{name}</h3>
            <Badge tone={isExpired ? 'negative' : status.tone}>{isExpired ? 'Consent expired' : status.label}</Badge>
            {isExpiringSoon && <Badge tone="attention">Expires in {daysUntilExpiry}d</Badge>}
          </div>
          <p className="type-caption mt-0.5 text-muted">{facts.join(' · ')}</p>
        </div>
        <div className="flex items-center gap-2">
          {(needsReconnect || isExpiringSoon) && <Button size="sm" variant={needsReconnect ? 'primary' : 'secondary'} onPress={onReconnect}>{isExpiringSoon && !needsReconnect ? 'Renew access' : 'Reconnect'}</Button>}
          <Button size="sm" variant="secondary" icon="sync" onPress={() => onSync()}>Sync all</Button>
          <Menu
            title={name}
            trigger={<IconButton icon="more_horiz" label={`More for ${name}`} />}
            items={[
              ...(heldBack > 0 ? [{ id: 'reset-deleted', label: `Reset deleted transactions (${heldBack})`, icon: 'refresh', onAction: onResetDeleted }] : []),
              { id: 'delete', label: 'Delete connection', icon: 'delete', isDestructive: true, onAction: onDelete },
            ]}
          />
        </div>
      </header>

      {expiry && (
        <Banner tone={isExpired || expiry.level === 'last-day' ? 'error' : 'attention'} className="mt-4" actionLabel={isExpired ? 'Reconnect' : 'Renew access'} onAction={onReconnect}>
          {describeConsentExpiry(name, expiry)}
        </Banner>
      )}
      {coverageNote && connection.status === 'ready' && <Banner tone="info" className="mt-4">{coverageNote}</Banner>}
      {connection.lastError && <Banner tone="error" className="mt-4">The last sync failed: {parseApiError(new Error(connection.lastError)).message.slice(0, 200)}</Banner>}

      {connection.accounts.length === 0 ? (
        <p className="type-body mt-4 text-muted">No accounts yet. Sync to fetch them from your bank.</p>
      ) : (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {connection.accounts.map(account => {
            const linked = accounts.find(item => item.id === account.linkedAccountId);
            const lastFour = account.accountNumber?.slice(-4);
            const isExpanded = expandedDiagnosticsId === account.id;
            const showBookedAvailable = account.bookedBalance !== undefined && account.availableBalance !== undefined && account.bookedBalance !== account.availableBalance;
            const typeLabel = balanceTypeLabel(account.balanceType);
            return (
              <li key={account.id} className="py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="type-body truncate text-ink">{account.name}{lastFour ? ` ·· ${lastFour}` : ''}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {accountKindLabel(account.cashAccountType) && <Badge tone="neutral">{accountKindLabel(account.cashAccountType)}</Badge>}
                      {linked
                        ? <p className="type-caption truncate text-muted">Linked to {linked.name}</p>
                        : <Badge tone="attention">Not linked</Badge>}
                      {account.syncPending && <Badge tone="neutral">Pending on</Badge>}
                    </div>
                    {linked && <p className={`type-caption mt-0.5 ${account.lastResult?.error || account.lastResult?.balanceError ? 'text-money-out' : 'text-muted'}`}>{accountSyncLine(account)}</p>}
                    {showBookedAvailable && (
                      <p className="type-caption mt-0.5 text-muted">
                        Booked <Amount value={account.bookedBalance!} currency={account.currency} /> · Available <Amount value={account.availableBalance!} currency={account.currency} />
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <Amount value={account.balance} currency={account.currency} className="type-figure-row text-ink" />
                    {typeLabel && <p className="type-caption text-muted">{typeLabel}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onPress={() => setExpandedDiagnosticsId(isExpanded ? null : account.id)}>
                      {isExpanded ? 'Hide info' : 'Details'}
                    </Button>
                    <Button size="sm" variant={linked ? 'ghost' : 'primary'} onPress={() => onLink(account)}>{linked ? 'Edit link' : 'Link'}</Button>
                    {account.lastResult?.error
                      ? <Button size="sm" variant="secondary" icon="sync" onPress={() => onSync(account)}>Retry</Button>
                      : <IconButton icon="sync" label={`Sync ${account.name}`} onPress={() => onSync(account)} />}
                  </div>
                </div>
                {isExpanded && (
                  <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-[var(--radius-md)] border border-line bg-surface-subtle p-3 text-xs sm:grid-cols-2">
                    <div><dt className="text-muted">Balance type</dt><dd className="text-ink">{account.balanceType ? `${typeLabel} (${account.balanceType})` : 'Not reported'}</dd></div>
                    <div><dt className="text-muted">Bank updated</dt><dd className="text-ink">{account.balanceUpdatedAt ? account.balanceUpdatedAt.slice(0, 19).replace('T', ' ') : 'Not reported'}</dd></div>
                    <div><dt className="text-muted">Booked / Available</dt><dd className="text-ink">{account.bookedBalance !== undefined ? `${account.bookedBalance.toFixed(2)} ${account.currency}` : '—'} / {account.availableBalance !== undefined ? `${account.availableBalance.toFixed(2)} ${account.currency}` : '—'}</dd></div>
                    <div><dt className="text-muted">Pending authorizations</dt><dd className="text-ink">{account.syncPending ? 'Enabled (opt-in)' : 'Disabled'}</dd></div>
                    <div><dt className="text-muted">Required PSU headers</dt><dd className="text-ink">{connection.requiredPsuHeaders?.length ? connection.requiredPsuHeaders.join(', ') : 'Default (IP + User-Agent)'}</dd></div>
                    <div><dt className="text-muted">Session cached at</dt><dd className="text-ink">{connection.lastSessionFetchAt ? connection.lastSessionFetchAt.slice(0, 19).replace('T', ' ') : 'Not fetched yet'}</dd></div>
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
};

export default BankConnectionCard;
