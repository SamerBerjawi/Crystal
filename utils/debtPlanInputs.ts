import type { Account, DebtPlanSettings, LoanPaymentOverrides, Transaction } from '../types';
import { computeLoanBalanceBreakdown, debtFromBalance, convertToMain, generateAmortizationSchedule, toLocalISOString } from '../utils';
import { computeAccountDisplayBalance } from './accountsModel';
import type { DebtInput } from './debtPlan';

export interface PlanDebt extends DebtInput {
  type: Account['type'];
  /** Loans bring their rate and payment from the schedule; other debts need them from you. */
  needsDetails: boolean;
  nativePayment: number;
  /** Whether the user temporarily excluded this debt (e.g., a credit card paid in full monthly). */
  excluded?: boolean;
  /** Whether a manual rate or payment override is active in settings. */
  hasOverride?: boolean;
}

interface Args {
  accounts: Account[];
  transactions: Transaction[];
  loanPaymentOverrides: LoanPaymentOverrides;
  settings: DebtPlanSettings;
  conversionRates?: Record<string, number>;
  referenceDate?: Date;
}

/**
 * Each open loan, credit card with a carried balance, and other liability you owe on, in your main currency.
 * A loan's balance, rate and payment come from its schedule (the next payment still to make), unless overridden;
 * credit cards and other liabilities use overrides or their own APR/rate and minimum/monthly payment fields.
 * Debts you are owed (Lending) are not yours to pay off and are left out.
 */
export const debtsFromAccounts = ({ accounts, transactions, loanPaymentOverrides, settings, conversionRates, referenceDate = new Date() }: Args): PlanDebt[] => {
  const todayStr = toLocalISOString(new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate()));
  const byAccount = new Map<string, Transaction[]>();
  transactions.forEach(tx => { const list = byAccount.get(tx.accountId); if (list) list.push(tx); else byAccount.set(tx.accountId, [tx]); });
  const excludedSet = new Set(settings.excludedIds ?? []);
  const out: PlanDebt[] = [];

  accounts
    .filter(a => a.status !== 'closed' && (a.type === 'Loan' || a.type === 'Credit Card' || a.type === 'Other Liabilities'))
    .forEach(account => {
      const txs = byAccount.get(account.id) ?? [];
      const postedTxs = txs.filter(tx => tx.date.slice(0, 10) <= todayStr);
      const owed = debtFromBalance(account, computeAccountDisplayBalance(account, txs, loanPaymentOverrides, { conversionRates, referenceDate }));
      if (owed < 0.005) return;
      const main = (amount: number) => convertToMain(amount, account.currency, conversionRates);
      const set = settings.overrides?.[account.id];
      const hasOverride = set?.rate !== undefined || set?.payment !== undefined;
      const excluded = excludedSet.has(account.id);

      if (account.type === 'Loan') {
        const accountOverrides = loanPaymentOverrides[account.id] || {};
        const schedule = generateAmortizationSchedule(account, postedTxs, accountOverrides, referenceDate);
        const next = schedule.find(p => (p.status === 'Partial' || p.status === 'Upcoming' || p.status === 'Due' || p.status === 'Overdue') && (p.status === 'Partial' ? (p.remainingAmount ?? 0) > 0.005 : p.totalPayment > 0));
        if (next) {
          const before = next.status === 'Partial'
            ? next.outstandingBalance + (next.remainingPrincipal ?? next.principal)
            : next.outstandingBalance + next.principal;
          const fullBefore = next.outstandingBalance + next.principal;
          const monthlyRate = fullBefore > 0 ? next.interest / fullBefore : 0;
          const derivedRate = monthlyRate * 12 * 100;
          const hasInterestOverride = accountOverrides[next.paymentNumber]?.interest !== undefined;
          const baseRate = (account.interestAmount === undefined && account.interestRate !== undefined && hasInterestOverride)
            ? account.interestRate
            : (account.interestAmount === undefined && account.interestRate !== undefined && before < 100)
              ? account.interestRate
              : derivedRate;
          const basePayment = account.monthlyPayment || next.totalPayment;
          const rate = set?.rate ?? baseRate;
          const payment = set?.payment ?? basePayment;
          out.push({
            id: account.id,
            name: account.name,
            type: account.type,
            balance: main(computeLoanBalanceBreakdown(account, postedTxs, accountOverrides, referenceDate)?.outstandingPrincipal ?? before),
            rate,
            minimum: main(payment), nativePayment: payment,
            needsDetails: payment <= 0,
            excluded,
            hasOverride,
          });
          return;
        }
      }

      const defaultRate = account.type === 'Credit Card'
        ? (account.apr ?? account.interestRate ?? 0)
        : (account.interestRate ?? 0);
      const defaultPayment = account.type === 'Credit Card'
        ? (account.minimumPayment ?? account.monthlyPayment ?? 0)
        : (account.monthlyPayment ?? 0);
      const rate = set?.rate ?? defaultRate;
      const payment = set?.payment ?? defaultPayment;
      out.push({
        id: account.id,
        name: account.name,
        type: account.type,
        balance: main(owed),
        rate,
        minimum: main(payment), nativePayment: payment,
        needsDetails: payment <= 0,
        excluded,
        hasOverride,
      });
    });

  return out.sort((a, b) => b.balance - a.balance);
};
