import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Page, Account, Transaction } from '../types';
import { HUBS } from '../utils/navigation';
import { formatCurrency } from '../utils';
import { useIsMobile } from '../hooks/useIsMobile';
import Icon from './ui/Icon';
import ActionSearchBar, { type CommandItem } from './ui/action-search-bar';

interface CommandCenterProps {
  isOpen: boolean;
  onClose: () => void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  accounts: Account[];
  transactions: Transaction[];
  onOpenAccount: (id: string) => void;
  togglePrivacyMode: () => void;
  isPrivacyMode: boolean;
  theme: 'light' | 'dark' | 'system';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  onCreateTransaction?: () => void;
  onSyncBanks?: () => void;
  onLock?: () => void;
  onOpenShortcuts?: () => void;
  onOpenSetupWizard?: () => void;
  onOpenAssistant?: () => void;
}

const CommandCenter: React.FC<CommandCenterProps> = ({
  isOpen,
  onClose,
  setCurrentPage,
  accounts,
  transactions,
  onOpenAccount,
  togglePrivacyMode,
  isPrivacyMode,
  theme,
  setTheme,
  onCreateTransaction,
  onSyncBanks,
  onLock,
  onOpenShortcuts,
  onOpenSetupWizard,
  onOpenAssistant,
}) => {
  const isPhone = useIsMobile();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    if (!isPhone) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isPhone, onClose]);

  const items: CommandItem[] = useMemo(() => {
    const list: CommandItem[] = [];
    const seenPages = new Set<string>();

    // Pages from all 7 navigation hubs (including Goals, Profile, Preferences, etc.)
    HUBS.forEach(hub => {
      if (hub.tabs.length === 0) {
        seenPages.add(hub.home);
        list.push({
          id: `page-${hub.home}`,
          label: hub.label,
          group: 'Pages',
          icon: <Icon name={hub.icon} size={16} />,
          keywords: ['navigate', 'page', 'go to', hub.label.toLowerCase(), hub.home.toLowerCase()],
        });
      } else {
        hub.tabs.forEach(tab => {
          const key = tab.tab ? `${tab.page}?tab=${tab.tab}` : tab.page;
          if (seenPages.has(key)) return;
          seenPages.add(key);
          list.push({
            id: `page-${key}`,
            label: `${hub.label} › ${tab.label}`,
            group: 'Pages',
            icon: <Icon name={tab.icon || hub.icon} size={16} />,
            keywords: ['navigate', 'page', 'go to', hub.label.toLowerCase(), tab.label.toLowerCase(), tab.page.toLowerCase()],
          });
        });
      }
    });

    // Quick Actions
    if (onOpenAssistant) {
      list.push({
        id: 'action-ask-crystal',
        label: 'Ask Crystal…',
        group: 'Actions',
        icon: <Icon name="sparkles" size={16} />,
        keywords: ['ask', 'question', 'assistant', 'ai', 'chat', 'how much', 'can i afford', 'what did i spend', 'help'],
        shortcut: ['⌘', '/'],
      });
    }

    if (onCreateTransaction) {
      list.push({
        id: 'action-new-tx',
        label: 'Add Transaction',
        group: 'Actions',
        icon: <Icon name="add-01" size={16} />,
        keywords: ['create', 'add', 'new', 'transaction', 'expense', 'income', 'transfer'],
        shortcut: ['N'],
      });
    }

    if (onSyncBanks) {
      list.push({
        id: 'action-sync-banks',
        label: 'Sync Connected Banks',
        group: 'Actions',
        icon: <Icon name="sync_banks" size={16} />,
        keywords: ['sync', 'bank', 'refresh', 'enable banking', 'fetch'],
      });
    }

    list.push({
      id: 'action-privacy',
      label: isPrivacyMode ? 'Disable Privacy Mode' : 'Enable Privacy Mode',
      group: 'Actions',
      icon: <Icon name={isPrivacyMode ? 'visibility' : 'visibility_off'} size={16} />,
      keywords: ['privacy', 'incognito', 'hide', 'show', 'amounts'],
      shortcut: ['⇧', 'P'],
    });

    if (onLock) {
      list.push({
        id: 'action-lock',
        label: 'Lock Crystal',
        group: 'Actions',
        icon: <Icon name="lock" size={16} />,
        keywords: ['lock', 'pin', 'security', 'screen'],
        shortcut: ['L'],
      });
    }

    if (onOpenShortcuts) {
      list.push({
        id: 'action-shortcuts',
        label: 'Keyboard Shortcuts',
        group: 'Actions',
        icon: <Icon name="keyboard" size={16} />,
        keywords: ['shortcuts', 'hotkeys', 'keys', 'help'],
        shortcut: ['?'],
      });
    }

    if (onOpenSetupWizard) {
      list.push({
        id: 'action-onboarding',
        label: 'Run Setup Wizard',
        group: 'Actions',
        icon: <Icon name="compass-01" size={16} />,
        keywords: ['onboarding', 'setup', 'wizard', 'getting started', 'currency'],
      });
    }

    list.push({
      id: 'action-theme',
      label: 'Change Theme',
      group: 'Actions',
      icon: <Icon name={theme === 'dark' ? 'dark_mode' : 'light_mode'} size={16} />,
      keywords: ['theme', 'appearance', 'dark', 'light', 'mode'],
      placeholder: 'Choose a theme…',
      children: [
        { id: 'theme-light', label: 'Light Mode', group: 'Theme', icon: <Icon name="light_mode" size={16} /> },
        { id: 'theme-dark', label: 'Dark Mode', group: 'Theme', icon: <Icon name="dark_mode" size={16} /> },
        { id: 'theme-system', label: 'Match System', group: 'Theme', icon: <Icon name="settings_suggest" size={16} /> },
      ],
    });

    // Accounts
    accounts.forEach(acc => {
      list.push({
        id: `acc-${acc.id}`,
        label: acc.name,
        group: 'Accounts',
        icon: <Icon name="bank" size={16} />,
        keywords: ['account', acc.type, acc.financialInstitution || '', acc.currency || ''],
      });
    });

    // Recent Transactions
    transactions.slice(0, 8).forEach(tx => {
      const title = tx.merchant || tx.description || 'Transaction';
      const isOutflow = tx.type === 'expense' || tx.amount < 0;
      const formattedAmount = isPrivacyMode
        ? '••••'
        : `${isOutflow ? '−' : '+'}${formatCurrency(Math.abs(tx.amount), tx.currency || 'EUR')}`;
      list.push({
        id: `tx-${tx.id}`,
        label: `${title} (${formattedAmount})`,
        group: 'Recent Transactions',
        icon: <Icon name="receipt" size={16} />,
        keywords: ['transaction', tx.merchant || '', tx.description || '', tx.category || ''],
      });
    });

    return list;
  }, [accounts, isPrivacyMode, onCreateTransaction, onLock, onOpenSetupWizard, onOpenShortcuts, onSyncBanks, theme, transactions]);

  const handleSelect = (item: CommandItem) => {
    if (item.id.startsWith('page-')) {
      const raw = item.id.replace('page-', '');
      const [pageName, queryPart] = raw.split('?tab=');
      setCurrentPage(pageName as Page, queryPart ?? null);
      onClose();
      return;
    }
    if (item.id === 'action-new-tx') {
      onClose();
      onCreateTransaction?.();
      return;
    }
    if (item.id === 'action-sync-banks') {
      onClose();
      onSyncBanks?.();
      return;
    }
    if (item.id === 'action-lock') {
      onClose();
      onLock?.();
      return;
    }
    if (item.id === 'action-shortcuts') {
      onClose();
      onOpenShortcuts?.();
      return;
    }
    if (item.id === 'action-onboarding') {
      onClose();
      onOpenSetupWizard?.();
      return;
    }
    if (item.id.startsWith('acc-')) {
      const accId = item.id.replace('acc-', '');
      onOpenAccount(accId);
      onClose();
      return;
    }
    if (item.id.startsWith('tx-')) {
      const txId = item.id.replace('tx-', '');
      const tx = transactions.find(t => t.id === txId);
      if (tx?.accountId) {
        onOpenAccount(tx.accountId);
      } else {
        setCurrentPage('Transactions');
      }
      onClose();
      return;
    }
    if (item.id === 'action-ask-crystal') {
      onOpenAssistant?.();
      onClose();
      return;
    }
    if (item.id === 'action-privacy') {
      togglePrivacyMode();
      onClose();
      return;
    }
    if (item.id === 'theme-light') {
      setTheme('light');
      onClose();
      return;
    }
    if (item.id === 'theme-dark') {
      setTheme('dark');
      onClose();
      return;
    }
    if (item.id === 'theme-system') {
      setTheme('system');
      onClose();
      return;
    }
  };

  const flatItems = useMemo(() => {
    const out: CommandItem[] = [];
    items.forEach(item => {
      if (item.children?.length) {
        item.children.forEach(child => {
          out.push({
            ...child,
            label: `${item.label} · ${child.label}`,
            group: item.group || child.group,
            keywords: [...(item.keywords || []), ...(child.keywords || [])],
          });
        });
      } else {
        out.push(item);
      }
    });
    return out;
  }, [items]);

  const mobileGrouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const groups = new Map<string, CommandItem[]>();
    const add = (group: string, item: CommandItem) => {
      const list = groups.get(group) ?? [];
      list.push(item);
      groups.set(group, list);
    };

    if (!needle) {
      flatItems
        .filter(item => ['action-new-tx', 'action-sync-banks', 'action-privacy', 'theme-light', 'theme-dark'].includes(item.id))
        .forEach(item => add('Quick Actions', item));
      flatItems.filter(item => item.id.startsWith('acc-')).slice(0, 6).forEach(item => add('Accounts', item));
      flatItems.filter(item => item.id.startsWith('page-')).slice(0, 8).forEach(item => add('Pages', item));
      return Array.from(groups.entries());
    }

    flatItems.forEach(item => {
      const haystack = `${item.label} ${item.group || ''} ${(item.keywords || []).join(' ')}`.toLowerCase();
      if (haystack.includes(needle)) {
        add(item.group || 'Results', item);
      }
    });
    return Array.from(groups.entries());
  }, [flatItems, query]);

  if (isPhone) {
    if (!isOpen) return null;
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search Crystal"
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        className="safe-top fixed inset-0 z-[var(--z-overlay)] flex flex-col bg-canvas"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-inset px-3.5">
            <Icon name="search-01" size={18} className="shrink-0 text-muted" />
            <input
              autoFocus
              type="search"
              inputMode="search"
              enterKeyHint="search"
              aria-label="Search Crystal"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search accounts, pages…"
              className="min-w-0 flex-1 appearance-none bg-transparent text-base font-medium text-ink placeholder:text-muted outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="-mr-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted active:bg-surface"
              >
                <Icon name="cancel-01" size={16} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="touch-feedback min-h-11 shrink-0 cursor-pointer px-2 text-[0.9375rem] font-semibold text-primary"
          >
            Cancel
          </button>
        </div>

        <div className="scroll-touch min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-[calc(24px+env(safe-area-inset-bottom,0px))] pt-3">
          {!query.trim() && onOpenAssistant && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAssistant();
              }}
              className="touch-feedback flex min-h-[58px] w-full cursor-pointer items-center gap-3.5 rounded-[var(--radius-xl)] border border-primary/25 bg-primary-soft/65 px-4 py-2.5 text-left"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
                <Icon name="sparkles" size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="type-body-strong block truncate text-ink">Ask Crystal</span>
                <span className="type-caption block truncate text-muted">Ask a question about your finances</span>
              </span>
              <Icon name="chevron_right" size={18} className="shrink-0 text-primary" />
            </button>
          )}

          {mobileGrouped.length === 0 ? (
            <div className="surface-card rounded-[var(--radius-xl)] px-5 py-8 text-center">
              <p className="type-body-strong text-ink">Nothing matched “{query.trim()}”</p>
              <p className="type-caption mt-1 text-muted">Try an account name, page, merchant, or action.</p>
              {onOpenAssistant && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAssistant();
                  }}
                  className="touch-feedback mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-pill px-5 text-sm font-bold text-on-pill"
                >
                  <Icon name="sparkles" size={16} />
                  <span>Ask Crystal instead</span>
                </button>
              )}
            </div>
          ) : (
            mobileGrouped.map(([group, groupItems]) => (
              <section key={group}>
                <h2 className="type-caption mb-2 px-4 uppercase tracking-[0.06em] text-muted">{group}</h2>
                <div className="surface-card divide-y divide-line overflow-hidden rounded-[var(--radius-xl)]">
                  {groupItems.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelect(item)}
                      className="touch-feedback flex min-h-[52px] w-full cursor-pointer items-center gap-3.5 px-4 py-2 text-left transition-colors active:bg-inset"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-inset text-ink">
                        {item.icon}
                      </span>
                      <span className="type-body-strong min-w-0 flex-1 truncate text-ink">{item.label}</span>
                      <Icon name="chevron_right" size={18} className="shrink-0 text-muted" />
                    </button>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <div className="fixed inset-0 z-[var(--z-overlay)] flex items-start justify-center pt-[10vh] px-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 scrim"
              onClick={onClose}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: -10 }}
              className="relative z-10 w-full max-w-xl"
              onClick={e => e.stopPropagation()}
            >
              <ActionSearchBar
                defaultOpen={true}
                items={items}
                onSelect={handleSelect}
                onOpenChange={open => {
                  if (!open) onClose();
                }}
                placeholder="What are you looking for?"
                className="w-full max-w-xl"
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};

export default CommandCenter;
