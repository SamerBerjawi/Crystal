import type { EnableBankingAccount } from '../types';

/*
 * What a bank shares through open banking (PSD2). A bank only exposes the accounts its PSD2 interface covers, so some
 * products never appear in the account list however the connection is set up. Source: Enable Banking market docs
 * (https://enablebanking.com/docs/markets/be/).
 */

interface CoverageLimit {
  /** Matches the bank name as Enable Banking lists it. */
  bank: RegExp;
  missing: 'Credit Card' | 'Savings';
  note: string;
}

const LIMITS: CoverageLimit[] = [
  {
    bank: /\b(kbc|cbc)\b/i,
    missing: 'Credit Card',
    note: 'KBC, KBC Brussels and CBC don’t share credit card accounts through open banking, so cards can’t be synced. Add the card as a Crystal account and enter or import its transactions. Tip: when connecting or renewing, choose personal or business on KBC’s page before switching to the app — KBC only allows one active consent per login at a time.',
  },
  {
    bank: /\brevolut\b/i,
    missing: 'Credit Card',
    note: 'Revolut credit cards only appear when you complete the bank consent inside the Revolut mobile app (they are hidden in the web consent flow).',
  },
];

const BALANCE_TYPE_LABELS: Record<string, string> = {
  CLBD: 'Closing booked',
  closingBooked: 'Closing booked',
  ITBD: 'Interim booked',
  interimBooked: 'Interim booked',
  XPCD: 'Expected',
  expected: 'Expected',
  ITAV: 'Interim available',
  interimAvailable: 'Interim available',
  FWAV: 'Forward available',
  forwardAvailable: 'Forward available',
  OPBD: 'Opening booked',
  openingBooked: 'Opening booked',
};

/** Human-readable label for an ISO 20022 balance type code. */
export function balanceTypeLabel(type: string | undefined): string | undefined {
  if (!type) return undefined;
  return BALANCE_TYPE_LABELS[type] ?? type;
}

/** A note for the connection card when a product the bank is known not to share is absent from its accounts. */
export function getBankCoverageNote(bankName: string | undefined, accounts: Pick<EnableBankingAccount, 'cashAccountType'>[]): string | null {
  if (!bankName) return null;
  const limit = LIMITS.find(item => item.bank.test(bankName));
  if (!limit) return null;
  const hasCard = accounts.some(account => account.cashAccountType === 'CARD');
  return limit.missing === 'Credit Card' && hasCard ? null : limit.note;
}

const KIND_LABELS: Record<string, string> = { SVGS: 'Savings', CARD: 'Card', LOAN: 'Loan' };

/** Short badge text for accounts that aren't an ordinary current account; undefined for those. */
export function accountKindLabel(cashAccountType: string | undefined): string | undefined {
  return cashAccountType ? KIND_LABELS[cashAccountType.toUpperCase()] : undefined;
}

/** One line per linked account (AT-201): what the last sync did, or why it didn't, and how far back history goes. */
export const accountSyncLine = (account: EnableBankingAccount) => {
  const shortDate = (value: string) => new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const result = account.lastResult;
  const from = account.syncStartDate ? `History from ${shortDate(account.syncStartDate)}` : undefined;
  if (result?.error) return `Didn't sync ${shortDate(result.at)}: ${result.error.slice(0, 120)}`;
  if (!result) return [account.lastSyncedAt ? `Synced ${shortDate(account.lastSyncedAt)}` : 'Not synced yet', from].filter(Boolean).join(' · ');
  const parts = [`${result.added} new`, result.updated ? `${result.updated} updated` : '', result.skippedDeleted ? `${result.skippedDeleted} you deleted kept out` : ''].filter(Boolean);
  return [`Synced ${shortDate(result.at)}: ${parts.join(', ')}`, result.balanceError ? `balance not updated (${result.balanceError.slice(0, 80)})` : '', from].filter(Boolean).join(' · ');
};
