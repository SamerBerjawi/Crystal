import React, { useMemo } from 'react';
import type { Account, Currency, DisplayTransaction } from '../../../types';
import { convertToMain, getMainCurrency, parseLocalDate } from '../../../utils';
import { useIsDark } from '../../../hooks/useIsDark';
import { MerchantLogo } from '../../EntityIcon';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';
import { LIGHT_APPLE_SURFACE } from './overviewTheme';

export interface RecentActivityCardProps {
  transactions: DisplayTransaction[];
  accounts: Account[];
  toCategoriseCount: number;
  currency?: Currency;
  onSelectTransaction?: (tx: DisplayTransaction) => void;
  onInspect: () => void;
  size?: 's' | 'm' | 'l';
}

const formatRelativeDay = (dateStr: string) => {
  if (!dateStr) return '';
  const d = parseLocalDate(dateStr);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** Locked Widget #4 · Recent activity (Obsidian spotlight in dark, L2 Pure Apple Studio in light). */
export const RecentActivityCard: React.FC<RecentActivityCardProps> = ({
  transactions,
  accounts,
  toCategoriseCount,
  currency = getMainCurrency(),
  onSelectTransaction,
  onInspect,
}) => {
  const isDark = useIsDark();
  const box = useWidgetBox();
  const isStacked = box.width > 0 ? box.width < 460 : false;

  const accountLookup = useMemo(() => {
    const map = new Map<string, Account>();
    for (const a of accounts) {
      map.set(a.id, a);
      if (a.name) map.set(a.name, a);
    }
    return map;
  }, [accounts]);

  const surfaceStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#09090B',
        border: '1px solid rgba(255,255,255,0.09)',
        boxShadow: '0 22px 44px -20px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.11)',
      }
    : LIGHT_APPLE_SURFACE;

  const isUncat = (tx: DisplayTransaction) =>
    !tx.isTransfer && (!tx.category || tx.category.toLowerCase() === 'uncategorized' || tx.category.toLowerCase() === 'uncategorised');

  // Smart spotlight: prioritize latest uncategorised tx when review queue is non-empty, else skip internal transfers
  const spotlightIdx = useMemo(() => {
    if (transactions.length === 0) return 0;
    if (toCategoriseCount > 0) {
      const idx = transactions.findIndex(isUncat);
      if (idx >= 0) return idx;
    }
    const nonTransfer = transactions.slice(0, 5).findIndex(t => !t.isTransfer);
    return nonTransfer >= 0 ? nonTransfer : 0;
  }, [transactions, toCategoriseCount]);

  const todaySpent = useMemo(() => {
    const todayStr = new Date().toDateString();
    return transactions.reduce((sum, tx) => {
      if (tx.isTransfer || tx.amount >= 0 || !tx.date) return sum;
      return parseLocalDate(tx.date).toDateString() === todayStr
        ? sum + Math.abs(convertToMain(tx.amount, tx.currency))
        : sum;
    }, 0);
  }, [transactions]);

  if (transactions.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Recent activity: no transactions yet"
        className={cn(
          'group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-6 text-left transition-transform duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
          isDark ? 'di-dark text-white' : 'di-light text-[#111315]'
        )}
        style={surfaceStyle}
      >
        <div className="flex w-full items-center justify-between">
          <span
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              isDark ? 'bg-white/12 text-white/85' : 'bg-black/[0.06] text-[#474D57]'
            )}
          >
            Recent activity
          </span>
          <span aria-hidden="true" className={cn('transition-transform group-hover:translate-x-0.5', isDark ? 'text-white/55' : 'text-[#8A909B]')}>
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-base font-bold">No transactions yet</p>
          <p className={cn('text-xs', isDark ? 'text-white/60' : 'text-[#646A75]')}>
            Synced and manual transactions will appear here.
          </p>
        </div>
        <span
          className={cn(
            'self-start rounded-full px-4 py-1.5 text-xs font-bold',
            isDark ? 'bg-white text-[#09090B]' : 'bg-[#111315] text-white'
          )}
        >
          + Add transaction
        </span>
      </button>
    );
  }

  const latest = transactions[spotlightIdx] ?? transactions[0];
  const latestAccount = (latest.accountId ? accountLookup.get(latest.accountId) : undefined) ?? (latest.accountName ? accountLookup.get(latest.accountName) : undefined);
  const latestTitle = latest.isTransfer
    ? latest.transferLabel || latest.description || `${latest.fromAccountName ?? ''} → ${latest.toAccountName ?? ''}`
    : latest.merchant || latest.description;
  const latestAmt = convertToMain(latest.amount, latest.currency);
  const latestNeedsCat = isUncat(latest);
  const latestKindLabel = latestNeedsCat
    ? 'Needs category'
    : latest.isTransfer
      ? 'Latest transfer'
      : latestAmt > 0
        ? 'Latest inflow'
        : 'Latest swipe';

  const availH = box.height > 0 ? (isStacked ? box.height - 135 : box.height - 54) : 200;
  const feedLimit = Math.max(3, Math.min(Math.max(0, transactions.length - 1), Math.floor(availH / 48)));
  const feed = transactions.filter((_, i) => i !== spotlightIdx).slice(0, feedLimit);

  const feedRows = (
    <ul className={cn('no-scrollbar relative z-20 flex min-h-0 flex-1 flex-col divide-y overflow-y-auto', isDark ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
      {feed.map(tx => {
        const isTransfer = !!tx.isTransfer;
        const acc = (tx.accountId ? accountLookup.get(tx.accountId) : undefined) ?? (tx.accountName ? accountLookup.get(tx.accountName) : undefined);
        const title = isTransfer
          ? tx.transferLabel || tx.description || `${tx.fromAccountName ?? ''} → ${tx.toAccountName ?? ''}`
          : tx.merchant || tx.description;
        const amt = convertToMain(tx.amount, tx.currency);
        const needsCat = isUncat(tx);
        const rowContent = (
          <>
            <span className="flex min-w-0 items-center gap-2.5">
              <MerchantLogo
                merchant={tx.merchant}
                description={tx.description}
                name={tx.toAccountName || tx.fromAccountName}
                isTransfer={isTransfer}
                account={acc}
                size={28}
              />
              <span className="min-w-0 text-left">
                <span className={cn('block truncate text-xs font-semibold', isDark ? 'text-white' : 'text-[#111315]')}>{title}</span>
                <span
                  className={cn(
                    'block truncate text-[11px]',
                    needsCat
                      ? isDark
                        ? 'font-semibold text-amber-300'
                        : 'font-semibold text-[#B45309]'
                      : isDark
                        ? 'text-white/60'
                        : 'text-[#6C727E]'
                  )}
                >
                  {isTransfer ? 'Transfer' : needsCat ? 'Needs category' : tx.category} · {formatRelativeDay(tx.date)}
                </span>
              </span>
            </span>
            <span
              className={cn(
                'shrink-0 whitespace-nowrap text-xs font-bold tabular-nums',
                amt > 0 && !isTransfer
                  ? isDark
                    ? 'text-emerald-300'
                    : 'text-[#047857]'
                  : isDark
                    ? 'text-white'
                    : 'text-[#111315]'
              )}
            >
              <Amount value={amt} currency={currency} tone={isTransfer ? 'plain' : 'flow'} />
            </span>
          </>
        );
        return (
          <li key={tx.id}>
            {onSelectTransaction ? (
              <button
                type="button"
                onClick={() => onSelectTransaction(tx)}
                className={cn(
                  'pointer-events-auto flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-1.5 py-2 transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-1px]',
                  isDark ? 'hover:bg-white/[0.06] focus-visible:outline-white/80' : 'hover:bg-black/[0.04] focus-visible:outline-[#111315]'
                )}
              >
                {rowContent}
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2.5 px-1 py-2">{rowContent}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  const reviewBadge = (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold',
        toCategoriseCount > 0
          ? isDark
            ? 'bg-amber-400/20 text-amber-200'
            : 'bg-[#FEF3C7] text-[#92400E]'
          : isDark
            ? 'bg-emerald-400/20 text-emerald-200'
            : 'bg-[#D1FAE5] text-[#047857]'
      )}
    >
      {toCategoriseCount > 0 ? `${toCategoriseCount} to review` : 'All clear'}
    </span>
  );

  const podBg = isDark ? 'border border-white/[0.08] bg-white/[0.06]' : 'bg-[#F3F4F6]';
  const positiveAmtCls = isDark ? 'text-emerald-300' : 'text-[#047857]';
  const neutralAmtCls = isDark ? 'text-white' : 'text-[#111315]';

  return (
    <section
      aria-label={`Recent activity. ${toCategoriseCount > 0 ? `${toCategoriseCount} to review.` : 'All categorized.'}`}
      className={cn(
        'group relative flex h-full w-full flex-col items-stretch overflow-hidden rounded-[30px] p-4 text-left transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] motion-reduce:transition-none motion-reduce:transform-none',
        isDark ? 'di-dark text-white' : 'di-light text-[#111315]',
        isStacked ? 'gap-3' : 'gap-3.5 sm:flex-row'
      )}
      style={surfaceStyle}
    >
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Recent activity. ${toCategoriseCount > 0 ? `${toCategoriseCount} to review.` : 'All categorized.'} Open activity inspector.`}
        className={cn(
          'absolute inset-0 z-0 cursor-pointer rounded-[30px] focus-visible:outline-2 focus-visible:outline-offset-[-2px]',
          isDark ? 'focus-visible:outline-white/80' : 'focus-visible:outline-[#111315]'
        )}
      />

      {isStacked ? (
        <div className={cn('pointer-events-none relative z-10 flex shrink-0 items-center justify-between gap-3 rounded-[18px] px-3.5 py-2.5', podBg)}>
          <div className="flex min-w-0 items-center gap-2.5">
            <MerchantLogo
              merchant={latest.merchant}
              description={latest.description}
              name={latest.toAccountName || latest.fromAccountName}
              isTransfer={!!latest.isTransfer}
              account={latestAccount}
              size={28}
            />
            <div className="min-w-0">
              <div className={cn('text-[11px] font-bold uppercase tracking-wider', latestNeedsCat ? (isDark ? 'text-amber-300' : 'text-[#B45309]') : isDark ? 'text-white/60' : 'text-[#575C66]')}>
                {latestKindLabel}
              </div>
              <div className={cn('truncate text-xs font-bold', isDark ? 'text-white' : 'text-[#111315]')}>{latestTitle}</div>
              <div className={cn('truncate text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#6C727E]')}>
                {formatRelativeDay(latest.date)}
                {latest.accountName ? ` · ${latest.accountName}` : ''}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <div className={cn('whitespace-nowrap tabular-nums text-[clamp(1rem,1.9vw,1.25rem)] font-bold leading-none tracking-tight', latestAmt > 0 ? positiveAmtCls : neutralAmtCls)}>
              <Amount value={latestAmt} currency={currency} tone="flow" />
            </div>
            {reviewBadge}
          </div>
        </div>
      ) : (
        /* Left Spotlight Pod */
        <div className={cn('pointer-events-none relative z-10 flex shrink-0 flex-col justify-between rounded-[20px] p-3.5 sm:w-[38%] sm:min-w-[168px] sm:max-w-[230px]', podBg)}>
          <div className="flex items-center justify-between gap-2">
            <span className={cn('text-[11px] font-bold uppercase tracking-wider', latestNeedsCat ? (isDark ? 'text-amber-300' : 'text-[#B45309]') : isDark ? 'text-white/60' : 'text-[#575C66]')}>
              {latestKindLabel}
            </span>
            <MerchantLogo
              merchant={latest.merchant}
              description={latest.description}
              name={latest.toAccountName || latest.fromAccountName}
              isTransfer={!!latest.isTransfer}
              account={latestAccount}
              size={26}
            />
          </div>
          <div className="my-2 min-w-0">
            <div className={cn('truncate text-xs font-bold', isDark ? 'text-white' : 'text-[#111315]')}>{latestTitle}</div>
            <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.125rem,1.9vw,1.625rem)] font-bold leading-none tracking-tight', latestAmt > 0 ? positiveAmtCls : neutralAmtCls)}>
              <Amount value={latestAmt} currency={currency} tone="flow" />
            </div>
            <div className={cn('mt-1 truncate text-[11px] font-medium', isDark ? 'text-white/60' : 'text-[#6C727E]')}>
              {formatRelativeDay(latest.date)}
              {latest.accountName ? ` · ${latest.accountName}` : ''}
            </div>
          </div>
          <div>{reviewBadge}</div>
        </div>
      )}

      {/* Right / Bottom Clean Feed */}
      <div className="pointer-events-none relative z-10 flex min-h-0 min-w-0 flex-1 flex-col py-0.5">
        <div className="flex shrink-0 items-center justify-between gap-2 px-1 pb-1">
          <span className={cn('text-[11px] font-bold uppercase tracking-wider', isDark ? 'text-white/60' : 'text-[#575C66]')}>
            Recent activity
          </span>
          <span className="flex items-center gap-2">
            {todaySpent > 0 && (
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums', isDark ? 'bg-white/[0.07] text-white/75' : 'bg-black/[0.05] text-[#474D57]')}>
                Today −<Amount value={todaySpent} currency={currency} />
              </span>
            )}
            <span aria-hidden="true" className={cn('transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none', isDark ? 'text-white/60 group-hover:text-white' : 'text-[#8A909B] group-hover:text-[#111315]')}>
              <Icon name="ChevronRight" size={16} />
            </span>
          </span>
        </div>
        {feedRows}
      </div>
    </section>
  );
};
