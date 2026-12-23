import React, { useMemo } from 'react';
import type { Account, Currency } from '../../../types';
import { holdsMoney } from '../../../utils/accountScope';
import { isLiquidAccount } from '../../../utils/accountsModel';
import { useIsDark } from '../../../hooks/useIsDark';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface AccountsVaultCardProps {
  accounts: Account[];
  toDisplay: (amount: number, from: Currency) => number;
  currency: Currency;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const DOT_BY_TYPE: Record<string, string> = {
  Checking: '#36A18B',
  Savings: '#6366F1',
  Investment: '#38BDF8',
  Property: '#FBBF24',
  Vehicle: '#F97316',
  'Credit Card': '#EAB308',
  Loan: '#FB7185',
  Lending: '#A855F7',
  'Other Assets': '#2DD4BF',
  'Other Liabilities': '#F43F5E',
};

/** Locked Widget #3 · Accounts (A2 · Saffron Gold Banner — Transit Board Vault in dark, L2 Pure Apple Studio in light). */
export const AccountsVaultCard: React.FC<AccountsVaultCardProps> = ({
  accounts,
  toDisplay,
  currency,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isCompact = box.width > 0 && box.width < 245;
  const isTall = box.height >= 420;

  const { open, liquidTotal, rankedAccounts } = useMemo(() => {
    const visible = accounts.filter(holdsMoney);
    const liquid = visible
      .filter(isLiquidAccount)
      .reduce((sum, a) => sum + toDisplay(a.balance, a.currency), 0);
    const ranked = [...visible].sort(
      (a, b) => Math.abs(toDisplay(b.balance, b.currency)) - Math.abs(toDisplay(a.balance, a.currency))
    );
    return { open: visible, liquidTotal: liquid, rankedAccounts: ranked };
  }, [accounts, toDisplay]);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        background: '#0C0B09',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.72), inset 0 1px 0 rgba(253,224,71,0.26)',
      }
    : LIGHT_APPLE_SURFACE;

  if (open.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Accounts: none connected yet"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-5 text-left transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex w-full items-center justify-between">
          <span
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              isDark ? 'bg-amber-400/18 text-amber-200' : 'bg-[#FEF3C7] text-[#92400E]'
            )}
          >
            Accounts
          </span>
          <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/65' : 'text-[#8A909B]')}>
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-base font-bold">No accounts yet</p>
          <p className={cn('text-xs', isDark ? 'text-white/65' : 'text-[#646A75]')}>
            Connect a bank or add an account to see your balances here.
          </p>
        </div>
        <span
          className="self-start rounded-full px-3.5 py-1.5 text-xs font-bold text-[#1A1303]"
          style={{ background: 'linear-gradient(135deg, #F5BE1A 0%, #E0A106 100%)' }}
        >
          + Add account
        </span>
      </button>
    );
  }

  const rowEstimate = isTall ? 46 : 36;
  const availListH = box.height > 0 ? Math.max(120, box.height - 150) : 156;
  const maxVisible = Math.max(4, Math.min(open.length, Math.floor(availListH / rowEstimate)));
  const visibleAccounts = rankedAccounts.slice(0, maxVisible);
  const remaining = Math.max(0, open.length - visibleAccounts.length);

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label={`Accounts, ${open.length} open. Open accounts inspector.`}
      className={cn(
        'group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[30px] text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
      )}
      style={surfaceStyle}
    >
      {/* Top Saturated Saffron Gold Banner Capsule */}
      <div
        className={cn(
          'di-gold m-2.5 flex shrink-0 items-center justify-between gap-2 rounded-[22px] text-[#1A1303]',
          isCompact ? 'px-3 py-2.5' : 'px-4 py-3'
        )}
        style={{
          background: 'linear-gradient(135deg, #F5BE1A 0%, #E0A106 100%)',
          boxShadow: isDark ? undefined : 'inset 0 1px 0 rgba(255,255,255,0.45)',
        }}
      >
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#1A1303]/72">
            Liquid cash
          </div>
          <div className="mt-0.5 whitespace-nowrap tabular-nums text-[clamp(1.05rem,2vw,1.5rem)] font-bold leading-none tracking-tight text-[#1A1303]">
            <Amount value={liquidTotal} currency={currency} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!isCompact && (
            <div aria-hidden="true" className="flex items-center gap-1">
              <span className="h-4 w-1.5 rounded-full bg-[#1A1303]/90" />
              <span className="h-3 w-1.5 rounded-full bg-[#1A1303]/55" />
              <span className="h-2 w-1.5 rounded-full bg-[#1A1303]/35" />
            </div>
          )}
          <span aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-0.5">
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
      </div>

      {/* Ultra-clean ranked account rows */}
      <div className={cn('flex min-h-0 flex-1 flex-col pb-3 pt-1', isCompact ? 'px-3.5' : 'px-4')}>
        <ul className={cn('no-scrollbar min-h-0 flex-1 divide-y overflow-y-auto', isDark ? 'divide-white/[0.07]' : 'divide-black/[0.06]')}>
          {visibleAccounts.map(acc => {
            const val = toDisplay(acc.balance, acc.currency);
            const dot = DOT_BY_TYPE[acc.type] ?? '#94A3B8';
            return (
              <li key={acc.id} className={cn('flex items-center justify-between gap-2', isTall && !isCompact ? 'py-2.5' : 'py-2')}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: dot }} />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-xs font-semibold', isDark ? 'text-white/92' : 'text-[#111315]')}>{acc.name}</span>
                    {isTall && !isCompact && (
                      <span className={cn('block truncate text-[10px] font-medium', isDark ? 'text-white/48' : 'text-[#6C727E]')}>{acc.type}</span>
                    )}
                  </span>
                </span>
                <span
                  className={cn(
                    'shrink-0 whitespace-nowrap text-xs font-bold tabular-nums',
                    val < 0
                      ? isDark
                        ? 'text-rose-300'
                        : 'text-[#BE123C]'
                      : isDark
                        ? 'text-white'
                        : 'text-[#111315]'
                  )}
                >
                  <Amount value={val} currency={currency} />
                </span>
              </li>
            );
          })}
        </ul>
        <div
          className={cn(
            'mt-1 flex shrink-0 items-center justify-between border-t pt-2 text-[11px] font-medium',
            isDark ? 'border-white/[0.07] text-white/55' : 'border-black/[0.06] text-[#646A75]'
          )}
        >
          <span>{remaining > 0 ? `+${remaining} more account${remaining > 1 ? 's' : ''}` : `${open.length} account${open.length > 1 ? 's' : ''}`}</span>
          <span className={cn('font-semibold', isDark ? 'text-white/75' : 'text-[#111315]')}>View all</span>
        </div>
      </div>
    </button>
  );
};
