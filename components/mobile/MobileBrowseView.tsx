import React from 'react';
import { APP_VERSION } from '../../version';
import type { Page, Theme, User } from '../../types';
import { useIsDark } from '../../hooks/useIsDark';
import { cn } from '../../lib/utils';
import Icon from '../ui/Icon';
import { Switch } from '../ui/Fields';
import { Spinner } from '../ui/States';

export interface MobileBrowseViewProps {
  user: User;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isPrivacyMode: boolean;
  togglePrivacyMode: () => void;
  isSyncing: boolean;
  onSync: () => void;
  onOpenAssistant?: () => void;
  onNavigate: (page: Page, tab?: string | null) => void;
  onLock?: () => void;
  onLogout: () => void;
}

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h2 className="type-caption mb-2 px-4 uppercase tracking-[0.06em] text-muted">{children}</h2>
);

const GroupCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="surface-card divide-y divide-line overflow-hidden rounded-[var(--radius-xl)]">
    {children}
  </div>
);

interface BrowseRowProps {
  icon: string;
  label: string;
  subtitle?: string;
  iconBg?: string;
  iconClass?: string;
  tone?: 'default' | 'danger';
  trailing?: React.ReactNode;
  onPress?: () => void;
}

const BrowseRow: React.FC<BrowseRowProps> = ({
  icon,
  label,
  subtitle,
  iconBg = 'bg-inset',
  iconClass = 'text-ink',
  tone = 'default',
  trailing,
  onPress,
}) => {
  const content = (
    <>
      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-[10px]', iconBg)}>
        <Icon name={icon} size={18} className={iconClass} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('type-body-strong block truncate', tone === 'danger' ? 'text-money-out' : 'text-ink')}>
          {label}
        </span>
        {subtitle && <span className="type-caption block truncate text-muted">{subtitle}</span>}
      </span>
      {trailing ?? (
        onPress ? <Icon name="chevron_right" size={18} className="shrink-0 text-muted" /> : null
      )}
    </>
  );

  if (!onPress) {
    return (
      <div className="flex min-h-[54px] w-full items-center gap-3.5 px-4 py-2 text-left">
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onPress}
      className="touch-feedback flex min-h-[54px] w-full cursor-pointer items-center gap-3.5 px-4 py-2 text-left transition-colors active:bg-inset"
    >
      {content}
    </button>
  );
};

const THEME_OPTIONS: { id: Theme; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'Auto' },
];

/**
 * Full-screen iOS Health / Settings-style Browse tab for phones (<768px).
 * Replaces the legacy More bottom sheet to eliminate bleed-through and accidental Sign Out taps.
 */
export const MobileBrowseView: React.FC<MobileBrowseViewProps> = ({
  user,
  theme,
  setTheme,
  isPrivacyMode,
  togglePrivacyMode,
  isSyncing,
  onSync,
  onOpenAssistant,
  onNavigate,
  onLock,
  onLogout,
}) => {
  const isDark = useIsDark();
  const initials = `${user.firstName?.[0] ?? ''}${user.lastName?.[0] ?? ''}`.toUpperCase() || 'U';

  return (
    <div className="space-y-6 pb-4">
      {/* Large Title */}
      <div className="px-1">
        <h1 className="text-[1.875rem] font-extrabold leading-[2.25rem] tracking-[-0.02em] text-ink">Browse</h1>
      </div>

      {/* Profile Inset Card */}
      <button
        type="button"
        onClick={() => onNavigate('Personal Info')}
        className="surface-card touch-feedback flex min-h-[68px] w-full cursor-pointer items-center gap-3.5 rounded-[var(--radius-xl)] px-4 py-3 text-left transition-colors active:bg-inset"
      >
        {user.profilePictureUrl ? (
          <img
            src={user.profilePictureUrl}
            alt=""
            className="size-11 shrink-0 rounded-full bg-inset object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="type-body-strong flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
            {initials}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="type-body-strong block truncate text-ink">
            {user.firstName} {user.lastName}
          </span>
          <span className="type-caption block truncate text-muted">{user.email}</span>
        </span>
        <Icon name="chevron_right" size={18} className="shrink-0 text-muted" />
      </button>

      {/* Ask Crystal Highlight Row */}
      {onOpenAssistant && (
        <button
          type="button"
          onClick={onOpenAssistant}
          className="touch-feedback flex min-h-[60px] w-full cursor-pointer items-center gap-3.5 rounded-[var(--radius-xl)] border border-primary/25 bg-primary-soft/65 px-4 py-3 text-left transition-colors active:bg-primary-soft"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
            <Icon name="sparkles" size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="type-body-strong block truncate text-ink">Ask Crystal</span>
            <span className="type-caption block truncate text-muted">
              Questions about spending, accounts &amp; forecast
            </span>
          </span>
          <Icon name="chevron_right" size={18} className="shrink-0 text-primary" />
        </button>
      )}

      {/* Wealth & Insights */}
      <section aria-label="Wealth and Insights">
        <SectionLabel>Wealth &amp; Insights</SectionLabel>
        <GroupCard>
          <BrowseRow
            icon="chart-increase"
            iconBg="bg-blue-soft"
            iconClass="text-blue"
            label="Investments"
            subtitle="Portfolio, holdings & returns"
            onPress={() => onNavigate('Investments')}
          />
          <BrowseRow
            icon="analytics-01"
            iconBg="bg-teal-soft"
            iconClass="text-teal"
            label="Reports"
            subtitle="Cashflow, trends & breakdowns"
            onPress={() => onNavigate('Reports')}
          />
          <BrowseRow
            icon="calendar-03"
            iconBg="bg-amber-soft"
            iconClass="text-attention-text"
            label="Recaps & Wrapped"
            subtitle="Weekly recaps & year in review"
            onPress={() => onNavigate('Weekly Recap')}
          />
          <BrowseRow
            icon="airplane-01"
            iconBg="bg-rose-soft"
            iconClass="text-rose"
            label="Trips"
            subtitle="Travel spending & budgets"
            onPress={() => onNavigate('Trips')}
          />
          <BrowseRow
            icon="invoice-02"
            iconBg="bg-primary-soft"
            iconClass="text-primary"
            label="Documents & Tax"
            subtitle="Invoices, quotes & tax pack"
            onPress={() => onNavigate('Quotes & Invoices')}
          />
        </GroupCard>
      </section>

      {/* Quick Controls */}
      <section aria-label="Quick Controls">
        <SectionLabel>Quick Controls</SectionLabel>
        <GroupCard>
          <BrowseRow
            icon="sync_banks"
            label={isSyncing ? 'Syncing connected banks…' : 'Sync connected banks'}
            trailing={isSyncing ? <Spinner className="size-4 shrink-0 text-primary" /> : <Icon name="chevron_right" size={18} className="shrink-0 text-muted" />}
            onPress={isSyncing ? undefined : onSync}
          />
          <div className="flex min-h-[54px] w-full items-center gap-3.5 px-4 py-1.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-inset">
              <Icon name={isPrivacyMode ? 'visibility' : 'visibility_off'} size={18} className="text-ink" />
            </span>
            <Switch
              isSelected={isPrivacyMode}
              onChange={togglePrivacyMode}
              className="min-w-0 flex-1"
            >
              <span className="type-body-strong text-ink">Privacy mode</span>
            </Switch>
          </div>
          <div className="flex min-h-[54px] w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-inset">
              <Icon name={isDark ? 'dark_mode' : 'light_mode'} size={18} className="text-ink" />
            </span>
            <span className="type-body-strong min-w-0 flex-1 truncate text-ink">Appearance</span>
            <div
              role="radiogroup"
              aria-label="Appearance"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-inset p-0.5"
            >
              {THEME_OPTIONS.map(opt => {
                const selected = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setTheme(opt.id)}
                    className={cn(
                      'min-h-11 cursor-pointer rounded-full px-2.5 text-xs font-bold transition-colors',
                      selected ? 'bg-solid text-ink shadow-xs' : 'text-muted hover:text-ink'
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </GroupCard>
      </section>

      {/* Settings */}
      <section aria-label="Settings">
        <SectionLabel>Settings</SectionLabel>
        <GroupCard>
          <BrowseRow icon="sliders-horizontal" label="Preferences" onPress={() => onNavigate('Preferences')} />
          <BrowseRow icon="folder-01" label="Categories" onPress={() => onNavigate('Categories')} />
          <BrowseRow icon="tag-01" label="Tags" onPress={() => onNavigate('Tags')} />
          <BrowseRow icon="bank" label="Bank connections" onPress={() => onNavigate('Integrations')} />
          <BrowseRow icon="download-04" label="Data & backup" onPress={() => onNavigate('Data Management')} />
        </GroupCard>
      </section>

      {/* Account (isolated so Sign out cannot be tapped accidentally near controls) */}
      <section aria-label="Account">
        <SectionLabel>Account</SectionLabel>
        <GroupCard>
          {onLock && <BrowseRow icon="lock" label="Lock Crystal" onPress={onLock} />}
          <BrowseRow
            icon="logout"
            iconBg="bg-money-out-soft"
            iconClass="text-money-out"
            label="Sign out"
            tone="danger"
            trailing={<span aria-hidden="true" />}
            onPress={onLogout}
          />
        </GroupCard>
      </section>

      <p className="type-caption pb-2 text-center text-muted tabular-nums">
        Crystal · {APP_VERSION}
      </p>
    </div>
  );
};

export default MobileBrowseView;
