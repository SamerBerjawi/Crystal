import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Account, AppPreferences, EnableBankingConnection, EnableBankingLinkPayload, EnableBankingSyncOptions, Page } from '../types';
import { setUrlTab, useUrlTab } from '../hooks/useUrlTab';
import AlertsSettingsPanel from '../components/AlertsSettingsPanel';
import ApiTokensPanel from '../components/ApiTokensPanel';
import AssistantSettingsPanel from '../components/AssistantSettingsPanel';
import EnableBankingCredentialsPanel from '../components/EnableBankingCredentialsPanel';
import EnableBankingIntegrationCard from '../components/EnableBankingIntegrationCard';
import SettingsGroup from '../components/SettingsGroup';
import SettingsSubpageHeader from '../components/SettingsSubpageHeader';
import { Button, IconButton, TextLink } from '../components/ui/Actions';
import { Badge } from '../components/ui/Display';
import { TextInput } from '../components/ui/Fields';
import SegmentedControl from '../components/ui/SegmentedControl';

type IntegrationsTab = 'banks' | 'assistant' | 'alerts' | 'keys';

const TAB_ITEMS: { id: IntegrationsTab; label: string; icon: string }[] = [
  { id: 'banks', label: 'Banks', icon: 'bank' },
  { id: 'assistant', label: 'Assistant', icon: 'sparkles' },
  { id: 'alerts', label: 'Alerts', icon: 'notification-02' },
  { id: 'keys', label: 'API & keys', icon: 'key-01' },
];

const normalizeTab = (raw: string | null): IntegrationsTab => {
  if (raw === 'assistant' || raw === 'alerts' || raw === 'keys') return raw;
  return 'banks';
};

interface IntegrationsProps {
  preferences: AppPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  setCurrentPage: (page: Page) => void;
  enableBankingConnections: EnableBankingConnection[];
  accounts: Account[];
  onCreateConnection: (payload: { applicationId: string; countryCode: string; clientCertificate: string; selectedBank: string; connectionId?: string }) => void;
  onFetchBanks: (payload: { applicationId: string; countryCode: string; clientCertificate: string }) => Promise<
    { id: string; name: string; country?: string; logo?: string; psuTypes?: string[]; maximumConsentValidity?: number }[]
  >;
  onDeleteConnection: (connectionId: string) => void;
  onResetDeletedTransactions: (connectionId: string) => void;
  onLinkAccount: (
    connectionId: string,
    providerAccountId: string,
    payload: EnableBankingLinkPayload
  ) => void;
  onTriggerSync: (connectionId: string, connectionOverride?: EnableBankingConnection, options?: EnableBankingSyncOptions) => void | Promise<void>;
}

/** Explicit Save + Clear controls so pasted keys are never lost or saved silently. */
const ApiKeyField: React.FC<{
  title: string;
  description: string;
  label: string;
  value: string;
  docsUrl: string;
  onCommit: (value: string) => void;
}> = ({ title, description, label, value, docsUrl, onCommit }) => {
  const [draft, setDraft] = useState(value);
  const [isVisible, setVisible] = useState(false);
  useEffect(() => setDraft(value), [value]);

  const trimmedDraft = draft.trim();
  const isDirty = trimmedDraft !== value.trim();

  const save = () => {
    onCommit(trimmedDraft);
    toast.success(trimmedDraft ? `${title} key saved` : `${title} key removed`);
  };

  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="type-body-strong text-ink">{title}</h3>
        <Badge tone={value.trim() ? 'positive' : 'neutral'}>{value.trim() ? 'Set' : 'Not set'}</Badge>
        <TextLink href={docsUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex min-h-6 items-center pointer-coarse:min-h-11 max-md:min-h-11">Get a key</TextLink>
      </div>
      <p className="type-caption mb-2 text-muted">{description}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 basis-56 items-end gap-1">
          <TextInput
            label={label}
            type={isVisible ? 'text' : 'password'}
            autoComplete="off"
            className="min-w-0 flex-1"
            value={draft}
            onChange={setDraft}
          />
          <IconButton icon={isVisible ? 'view-off' : 'view'} label={isVisible ? `Hide ${label}` : `Show ${label}`} onPress={() => setVisible(shown => !shown)} />
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant={isDirty ? 'primary' : 'secondary'} isDisabled={!isDirty} onPress={save}>
            Save
          </Button>
          {isDirty && (
            <Button size="sm" variant="ghost" onPress={() => setDraft(value)}>
              Reset
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

const Integrations: React.FC<IntegrationsProps> = ({
  preferences,
  setPreferences,
  setCurrentPage,
  enableBankingConnections,
  accounts,
  onCreateConnection,
  onFetchBanks,
  onDeleteConnection,
  onResetDeletedTransactions,
  onLinkAccount,
  onTriggerSync,
}) => {
  const activeTab = normalizeTab(useUrlTab());
  const [isConnectOpen, setConnectOpen] = useState(false);
  // Bumped when the saved application changes, so the connect dialog reloads what it knows about it.
  const [credentialsRevision, setCredentialsRevision] = useState(0);
  const connected = useMemo(() => enableBankingConnections.filter(connection => connection.status === 'ready').length, [enableBankingConnections]);
  const linked = useMemo(
    () => enableBankingConnections.reduce((sum, connection) => sum + connection.accounts.filter(account => account.linkedAccountId).length, 0),
    [enableBankingConnections],
  );

  return (
    <div className="space-y-6">
      <SettingsSubpageHeader
        title="Connections"
        setCurrentPage={setCurrentPage}
        stats={enableBankingConnections.length > 0 ? [
          { label: 'Banks connected', icon: 'bank', value: connected, badge: `of ${enableBankingConnections.length}`, badgeTone: 'pine' },
          { label: 'Accounts linked', icon: 'link-01', value: linked },
        ] : undefined}
        actions={activeTab === 'banks' ? <Button icon="add-01" onPress={() => setConnectOpen(true)}>Connect a bank</Button> : undefined}
      />

      <SegmentedControl
        scrollable
        items={TAB_ITEMS}
        activeId={activeTab}
        onChange={id => setUrlTab(id === 'banks' ? null : id)}
      />

      {activeTab === 'banks' && (
        <div className="space-y-8">
          <SettingsGroup id="integrations-credentials" title="Enable Banking" description="The application that signs requests to your banks.">
            <EnableBankingCredentialsPanel onChanged={() => setCredentialsRevision(revision => revision + 1)} />
          </SettingsGroup>

          <SettingsGroup id="integrations-banks" isPlain title="Banks" description="Live balances and transactions through Enable Banking.">
            <EnableBankingIntegrationCard
              connections={enableBankingConnections}
              accounts={accounts}
              credentialsRevision={credentialsRevision}
              isConnectOpen={isConnectOpen}
              onConnectOpenChange={setConnectOpen}
              onCreateConnection={onCreateConnection}
              onFetchBanks={onFetchBanks}
              onDeleteConnection={onDeleteConnection}
              onResetDeletedTransactions={onResetDeletedTransactions}
              onLinkAccount={onLinkAccount}
              onTriggerSync={onTriggerSync}
            />
          </SettingsGroup>
        </div>
      )}

      {activeTab === 'assistant' && (
        <SettingsGroup id="integrations-assistant" title="Assistant" description="Ask questions about your money in plain words.">
          <AssistantSettingsPanel />
        </SettingsGroup>
      )}

      {activeTab === 'alerts' && (
        <SettingsGroup id="integrations-alerts" title="Alerts" description="Messages to your phone about balances, budgets and bills.">
          <AlertsSettingsPanel />
        </SettingsGroup>
      )}

      {activeTab === 'keys' && (
        <div className="space-y-8">
          <SettingsGroup id="integrations-tokens" title="API tokens" description="Read-only access for scripts and AI tools.">
            <ApiTokensPanel />
          </SettingsGroup>

          <SettingsGroup id="integrations-keys" title="Prices and logos">
            <div className="divide-y divide-line">
              <ApiKeyField
                title="Twelve Data"
                description="Live prices and exchange rates."
                label="API key"
                value={preferences.twelveDataApiKey || ''}
                docsUrl="https://twelvedata.com"
                onCommit={value => setPreferences(prev => ({ ...prev, twelveDataApiKey: value }))}
              />
              <ApiKeyField
                title="Brandfetch"
                description="Merchant and bank logos."
                label="Client ID"
                value={preferences.brandfetchClientId || ''}
                docsUrl="https://brandfetch.com/developers"
                onCommit={value => setPreferences(prev => ({ ...prev, brandfetchClientId: value }))}
              />
            </div>
          </SettingsGroup>
        </div>
      )}
    </div>
  );
};

export default Integrations;
