import React, { useMemo } from 'react';
import type { Account, Currency, DisplayTransaction } from '../../../types';
import { convertToMain, getMainCurrency, parseLocalDate } from '../../../utils';
import { MerchantLogo } from '../../EntityIcon';
import { Amount } from '../../ui/Money';
import Icon from '../../ui/Icon';
import { useWidgetBox } from '../../ui/WidgetGrid';
import { cn } from '../../../lib/utils';

export interface RecentActivityCardProps {
  transactions: DisplayTransaction[];
  accounts: Account[];
  toCategoriseCount: number;
  currency?: Currency;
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

/** Locked Widget #4 · Recent activity (A2 · Crisp Ceramic Daylight — Spotlight + Clean Feed). */
export const RecentActivityCard: React.FC<RecentActivityCardProps> = ({
  transactions,
  accounts,
  toCategoriseCount,
  currency = getMainCurrency(),
  onInspect,
}) => {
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

  if (transactions.length === 0) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label="Recent activity: no transactions yet"
        className="di-light group flex h-full w-full cursor-pointer flex-col justify-between rounded-[30px] p-6 text-left text-[#161512] transition-transform duration-300 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        style={{
          background: 'linear-gradient(155deg, #FFFFFF 0%, #F5F2EB 100%)',
          boxShadow: '0 20px 44px -20px rgba(0,0,0,0.18), inset 0 1px 0 rgba(255,255,255,0.85)',
        }}
      >
        <div className="flex w-full items-center justify-between">
          <span className="rounded-full bg-black/[0.06] px-3 py-1 text-xs font-semibold text-black/65">Recent activity</span>
          <span aria-hidden="true" className="text-black/55 transition-transform group-hover:translate-x-0.5"><Icon name="ChevronRight" size={16} /></span>
        </div>
        <div className="my-2 space-y-1">
          <p className="text-base font-bold">No transactions yet</p>
          <p className="text-xs text-black/60">Synced and manual transactions will appear here.</p>
        </div>
        <span className="self-start rounded-full bg-[#161512] px-4 py-1.5 text-xs font-bold text-white">+ Add transaction</span>
      </button>
    );
  }

  const latest = transactions[0];
  const latestAccount = (latest.accountId ? accountLookup.get(latest.accountId) : undefined) ?? (latest.accountName ? accountLookup.get(latest.accountName) : undefined);
  const latestTitle = latest.isTransfer
    ? latest.transferLabel || latest.description || `${latest.fromAccountName ?? ''} → ${latest.toAccountName ?? ''}`
    : latest.merchant || latest.description;
  const latestAmt = convertToMain(latest.amount, latest.currency);
  const latestKindLabel = latest.isTransfer ? 'Latest transfer' : latestAmt > 0 ? 'Latest inflow' : 'Latest swipe';

  const availH = box.height > 0 ? (isStacked ? box.height - 135 : box.height - 54) : 200;
  const feedLimit = Math.max(3, Math.min(Math.max(0, transactions.length - 1), Math.floor(availH / 48)));
  const feed = transactions.slice(1, 1 + feedLimit);

  const feedRows = (
    <ul className="no-scrollbar flex min-h-0 flex-1 flex-col divide-y divide-black/[0.08] overflow-y-auto">
      {feed.map(tx => {
        const isTransfer = !!tx.isTransfer;
        const acc = (tx.accountId ? accountLookup.get(tx.accountId) : undefined) ?? (tx.accountName ? accountLookup.get(tx.accountName) : undefined);
        const title = isTransfer
          ? tx.transferLabel || tx.description || `${tx.fromAccountName ?? ''} → ${tx.toAccountName ?? ''}`
          : tx.merchant || tx.description;
        const amt = convertToMain(tx.amount, tx.currency);
        const needsCat = !isTransfer && (!tx.category || tx.category.toLowerCase() === 'uncategorized' || tx.category.toLowerCase() === 'uncategorised');
        return (
          <li key={tx.id} className="flex items-center justify-between gap-2.5 px-1 py-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <MerchantLogo
                merchant={tx.merchant}
                description={tx.description}
                name={tx.toAccountName || tx.fromAccountName}
                isTransfer={isTransfer}
                account={acc}
                size={28}
              />
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold text-[#161512]">{title}</span>
                <span
                  className={cn(
                    'block truncate text-[10px]',
                    needsCat ? 'font-semibold text-amber-700' : 'text-black/56'
                  )}
                >
                  {isTransfer ? 'Transfer' : needsCat ? 'Needs category' : tx.category} · {formatRelativeDay(tx.date)}
                </span>
              </span>
            </span>
            <span
              className={cn(
                'shrink-0 whitespace-nowrap text-xs font-bold tabular-nums',
                amt > 0 && !isTransfer ? 'text-emerald-700' : 'text-[#161512]'
              )}
            >
              <Amount value={amt} currency={currency} tone={isTransfer ? 'plain' : 'flow'} />
            </span>
          </li>
        );
      })}
    </ul>
  );

  const reviewBadge = (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[10px] font-bold',
        toCategoriseCount > 0 ? 'bg-amber-500/20 text-amber-800' : 'bg-emerald-500/15 text-emerald-800'
      )}
    >
      {toCategoriseCount > 0 ? `${toCategoriseCount} to review` : 'All clear'}
    </span>
  );

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label={`Recent activity. ${toCategoriseCount > 0 ? `${toCategoriseCount} to review.` : 'All categorized.'} Open activity inspector.`}
      className={cn(
        'di-light group flex h-full w-full cursor-pointer flex-col items-stretch overflow-hidden rounded-[30px] p-4 text-left text-[#161512] transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.994] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        isStacked ? 'gap-3' : 'gap-3.5 sm:flex-row'
      )}
      style={{
        background: 'linear-gradient(155deg, #FFFFFF 0%, #F5F2EB 100%)',
        boxShadow: '0 20px 44px -20px rgba(0,0,0,0.18), inset 0 1px 0 rgba(255,255,255,0.85)',
      }}
    >
      {isStacked ? (
        <div className="flex shrink-0 items-center justify-between gap-3 rounded-[18px] bg-[#ECE8DF] px-3.5 py-2.5">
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
              <div className="text-[10px] font-bold uppercase tracking-wider text-black/58">
                {latestKindLabel}
              </div>
              <div className="truncate text-xs font-bold text-[#161512]">{latestTitle}</div>
              <div className="truncate text-[10px] font-medium text-black/56">
                {formatRelativeDay(latest.date)}
                {latest.accountName ? ` · ${latest.accountName}` : ''}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <div className={cn('whitespace-nowrap tabular-nums text-[clamp(1rem,1.9vw,1.25rem)] font-bold leading-none tracking-tight', latestAmt > 0 ? 'text-emerald-700' : 'text-[#161512]')}>
              <Amount value={latestAmt} currency={currency} tone="flow" />
            </div>
            {reviewBadge}
          </div>
        </div>
      ) : (
        /* Left Spotlight Pod */
        <div className="flex shrink-0 flex-col justify-between rounded-[20px] bg-[#ECE8DF] p-3.5 sm:w-[38%] sm:min-w-[168px] sm:max-w-[230px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-black/58">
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
            <div className="truncate text-xs font-bold text-[#161512]">{latestTitle}</div>
            <div className={cn('mt-1 whitespace-nowrap tabular-nums text-[clamp(1.125rem,1.9vw,1.625rem)] font-bold leading-none tracking-tight', latestAmt > 0 ? 'text-emerald-700' : 'text-[#161512]')}>
              <Amount value={latestAmt} currency={currency} tone="flow" />
            </div>
            <div className="mt-1 truncate text-[11px] font-medium text-black/58">
              {formatRelativeDay(latest.date)}
              {latest.accountName ? ` · ${latest.accountName}` : ''}
            </div>
          </div>
          <div>{reviewBadge}</div>
        </div>
      )}

      {/* Right / Bottom Clean Feed */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col py-0.5">
        <div className="flex shrink-0 items-center justify-between px-1 pb-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-black/58">
            Recent
          </span>
          <span aria-hidden="true" className="text-black/55 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-black">
            <Icon name="ChevronRight" size={16} />
          </span>
        </div>
        {feedRows}
      </div>
    </button>
  );
};
