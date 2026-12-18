import type { FinancialData } from '../types';
import { missingRates, toLocalISOString } from '../utils';
import { diagnoseFinancialData } from './dataRemediation';
import { validateTransactionLinks } from './transactionLinks';
import { detectInstrumentCollisions } from './investmentInstruments';
import { replayInvestmentPositions } from './investmentEngine';
import { validateInvestmentConservation } from './investmentRelationships';

/**
 * AT-802: structural data problems, in one list for Accounts. Never a comparison of the bank's balance with Crystal's
 * (no reconciliation, D-AT binding): `loan_balance_divergence` and other divergence findings are left out on purpose.
 * Nothing here changes data; each issue says what to look at. Ids come from the evidence, so a dismissed issue returns
 * only when the evidence changes.
 */
export type DataIssueKind =
  | 'broken_link'
  | 'incomplete_loan'
  | 'missing_rate'
  | 'old_valuation'
  | 'stale_connection'
  | 'uncategorized'
  | 'investment_collision'
  | 'investment_oversell'
  | 'investment_missing_basis'
  | 'investment_orphan_link';

export interface DataIssue {
  id: string;
  kind: DataIssueKind;
  title: string;
  detail: string;
  accountId?: string;
  transactionIds?: string[];
}

const LINK_TITLES: Record<string, string> = {
  'unknown-account': 'Transaction on an account that no longer exists',
  'transfer-leg-count': 'Transfer with a missing or extra side',
  'transfer-same-account': 'Transfer with both sides on one account',
  'transfer-same-direction': 'Transfer with both sides moving the same way',
  'orphan-child': 'Split or combined part without its parent',
  'child-account-mismatch': 'Split part on another account',
  'split-sum': 'Split parts that do not add up',
  'combined-empty': 'Combined entry with nothing in it',
  'loan-components': 'Loan payment split larger than the payment',
};

const VALUATION_MONTHS = 12;
const STALE_SYNC_DAYS = 7;

const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00`);
  date.setDate(date.getDate() + days);
  return toLocalISOString(date);
};

export function dataQualityIssues(data: Pick<FinancialData, 'accounts' | 'transactions'> & Partial<FinancialData>, today: Date, rates?: Record<string, number>): DataIssue[] {
  const day = toLocalISOString(today);
  const issues: DataIssue[] = [];
  const open = data.accounts.filter(account => account.status !== 'closed');

  for (const link of validateTransactionLinks(data.transactions, data.accounts)) {
    issues.push({ id: `link:${link.kind}:${link.key}`, kind: 'broken_link', title: LINK_TITLES[link.kind] ?? 'Broken link', detail: link.detail, transactionIds: link.transactionIds });
  }
  for (const finding of diagnoseFinancialData(data as FinancialData, today).findings) {
    if (finding.kind !== 'orphaned_bill_transaction_link' && finding.kind !== 'orphaned_recurring_source_link') continue;
    issues.push({ id: `link:${finding.id}`, kind: 'broken_link', title: finding.title, detail: finding.detail });
  }

  for (const loan of open.filter(account => account.type === 'Loan')) {
    const missing = [
      !loan.principalAmount && 'amount borrowed',
      loan.interestRate == null && 'interest rate',
      !loan.duration && 'term',
      !loan.loanStartDate && 'start date',
    ].filter(Boolean) as string[];
    if (missing.length) issues.push({ id: `loan:${loan.id}:${missing.join(',')}`, kind: 'incomplete_loan', title: `${loan.name} has no full schedule`, detail: `Add the ${missing.join(', ')} so its payments can be planned.`, accountId: loan.id });
  }

  const used = [...open.map(account => account.currency), ...data.transactions.map(tx => tx.currency)];
  for (const code of missingRates(used, rates)) {
    issues.push({ id: `rate:${code}`, kind: 'missing_rate', title: `No exchange rate for ${code}`, detail: `Totals that include ${code} leave it out until a rate is set.` });
  }

  const cutoff = new Date(today);
  cutoff.setMonth(cutoff.getMonth() - VALUATION_MONTHS);
  const valuationCutoff = toLocalISOString(cutoff);
  for (const asset of open.filter(account => account.type === 'Property' || account.type === 'Vehicle')) {
    if (asset.type === 'Vehicle' && asset.ownership === 'Company') continue;
    const last = [...(asset.priceHistory ?? []).map(item => item.date), asset.purchaseDate ?? ''].filter(Boolean).sort().at(-1);
    if (!last || last < valuationCutoff) {
      issues.push({ id: `valuation:${asset.id}:${last ?? 'none'}`, kind: 'old_valuation', title: `${asset.name} has not been valued in over a year`, detail: last ? `Last value from ${last}. Add a valuation when you have one.` : 'No valuation yet. Add one when you have it.', accountId: asset.id });
    }
  }

  for (const connection of data.enableBankingConnections ?? []) {
    const name = connection.selectedBank || 'Bank connection';
    const expired = !!connection.sessionExpiresAt && connection.sessionExpiresAt.slice(0, 10) < day;
    const last = connection.lastSyncedAt?.slice(0, 10);
    if (connection.status === 'requires_update' || expired) {
      issues.push({ id: `connection:${connection.id}:renew:${connection.sessionExpiresAt ?? connection.status}`, kind: 'stale_connection', title: `${name} needs to be renewed`, detail: 'The bank stopped sharing data. Renew it in Connections; nothing already imported changes.' });
    } else if (connection.status === 'ready' && last && addDays(last, STALE_SYNC_DAYS) < day) {
      issues.push({ id: `connection:${connection.id}:sync:${last}`, kind: 'stale_connection', title: `${name} has not synced since ${last}`, detail: 'Sync it from Connections when you want newer transactions.' });
    }
  }

  const uncategorized = data.transactions.filter(tx => !tx.isPending && !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent && tx.date.slice(0, 10) <= day && !tx.category?.trim());
  if (uncategorized.length) {
    issues.push({ id: `uncategorized:${uncategorized.length}`, kind: 'uncategorized', title: `${uncategorized.length} ${uncategorized.length === 1 ? 'transaction has' : 'transactions have'} no category`, detail: 'File them in the Queue or the Ledger.', transactionIds: uncategorized.map(tx => tx.id) });
  }

  // Investments structural integrity diagnostics (never bank balance comparison)
  const invTxs = data.investmentTransactions ?? [];
  const warrants = data.warrants ?? [];
  if (invTxs.length > 0 || warrants.length > 0) {
    const collisions = detectInstrumentCollisions(
      data.accounts,
      invTxs,
      warrants,
      data.preferences?.investmentPriceConfigs,
      data.preferences?.investmentLibrary,
    );
    for (const col of collisions.filter(c => !c.resolvedInstrumentId)) {
      issues.push({
        id: `inv-col:${col.id}`,
        kind: 'investment_collision',
        title: `Confirm identity for ${col.symbol}`,
        detail: `Symbol ${col.symbol} appears across ${col.reason.replace(/_/g, ' ')}. Review before consolidating.`,
      });
    }

    const replay = replayInvestmentPositions({
      accounts: data.accounts.filter(a => a.type === 'Investment'),
      trades: invTxs,
      warrants,
      today: day,
      library: data.preferences?.investmentLibrary,
      positionGrouping: 'account_and_instrument',
    });
    for (const unres of replay.unresolvedEvents.filter(u => u.reason === 'oversell')) {
      issues.push({
        id: `inv-oversell:${unres.eventId}`,
        kind: 'investment_oversell',
        title: `Oversell on ${unres.symbol} (${unres.date})`,
        detail: unres.detail,
        accountId: unres.accountId,
      });
    }
    for (const pos of replay.positions.filter(p => !p.basisComplete && p.quantity > 0)) {
      issues.push({
        id: `inv-basis:${pos.positionKey}`,
        kind: 'investment_missing_basis',
        title: `Incomplete cost basis for ${pos.symbol}`,
        detail: `One or more acquisition lots on ${pos.symbol} lack verified cost basis or FX rate.`,
        accountId: pos.accountId,
      });
    }
    const conservation = validateInvestmentConservation(data.accounts, data.transactions, invTxs);
    for (const orphan of conservation.orphanCashLinks) {
      issues.push({
        id: `inv-orphan:${orphan.eventId}:${orphan.linkedTransactionId}`,
        kind: 'investment_orphan_link',
        title: `Missing linked cash payment for ${orphan.symbol}`,
        detail: `Investment event ${orphan.eventId} points to deleted transaction ${orphan.linkedTransactionId}.`,
      });
    }
  }

  return issues;
}
