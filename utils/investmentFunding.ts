import type {
  Account,
  BillPayment,
  Currency,
  RecurringTransaction,
} from '../types';
import { getMainCurrency, round2, safeAdd } from '../utils';

export interface ApprovedFundingItem {
  id: string;
  sourceKind: 'bill' | 'recurring';
  description: string;
  accountId: string;
  accountName: string;
  amountNative: number;
  currency: Currency;
  amountReporting: number;
  nextDueDate: string;
  frequency?: RecurringTransaction['frequency'];
}

export interface ApprovedInvestmentFundingSummary {
  reportingCurrency: Currency;
  items: ApprovedFundingItem[];
  monthlyApprovedRecurringReporting: number;
  upcomingOneTimeTotalReporting: number;
  /** Always true:Crystal never injects unapproved allocation targets, budgets, or historical buy averages into Planning. */
  explicitApprovalRequired: true;
}

const MONTHLY_MULTIPLIER: Record<RecurringTransaction['frequency'], number> = {
  daily: 30,
  weekly: 52 / 12,
  biweekly: 26 / 12,
  monthly: 1,
  yearly: 1 / 12,
};

/**
 * Summarizes ONLY explicitly configured/approved investment contributions & scheduled deposits
 * targeting investment accounts in Planning (`BillPayment` & `RecurringTransaction`).
 */
export function summarizeApprovedInvestmentFunding(input: {
  bills: BillPayment[];
  recurringTransactions: RecurringTransaction[];
  accounts: Account[];
  toEur: (amount: number, currency: Currency) => number;
  reportingCurrency?: Currency;
}): ApprovedInvestmentFundingSummary {
  const reportingCurrency = input.reportingCurrency ?? getMainCurrency();
  const invIds = new Set(input.accounts.filter(a => a.type === 'Investment').map(a => a.id));
  const accById = new Map(input.accounts.map(a => [a.id, a]));
  const items: ApprovedFundingItem[] = [];
  let monthlyApprovedRecurringReporting = 0;
  let upcomingOneTimeTotalReporting = 0;

  for (const bill of input.bills) {
    if (bill.status !== 'unpaid' && bill.status !== 'partial') continue;
    const targetId = bill.type === 'transfer' ? bill.toAccountId : bill.accountId;
    if (!targetId || !invIds.has(targetId)) continue;
    const remainingNative = bill.status === 'partial'
      ? round2(Math.max(0, Math.abs(bill.amount) - (bill.paidAmount ?? 0)))
      : round2(Math.abs(bill.amount));
    if (!(remainingNative > 0)) continue;
    const amountReporting = round2(input.toEur(remainingNative, bill.currency));
    upcomingOneTimeTotalReporting = round2(safeAdd(upcomingOneTimeTotalReporting, amountReporting));
    items.push({
      id: bill.id,
      sourceKind: 'bill',
      description: bill.description,
      accountId: targetId,
      accountName: accById.get(targetId)?.name ?? 'Investment account',
      amountNative: remainingNative,
      currency: bill.currency,
      amountReporting,
      nextDueDate: bill.dueDate,
    });
  }

  for (const rec of input.recurringTransactions) {
    if (rec.pausedAt || rec.isSkipped) continue;
    const targetId = rec.type === 'transfer' ? rec.toAccountId : rec.accountId;
    if (!targetId || !invIds.has(targetId)) continue;
    const amountNative = round2(Math.abs(rec.amount));
    if (!(amountNative > 0)) continue;
    const amountReporting = round2(input.toEur(amountNative, rec.currency));
    const interval = rec.frequencyInterval && rec.frequencyInterval > 0 ? rec.frequencyInterval : 1;
    const factor = (MONTHLY_MULTIPLIER[rec.frequency] ?? 1) / interval;
    monthlyApprovedRecurringReporting = round2(safeAdd(monthlyApprovedRecurringReporting, amountReporting * factor));
    items.push({
      id: rec.id,
      sourceKind: 'recurring',
      description: rec.description,
      accountId: targetId,
      accountName: accById.get(targetId)?.name ?? 'Investment account',
      amountNative,
      currency: rec.currency,
      amountReporting,
      nextDueDate: rec.nextDueDate,
      frequency: rec.frequency,
    });
  }

  return {
    reportingCurrency,
    items: items.sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
    monthlyApprovedRecurringReporting,
    upcomingOneTimeTotalReporting,
    explicitApprovalRequired: true,
  };
}

export function proposeInvestmentContributionCommitment(
  input: {
    id: string;
    description: string;
    amount: number;
    currency: Currency;
    dueDate: string;
    fromCashAccountId: string;
    toInvestmentAccountId: string;
    userApproved: boolean;
  },
  existingBills: BillPayment[]
): { bills: BillPayment[]; commitment: BillPayment; created: boolean } {
  if (!input.userApproved) {
    throw new Error('Investment contribution commitments require explicit user approval before entering Planning.');
  }
  const commitId = `inv-contrib:${input.id}`;
  const existing = existingBills.find(b => b.id === commitId);
  if (existing) {
    return { bills: existingBills, commitment: existing, created: false };
  }
  const commitment: BillPayment = {
    id: commitId,
    description: input.description,
    amount: -round2(Math.abs(input.amount)),
    type: 'transfer',
    currency: input.currency,
    dueDate: input.dueDate,
    status: 'unpaid',
    accountId: input.fromCashAccountId,
    toAccountId: input.toInvestmentAccountId,
    category: 'Investments',
  };
  return {
    bills: [...existingBills, commitment],
    commitment,
    created: true,
  };
}
