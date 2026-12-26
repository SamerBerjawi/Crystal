import { collectSplitParentIds, isRestatedForBalance, effectiveBalanceEffect } from '../../utils/balanceEngine';
import React, { useMemo, useRef, useState } from 'react';
import type { Account, EnableBankingConnection, Transaction } from '../../types';
import { convertCurrency, convertToMain, getMainCurrency } from '../../utils';
import { accountLinks } from '../../utils/accountLinks';
import { computeAccount90dSparkline, computeAccountDisplayBalance } from '../../utils/accountsModel';
import { HUB_GROUPS, hubGroupOf, isoDay, moneyMap, netWorthHistory, toDatedAmounts, type HubGroup } from '../../utils/accountPagesModel';
import { usePreferencesSelector } from '../../contexts/DomainProviders';
import { useGoalsContext, useScheduleContext } from '../../contexts/FinancialDataContext';
import { SankeyChart, SankeyLink, SankeyNode, SankeyTooltip } from '../../src/components/charts/sankey';
import { LineSparkline } from '../../src/components/charts';
import { formatCurrency } from '../../utils';
import { AccountLogo } from '../AccountCard';
import { Badge } from '../ui/Display';
import { Menu, PointerMenu, type MenuAction } from '../ui/Menu';
import { IconButton } from '../ui/Actions';
import { Amount } from '../ui/Money';
import { cn } from '../../lib/utils';
import { countsIn, holdsMoney } from '../../utils/accountScope';
import { Board, Donut, Section } from './charts';
import DataChecks from './DataChecks';
import SwipeableRow from '../SwipeableRow';
import { useIsMobile } from '../../hooks/useIsMobile';

const GROUP_COLOR: Record<HubGroup, string> = {
  Cash: 'var(--pine)',
  Savings: 'var(--hero-savings)',
  Cards: 'var(--hero-credit-card)',
  Investments: 'var(--hero-investment)',
  Property: 'var(--hero-property)',
  Vehicles: 'var(--hero-vehicle)',
  'Other assets': 'var(--hero-other-assets)',
  Loans: 'var(--hero-loan)',
  'Other debts': 'var(--hero-other-liabilities)',
};

interface AllAccountsViewProps {
  accounts: Account[];
  transactions: Transaction[];
  transactionsByAccount: Record<string, Transaction[]>;
  onOpen: (id: string) => void;
  onOpenTab: (tab: 'accounts' | 'cards' | 'loans' | 'assets' | null) => void;
  menuFor: (account: Account) => MenuAction[];
  connections?: EnableBankingConnection[];
}

/**
 * The All tab (12-account-pages): net worth and how it moved, what it's made of, how money flows between the
 * accounts, then every account grouped by type with its links.
 */
const AllAccountsView: React.FC<AllAccountsViewProps> = ({ accounts, transactions, transactionsByAccount, onOpen, onOpenTab, menuFor, connections }) => {
  const { loanPaymentOverrides } = useScheduleContext();
  const { financialGoals } = useGoalsContext();
  const conversionRates = usePreferencesSelector(p => p.conversionRates);
  const preferredCurrency = usePreferencesSelector(p => (p.currency || 'EUR') as string);
  const main = getMainCurrency();
  const toDisplay = (value: number) => convertCurrency(value, main, preferredCurrency, conversionRates);

  const open = useMemo(() => accounts.filter(holdsMoney), [accounts]);
  const counted = useMemo(() => open.filter(account => countsIn(account, 'netWorth')), [open]);
  const balances = useMemo(() => new Map(open.map(account => [account.id, computeAccountDisplayBalance(account, transactionsByAccount[account.id] || [], loanPaymentOverrides, { conversionRates })])), [open, transactionsByAccount, loanPaymentOverrides, conversionRates]);
  const inMain = (account: Account) => toDisplay(convertToMain(balances.get(account.id) ?? 0, account.currency, conversionRates));

  const history = useMemo(() => {
    const splitParents = collectSplitParentIds(transactions);
    const items = accounts.filter(account => countsIn(account, 'netWorth')).map(account => ({
      account,
      todayBalance: balances.get(account.id) ?? account.balance,
      amounts: toDatedAmounts((transactionsByAccount[account.id] || []).filter(tx => !isRestatedForBalance(tx, splitParents)), tx => effectiveBalanceEffect(tx, account, conversionRates)),
    }));
    return netWorthHistory(items, 12, (value, account) => toDisplay(convertToMain(value, account.currency, conversionRates)));
    // toDisplay is stable for a given rate table and currency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, balances, transactions, transactionsByAccount, conversionRates, preferredCurrency]);

  const now = history[history.length - 1] ?? { assets: 0, debts: 0, net: 0 };
  const monthAgo = history[history.length - 2];
  const first = history[0];

  const groups = useMemo(() => {
    const map = new Map<HubGroup, Account[]>();
    open.forEach(account => {
      const group = hubGroupOf(account);
      map.set(group, [...(map.get(group) || []), account]);
    });
    return HUB_GROUPS.filter(group => map.has(group.id)).map(group => {
      const list = map.get(group.id)!;
      const total = list.filter(account => countsIn(account, 'netWorth')).reduce((sum, account) => sum + inMain(account), 0);
      return { ...group, accounts: list, total };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, balances, conversionRates, preferredCurrency]);

  const composition = useMemo(() => ({
    assets: groups.filter(group => group.total > 0).map(group => ({ label: group.id, value: group.total, color: GROUP_COLOR[group.id] })),
    debts: groups.filter(group => group.total < 0).map(group => ({ label: group.id, value: -group.total, color: GROUP_COLOR[group.id] })),
  }), [groups]);

  const flow = useMemo(() => {
    const today = new Date();
    const since = isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 90));
    return moneyMap(open, transactions, since, tx => toDisplay(convertToMain(tx.amount, tx.currency, conversionRates)), account => GROUP_COLOR[hubGroupOf(account)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, transactions, conversionRates, preferredCurrency]);

  const pickGroup = (label: string) => {
    const group = HUB_GROUPS.find(item => item.id === label);
    if (group) onOpenTab(group.tab);
  };

  const sheet = [
    { id: 'assets', title: 'Assets', groups: groups.filter(group => !group.liability) },
    { id: 'liabilities', title: 'Liabilities', groups: groups.filter(group => group.liability) },
  ].map(column => ({ ...column, total: column.groups.reduce((sum, group) => sum + group.total, 0) }));

  return (
    <Board>
      <section aria-label="Net worth" className="@container col-span-12 surface-card space-y-5 rounded-[var(--radius-xl)] p-5">
        <div>
          <p className="type-label text-muted">Net worth</p>
          <p className="type-figure-hero text-ink"><Amount value={now.net} currency={preferredCurrency} /></p>
          <p className="type-body text-muted">
            {monthAgo && <><Amount value={now.net - monthAgo.net} currency={preferredCurrency} tone="flow" /> this month</>}
            {first && first !== monthAgo && <>, <Amount value={now.net - first.net} currency={preferredCurrency} tone="flow" /> over a year</>}
            {history.some(point => point.estimated) && <span className="block">Earlier months use today's value for property or vehicles with no earlier valuation</span>}
          </p>
        </div>
        <div className="grid gap-6 border-t border-line pt-5 @4xl:grid-cols-2 @4xl:gap-8">
          <div className="min-w-0">
            <h2 className="type-card-title mb-3 text-ink">What you own</h2>
            <Donut items={composition.assets} currency={preferredCurrency} centerLabel="Assets" onPick={pickGroup} />
          </div>
          <div className="min-w-0 @4xl:border-l @4xl:border-line @4xl:pl-8">
            <h2 className="type-card-title mb-3 text-ink">What you owe</h2>
            {composition.debts.length ? <Donut items={composition.debts} currency={preferredCurrency} centerLabel="Debts" onPick={pickGroup} /> : <p className="type-body text-muted">No debts. Nice.</p>}
          </div>
        </div>
      </section>

      {flow.links.length > 0 && (
        <Section span="full" title="Money map" subtitle="Last 90 days: income into your accounts, what moved on to savings, cards, loans and investments, and what was spent from each">
          <div className="h-[340px] w-full max-md:h-[420px]">
            <SankeyChart data={flow} aspectRatio={undefined} nodeWidth={14} nodePadding={18} margin={{ top: 12, right: 120, bottom: 12, left: 120 }} className="h-full w-full">
              <SankeyLink useGradient getNodeColor={node => (node as unknown as { color?: string }).color || 'var(--chart-1)'} strokeOpacity={0.4} fadedOpacity={0.08} />
              <SankeyNode lineCap={4} labelOrientation="horizontal" getNodeColor={node => (node as unknown as { color?: string }).color || 'var(--chart-1)'} formatValue={(value: number) => formatCurrency(value, preferredCurrency)} />
              <SankeyTooltip />
            </SankeyChart>
          </div>
        </Section>
      )}
      {sheet.map(column => (
        <section key={column.id} aria-label={column.title} className="@container col-span-12 min-w-0 self-start surface-card rounded-[var(--radius-xl)] p-4 @4xl:col-span-6">
          <header className="flex items-baseline justify-between gap-3 border-b border-line px-2 pb-3">
            <h2 className="type-card-title text-ink">{column.title}</h2>
            <span className="type-figure-row text-ink"><Amount value={column.total} currency={preferredCurrency} /></span>
          </header>
          {column.groups.length === 0 ? (
            <p className="type-body px-2 py-6 text-muted">{column.id === 'assets' ? 'No assets yet.' : 'No debts. Nice.'}</p>
          ) : column.groups.map(group => (
            <div key={group.id} className="pt-3">
              <header className="flex items-center justify-between gap-3 px-2 pb-1">
                <button type="button" onClick={() => onOpenTab(group.tab)} className="flex min-h-7 cursor-pointer items-center gap-2 text-left" disabled={!group.tab}>
                  <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: GROUP_COLOR[group.id] }} />
                  <h3 className="type-label text-muted">{group.id}</h3>
                  <span className="type-caption text-muted">{group.accounts.length}</span>
                </button>
                <span className="type-figure-row text-ink"><Amount value={group.total} currency={preferredCurrency} /></span>
              </header>
              <ul className="divide-y divide-line">
                {group.accounts.map(account => (
                  <AccountLine key={account.id} account={account} balance={balances.get(account.id) ?? 0} transactions={transactionsByAccount[account.id] || []} accounts={accounts} goals={financialGoals} onOpen={onOpen} menuItems={menuFor(account)} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
      <DataChecks accounts={accounts} transactions={transactions} connections={connections} onOpen={onOpen} />

    </Board>
  );
};

/** One account in a group: logo, name, a 90-day sparkline, its balance, and up to two links. */
const AccountLine: React.FC<{ account: Account; balance: number; transactions: Transaction[]; accounts: Account[]; goals: ReturnType<typeof useGoalsContext>['financialGoals']; onOpen: (id: string) => void; menuItems: MenuAction[] }> = ({ account, balance, transactions, accounts, goals, onOpen, menuItems }) => {
  const isMobile = useIsMobile();
  const conversionRates = usePreferencesSelector(p => p.conversionRates);
  const spark = useMemo(() => computeAccount90dSparkline(account, transactions, balance, { conversionRates }), [account, transactions, balance, conversionRates]);
  const links = useMemo(() => accountLinks(account, { accounts, goals }).filter(link => link.target.type === 'account').slice(0, 1), [account, accounts, goals]);
  const [contextPoint, setContextPoint] = useState<{ x: number; y: number } | null>(null);

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextPoint({ x: e.clientX, y: e.clientY });
  };

  const txAction = menuItems.find(item => item.id === 'transactions' && !item.isDisabled);
  const editAction = menuItems.find(item => item.id === 'edit' && !item.isDisabled);
  const adjustAction = menuItems.find(item => item.id === 'adjust' && !item.isDisabled);

  const leftActions = txAction
    ? [{ icon: 'arrow-data-transfer-horizontal', label: 'Activity', bgClass: 'bg-primary', colorClass: 'text-on-primary', onAction: txAction.onAction }]
    : [];
  const rightActions = [
    ...(editAction ? [{ icon: 'pencil-edit-02', label: 'Edit', bgClass: 'bg-inset', colorClass: 'text-ink', onAction: editAction.onAction }] : []),
    ...(adjustAction ? [{ icon: 'sliders-horizontal', label: 'Adjust', bgClass: 'bg-amber', colorClass: 'text-ink', onAction: adjustAction.onAction }] : []),
  ];

  const rowContent = (
    <>
      <button
        type="button"
        onClick={() => onOpen(account.id)}
        onContextMenu={handleContextMenu}
        aria-label={`Open ${account.name}`}
        className="touch-feedback flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] py-1 text-left transition-colors active:bg-inset"
      >
        <AccountLogo account={account} size={36} />
        <span className="min-w-0 flex-1">
          <span className="type-body-strong block truncate text-ink">{account.name}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="type-caption truncate text-muted">{account.financialInstitution || account.subType || account.otherSubType || account.type}</span>
            {links.map(link => link.target.type === 'account' && (
              <Badge key={link.kind + link.target.account.id} icon="link-01" className="hidden max-w-full @xl:inline-flex">{link.label} {link.target.account.name}</Badge>
            ))}
          </span>
        </span>
        <span className={cn('hidden shrink-0 @lg:block')}>
          {spark.sparklineData.length > 1 && (
            <LineSparkline
              color={spark.isPositiveTrend ? 'var(--chart-positive)' : 'var(--chart-negative)'}
              curve="natural"
              data={spark.sparklineData.map((point, i) => ({ day: `Day ${i + 1}`, value: point.value }))}
              dataKey="value"
              height={24}
              strokeWidth={1.5}
              width={120}
            />
          )}
        </span>
        <span className="type-figure-row shrink-0 text-right text-ink"><Amount value={balance} currency={account.currency} /></span>
      </button>
      <Menu title={account.name} trigger={<IconButton icon="more-horizontal" label={`Actions for ${account.name}`} tooltipPlacement="left" />} items={menuItems} />
    </>
  );

  return (
    <>
      {isMobile ? (
        <li onContextMenu={handleContextMenu}>
          <SwipeableRow allowFullSwipe={false} leftActions={leftActions} rightActions={rightActions}>
            <div className="flex min-h-14 items-center gap-3 px-2 py-1.5">
              {rowContent}
            </div>
          </SwipeableRow>
        </li>
      ) : (
        <li onContextMenu={handleContextMenu} className="flex min-h-14 items-center gap-3 px-2 py-1.5">
          {rowContent}
        </li>
      )}
      {contextPoint && (
        <PointerMenu
          point={contextPoint}
          title={account.name}
          items={menuItems}
          onClose={() => setContextPoint(null)}
        />
      )}
    </>
  );
};

export default AllAccountsView;
