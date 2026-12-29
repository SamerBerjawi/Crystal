import type { Page } from '../types';

export interface SettingEntry {
  id: string;
  label: string;
  page: Page;
  /** Where it lives, shown under the label. */
  where: string;
  /** Optional sub-tab query parameter for tabbed Settings pages. */
  tab?: string;
  /** The element to scroll to on that page. */
  anchor?: string;
}

const preference = (id: string, label: string, anchor: string): SettingEntry => ({ id, label, page: 'Preferences', where: 'Preferences', anchor });

export const SETTINGS_INDEX: SettingEntry[] = [
  { id: 'name', label: 'Name', page: 'Personal Info', where: 'Profile', anchor: 'profile-details' },
  { id: 'picture', label: 'Profile picture', page: 'Personal Info', where: 'Profile', anchor: 'profile-details' },
  { id: 'phone', label: 'Phone number', page: 'Personal Info', where: 'Profile', anchor: 'profile-details' },
  { id: 'city', label: 'Default city', page: 'Personal Info', where: 'Profile', anchor: 'profile-details' },
  { id: 'address', label: 'Address', page: 'Personal Info', where: 'Profile', anchor: 'profile-details' },
  { id: 'password', label: 'Change password', page: 'Personal Info', where: 'Profile', anchor: 'profile-security' },
  { id: 'pin', label: 'PIN lock', page: 'Personal Info', where: 'Profile', anchor: 'profile-security' },
  { id: 'auto-lock', label: 'Auto-lock', page: 'Personal Info', where: 'Profile', anchor: 'profile-security' },
  { id: 'sessions', label: 'Active sessions', page: 'Personal Info', where: 'Profile › Security', anchor: 'profile-security' },
  preference('theme', 'Theme', 'preferences-appearance'),
  preference('background-glow', 'Background glow', 'preferences-appearance'),
  preference('accent', 'Accent colour', 'preferences-appearance'),
  preference('typeface', 'Typeface', 'preferences-appearance'),
  preference('currency', 'Main currency', 'preferences-region'),
  preference('country', 'Country', 'preferences-region'),
  preference('timezone', 'Timezone', 'preferences-region'),
  preference('rates', 'Exchange rates', 'preferences-rates'),
  preference('date-format', 'Date format', 'preferences-calendar'),
  preference('number-format', 'Number format', 'preferences-calendar'),
  preference('fiscal-year', 'Financial year start', 'preferences-calendar'),
  preference('default-period', 'Default Overview period', 'preferences-defaults'),
  preference('forecast-horizon', 'Default forecast length', 'preferences-defaults'),
  preference('account-order', 'Default account order', 'preferences-defaults'),
  preference('quick-budget', 'Quick budget lookback', 'preferences-defaults'),
  preference('transfers', 'Leave transfers out of charts', 'preferences-calculations'),
  preference('adjustments', 'Show balance adjustments', 'preferences-calculations'),
  preference('privacy', 'Hide balances at startup', 'preferences-calculations'),
  preference('app-updates', 'Install app and updates', 'preferences-app'),
  { id: 'eb-credentials', label: 'Enable Banking credentials & callback URL', page: 'Integrations', where: 'Connections › Banks', anchor: 'integrations-credentials' },
  { id: 'banks', label: 'Bank connections', page: 'Integrations', where: 'Connections › Banks', anchor: 'integrations-banks' },
  { id: 'assistant', label: 'Ask Crystal & MCP servers', page: 'Integrations', where: 'Connections › Assistant', tab: 'assistant', anchor: 'integrations-assistant' },
  { id: 'alerts', label: 'Alerts (ntfy, Gotify, webhook)', page: 'Integrations', where: 'Connections › Alerts', tab: 'alerts', anchor: 'integrations-alerts' },
  { id: 'api-tokens', label: 'API tokens', page: 'Integrations', where: 'Connections › API & keys', tab: 'keys', anchor: 'integrations-tokens' },
  { id: 'twelve-data', label: 'Twelve Data key', page: 'Integrations', where: 'Connections › API & keys', tab: 'keys', anchor: 'integrations-keys' },
  { id: 'brandfetch', label: 'Brandfetch client ID', page: 'Integrations', where: 'Connections › API & keys', tab: 'keys', anchor: 'integrations-keys' },
  { id: 'categories', label: 'Categories', page: 'Categories', where: 'Preferences › Categories' },
  { id: 'tags', label: 'Tags', page: 'Tags', where: 'Preferences › Tags' },
  { id: 'import', label: 'Import CSV data', page: 'Data Management', where: 'Data', anchor: 'data-csv' },
  { id: 'export', label: 'Export CSV data', page: 'Data Management', where: 'Data', anchor: 'data-csv' },
  { id: 'backup', label: 'Back up and restore (JSON)', page: 'Data Management', where: 'Data', anchor: 'data-backup' },
  { id: 'reset', label: 'Erase all data', page: 'Data Management', where: 'Data', anchor: 'data-erase' },
];
