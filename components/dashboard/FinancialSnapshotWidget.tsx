import React from 'react';
import type { Currency, Page } from '../../types';
import Icon from '../ui/Icon';
import { Amount, Change } from '../ui/Money';
import { cn } from '../../lib/utils';

interface FinancialSnapshotWidgetProps {
  netWorth: number;
  cashAvailable: number;
  assets: number;
  liabilities: number;
  investments: number;
  monthlyIncome: number;
  monthlyExpenses: number;
  savingsRate: number;
  currency: Currency;
  netWorthDelta?: number | null;
  periodLabel?: string;
  incomeDeltaBadge?: string | null;
  expenseDeltaBadge?: string | null;
  savingsDeltaBadge?: string | null;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  size?: 's' | 'm' | 'l';
}

interface SnapshotTile {
  id: string;
  label: string;
  icon: string;
  page: Page;
  value: React.ReactNode;
  chip?: React.ReactNode;
  emphasis?: boolean;
}

const FinancialSnapshotWidget: React.FC<FinancialSnapshotWidgetProps> = ({
  netWorth,
  cashAvailable,
  assets,
  liabilities,
  investments,
  monthlyIncome,
  monthlyExpenses,
  savingsRate,
  currency,
  netWorthDelta,
  periodLabel = 'this period',
  incomeDeltaBadge,
  expenseDeltaBadge,
  savingsDeltaBadge,
  setCurrentPage,
  size = 'l',
}) => {
  const cashShare = assets > 0 ? Math.round((cashAvailable / assets) * 100) : 0;
  const invShare = assets > 0 ? Math.round((investments / assets) * 100) : 0;

  const tiles: SnapshotTile[] = [
    {
      id: 'net-worth',
      label: 'Net worth',
      icon: 'trending_up',
      page: 'Accounts',
      emphasis: true,
      value: <Amount value={netWorth} currency={currency} />,
      chip: netWorthDelta !== null && netWorthDelta !== undefined
        ? <Change value={netWorthDelta} currency={currency} period={periodLabel} className="type-caption text-muted" />
        : undefined,
    },
    {
      id: 'cash',
      label: 'Cash',
      icon: 'wallet',
      page: 'Accounts',
      value: <Amount value={cashAvailable} currency={currency} />,
      chip: assets > 0 ? <span className="type-caption text-muted tabular-nums">{cashShare}% assets</span> : undefined,
    },
    {
      id: 'assets',
      label: 'Assets',
      icon: 'account_balance',
      page: 'Accounts',
      value: <Amount value={assets} currency={currency} />,
    },
    {
      id: 'liabilities',
      label: 'Liabilities',
      icon: 'bank_note',
      page: 'Debt Payoff',
      value: <Amount value={liabilities > 0 ? -liabilities : 0} currency={currency} tone={liabilities > 0 ? 'loss' : 'plain'} />,
    },
    {
      id: 'investments',
      label: 'Investments',
      icon: 'show_chart',
      page: 'Investments',
      value: <Amount value={investments} currency={currency} />,
      chip: assets > 0 ? <span className="type-caption text-muted tabular-nums">{invShare}% assets</span> : undefined,
    },
    {
      id: 'income',
      label: 'Income',
      icon: 'arrow_downward',
      page: 'Transactions',
      value: <Amount value={monthlyIncome} currency={currency} tone="flow" />,
      chip: incomeDeltaBadge ? <span className="type-caption text-muted tabular-nums">{incomeDeltaBadge}</span> : undefined,
    },
    {
      id: 'expenses',
      label: 'Expenses',
      icon: 'arrow_upward',
      page: 'Reports',
      value: <Amount value={monthlyExpenses > 0 ? -monthlyExpenses : 0} currency={currency} tone={monthlyExpenses > 0 ? 'loss' : 'plain'} />,
      chip: expenseDeltaBadge ? <span className="type-caption text-muted tabular-nums">{expenseDeltaBadge}</span> : undefined,
    },
    {
      id: 'savings-rate',
      label: 'Savings rate',
      icon: 'savings',
      page: 'Budget',
      value: <span className="tabular-nums">{Math.round(savingsRate)}%</span>,
      chip: savingsDeltaBadge ? <span className="type-caption text-muted tabular-nums">{savingsDeltaBadge}</span> : undefined,
    },
  ];

  const displayed = size === 's' ? tiles.slice(0, 4) : tiles;

  return (
    <div className="grid grid-cols-2 gap-2.5 @lg:grid-cols-4">
      {displayed.map(tile => (
        <button
          key={tile.id}
          type="button"
          onClick={() => setCurrentPage(tile.page)}
          className={cn(
            'group flex min-w-0 cursor-pointer flex-col justify-between gap-1.5 rounded-[var(--radius-lg)] p-3 text-left transition-colors',
            tile.emphasis ? 'bg-primary-soft/60 hover:bg-primary-soft' : 'bg-inset/70 hover:bg-inset',
          )}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 type-caption font-semibold text-muted">
              <Icon name={tile.icon} size={14} className={tile.emphasis ? 'shrink-0 text-primary' : 'shrink-0 text-muted'} />
              <span className="truncate">{tile.label}</span>
            </span>
            <Icon name="chevron_right" size={14} className="shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="type-figure-row truncate text-ink">{tile.value}</div>
          {tile.chip && <div className="truncate">{tile.chip}</div>}
        </button>
      ))}
    </div>
  );
};

export default FinancialSnapshotWidget;
