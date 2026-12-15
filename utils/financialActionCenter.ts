import type {
  Account,
  AppPreferences,
  BillPayment,
  Budget,
  Category,
  Currency,
  EnableBankingConnection,
  FinancialGoal,
  Invoice,
  LoanPaymentOverrides,
  Page,
  RecurringTransaction,
  RecurringTransactionOverride,
  RecurringWorkflowCadence,
  RecurringWorkflowConfig,
  RecurringWorkflowTemplateId,
  Task,
  TaskPriority,
  Transaction,
  Warrant,
  WorkflowCompletionRecord,
} from '../types';
import { convertCurrency, formatCurrency, generateAmortizationSchedule, getMainCurrency, parseLocalDate, round2, safeAdd, toLocalISOString } from '../utils';
import { actualAnalyticsTransactions, collectReversedTransactionIds, collectSplitParentIds } from './balanceEngine';
import { evaluateForecastHealth, type AccountLiquiditySummary } from './forecastLiquidity';
import type { Projection } from './forecastModel';
import { goalCategoryOf, isActiveGoal } from './goalSchedule';
import { projectGoal } from './goalsModel';
import { isSpendingAllowance, reconcileSpendingAllowances, type AllowanceOccurrenceTarget } from './spendingAllowances';
import { addDays, iso } from './scheduleModel';

export type FinancialActionCategory =
  | 'shortage'
  | 'missing-account'
  | 'overdue-payment'
  | 'tax'
  | 'loan-discrepancy'
  | 'estimate-overrun'
  | 'budget-warning'
  | 'goal-underfunding'
  | 'subscription'
  | 'stale-data';

export type FinancialActionSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface FinancialActionIssue {
  /** Stable key used for deduplication, dismissals, snoozes, and automatic source resolution (`A80`). */
  issueKey: string;
  category: FinancialActionCategory;
  severity: FinancialActionSeverity;
  /** Deterministic score driven by impact, deadline proximity, and blocking status. */
  priorityScore: number;
  title: string;
  detail: string;
  /** Financial magnitude in main reporting currency (EUR-normalized). */
  impactAmount: number;
  currency: Currency;
  dueDate?: string;
  isBlocking: boolean;
  targetPage: Page;
  actionLabel: string;
  entityType?: 'goal' | 'bill' | 'account';
  entityId?: string;
  entityName?: string;
}

export interface PartitionedActionIssues {
  active: FinancialActionIssue[];
  snoozed: FinancialActionIssue[];
  dismissed: FinancialActionIssue[];
}

export interface PrivacySafeAlert {
  id: string;
  title: string;
  message: string;
  severity: 'high' | 'default';
  page: Page;
}

export interface WorkflowTemplateMeta {
  id: RecurringWorkflowTemplateId;
  title: string;
  description: string;
  defaultCadence: RecurringWorkflowCadence;
  targetPage: Page;
  actionLabel: string;
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplateMeta[] = [
  {
    id: 'monthly-review',
    title: 'Monthly cash-flow & allowance review',
    description: 'Review forecast liquidity dips, actual vs. estimated allowances, and open bills.',
    defaultCadence: 'monthly',
    targetPage: 'Forecasting',
    actionLabel: 'Open Forecast',
  },
  {
    id: 'annual-plan',
    title: 'Annual seasonal plan & goals refresh',
    description: 'Audit seasonal expenses, sinking funds, and upcoming yearly commitments.',
    defaultCadence: 'yearly',
    targetPage: 'Budget',
    actionLabel: 'Open Budget',
  },
  {
    id: 'tax-prep',
    title: 'Tax Pack & warrant tax preparation',
    description: 'Verify deductible categories, capital gains lots, and remaining warrant tax installments.',
    defaultCadence: 'yearly',
    targetPage: 'Tax Pack',
    actionLabel: 'Open Tax Pack',
  },
  {
    id: 'insurance-renewal',
    title: 'Insurance & policy renewal check',
    description: 'Compare upcoming annual premiums before auto-renewal cancellation windows close.',
    defaultCadence: 'yearly',
    targetPage: 'Subscriptions',
    actionLabel: 'Open Subscriptions',
  },
  {
    id: 'subscription-review',
    title: 'Quarterly subscription & price-hike review',
    description: 'Audit active recurring services, unused memberships, and recent vendor price increases.',
    defaultCadence: 'quarterly',
    targetPage: 'Subscriptions',
    actionLabel: 'Open Subscriptions',
  },
  {
    id: 'loan-verification',
    title: 'Loan balance & rate verification',
    description: 'Reconcile contractual principal/interest terms, rate resets, and early-payoff strategy.',
    defaultCadence: 'semi-annual',
    targetPage: 'Debt Payoff',
    actionLabel: 'Open Debt Payoff',
  },
];

function scoreIssue(params: {
  impactAmount: number;
  dueDate?: string;
  isBlocking: boolean;
  todayStr: string;
}): { score: number; severity: FinancialActionSeverity } {
  const { impactAmount, dueDate, isBlocking, todayStr } = params;
  let score = isBlocking ? 40 : 10;
  const absImpact = Math.abs(impactAmount);
  if (absImpact >= 1000) score += 30;
  else if (absImpact >= 250) score += 20;
  else if (absImpact >= 50) score += 10;
  else if (absImpact > 0) score += 4;

  if (dueDate) {
    const todayMs = parseLocalDate(todayStr).getTime();
    const dueMs = parseLocalDate(dueDate).getTime();
    const days = Math.round((dueMs - todayMs) / 86400000);
    if (days < 0) score += 30;
    else if (days <= 3) score += 24;
    else if (days <= 14) score += 14;
    else if (days <= 45) score += 6;
  }

  const severity: FinancialActionSeverity =
    score >= 75 ? 'critical' : score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
  return { score, severity };
}

function collectCategoryDescendants(categories: readonly Category[], rootName: string): Set<string> {
  const out = new Set<string>([rootName]);
  const visit = (nodes: readonly Category[], matched: boolean) => {
    for (const c of nodes) {
      const hit = matched || c.name === rootName;
      if (hit) out.add(c.name);
      if (c.subCategories?.length) visit(c.subCategories, hit);
    }
  };
  visit(categories, false);
  return out;
}

/**
 * Deterministically inspects Crystal's canonical financial state and returns prioritized,
 * deduplicated source-linked issues across all 10 P7-01 domains (`A79`, `A80`).
 */
export function detectFinancialActionIssues(params: {
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  recurringTransactions: readonly RecurringTransaction[];
  recurringTransactionOverrides?: readonly RecurringTransactionOverride[];
  billsAndPayments: readonly BillPayment[];
  invoices?: readonly Invoice[];
  warrants?: readonly Warrant[];
  budgets?: readonly Budget[];
  financialGoals?: readonly FinancialGoal[];
  activeGoalIds?: ReadonlySet<string>;
  expenseCategories?: readonly Category[];
  enableBankingConnections?: readonly EnableBankingConnection[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  projection: Projection;
  liquidity: AccountLiquiditySummary;
  preferences?: Partial<AppPreferences>;
  today: Date;
}): FinancialActionIssue[] {
  const {
    accounts,
    transactions,
    recurringTransactions,
    recurringTransactionOverrides = [],
    billsAndPayments,
    invoices = [],
    warrants = [],
    budgets = [],
    financialGoals = [],
    activeGoalIds = new Set<string>(),
    expenseCategories = [],
    enableBankingConnections = [],
    loanPaymentOverrides = {},
    projection,
    liquidity,
    preferences,
    today,
  } = params;

  const main = getMainCurrency();
  const rates = preferences?.conversionRates;
  const todayStr = iso(today);
  const byKey = new Map<string, FinancialActionIssue>();
  const addIssue = (raw: Omit<FinancialActionIssue, 'priorityScore' | 'severity'> & { forcedSeverity?: FinancialActionSeverity }) => {
    if (byKey.has(raw.issueKey)) return;
    const { score, severity } = scoreIssue({
      impactAmount: raw.impactAmount,
      dueDate: raw.dueDate,
      isBlocking: raw.isBlocking,
      todayStr,
    });
    byKey.set(raw.issueKey, {
      ...raw,
      priorityScore: score,
      severity: raw.forcedSeverity ?? severity,
    });
  };

  const openAccountIds = new Set(accounts.filter(a => a.status !== 'closed').map(a => a.id));

  // 1. Shortages & 10a. Forecast Health coverage / stale bank sync (reuse ForecastHealth + Liquidity)
  for (const row of liquidity.rows) {
    if (row.belowZero || row.belowFloor) {
      const deficit = Math.abs(Math.min(0, row.belowZero ? row.lowestCash : row.lowestCash - row.perAccountFloor));
      addIssue({
        issueKey: row.belowZero ? `shortage:neg:${row.accountId}` : `shortage:cushion:${row.accountId}`,
        category: 'shortage',
        title: row.belowZero ? `${row.accountName} dips below zero` : `${row.accountName} breaches reserve cushion`,
        detail: row.belowZero
          ? `Projected low of ${formatCurrency(row.lowestCash, main)} on ${row.lowestDate}.`
          : `Lowest projected balance ${formatCurrency(row.lowestCash, main)} falls below reserve floor (${formatCurrency(row.perAccountFloor, main)}) on ${row.lowestDate}.`,
        impactAmount: round2(deficit),
        currency: main,
        dueDate: row.lowestDate,
        isBlocking: row.belowZero,
        targetPage: 'Forecasting',
        actionLabel: 'Inspect Forecast',
        entityType: 'account',
        entityId: row.accountId,
        entityName: row.accountName,
      });
    }
  }

  const health = evaluateForecastHealth({
    projection,
    liquidity,
    accounts: [...accounts],
    recurringTransactions: [...recurringTransactions],
    overrides: [...recurringTransactionOverrides],
    globalCushion: preferences?.safeToSpendCushion ?? 0,
    today,
  });
  for (const hi of health.issues) {
    if (hi.category === 'coverage' || hi.category === 'sync') {
      addIssue({
        issueKey: `health:${hi.id}`,
        category: 'stale-data',
        title: hi.title,
        detail: hi.detail,
        impactAmount: 0,
        currency: main,
        isBlocking: hi.severity === 'critical',
        targetPage: hi.targetPage ?? 'Forecasting',
        actionLabel: hi.actionLabel ?? 'Resolve',
        forcedSeverity: hi.severity === 'critical' ? 'high' : 'medium',
      });
    }
  }

  for (const conn of enableBankingConnections) {
    if (conn.status === 'disconnected' || !conn.sessionExpiresAt) continue;
    const endsMs = new Date(conn.sessionExpiresAt).getTime();
    if (!Number.isFinite(endsMs)) continue;
    const daysLeft = Math.ceil((endsMs - today.getTime()) / 86400000);
    if (daysLeft <= 14) {
      addIssue({
        issueKey: `stale:bank-consent:${conn.id}`,
        category: 'stale-data',
        title: daysLeft <= 0 ? `${conn.selectedBank || 'Bank'} connection expired` : `${conn.selectedBank || 'Bank'} consent expires soon`,
        detail: daysLeft <= 0
          ? 'Reconnect to restore automatic statement syncing.'
          : `Bank access expires in ${daysLeft} day(s).`,
        impactAmount: 0,
        currency: main,
        dueDate: conn.sessionExpiresAt.slice(0, 10),
        isBlocking: daysLeft <= 0,
        targetPage: 'Integrations',
        actionLabel: 'Reconnect bank',
      });
    }
  }

  // 2. Missing or closed source accounts
  for (const rt of recurringTransactions) {
    if (rt.endDate && rt.endDate < todayStr) continue;
    if (!rt.accountId || !openAccountIds.has(rt.accountId)) {
      const val = Math.abs(convertCurrency(rt.amount, rt.currency ?? main, main, rates));
      addIssue({
        issueKey: `missing-account:recurring:${rt.id}`,
        category: 'missing-account',
        title: `Missing funding account for "${rt.description}"`,
        detail: rt.accountId ? 'Linked account is closed or missing; forecast accuracy degrades until reassigned.' : 'Select a checking, savings, or card account so Cash Forecast places this leg correctly.',
        impactAmount: round2(val),
        currency: main,
        dueDate: rt.nextDueDate,
        isBlocking: true,
        targetPage: 'Schedule & Bills',
        actionLabel: 'Assign account',
        entityType: 'bill',
        entityId: rt.id,
        entityName: rt.description,
      });
    }
  }
  for (const bill of billsAndPayments) {
    if (bill.status !== 'unpaid' && bill.status !== 'partial') continue;
    if (bill.accountId && !openAccountIds.has(bill.accountId)) {
      const rem = round2(Math.max(0, Math.abs(bill.amount) - (bill.status === 'partial' ? bill.paidAmount ?? 0 : 0)));
      addIssue({
        issueKey: `missing-account:bill:${bill.id}`,
        category: 'missing-account',
        title: `Closed/missing account on bill "${bill.description}"`,
        detail: 'Assign an active payment account before posting or forecasting settlement.',
        impactAmount: round2(convertCurrency(rem, bill.currency ?? main, main, rates)),
        currency: main,
        dueDate: bill.dueDate,
        isBlocking: true,
        targetPage: 'Schedule & Bills',
        actionLabel: 'Fix bill account',
        entityType: 'bill',
        entityId: bill.id,
        entityName: bill.description,
      });
    }
  }

  // 3. Overdue / ambiguous payments (Bills, Invoices, Overdue Recurring)
  for (const bill of billsAndPayments) {
    if (bill.status !== 'unpaid' && bill.status !== 'partial') continue;
    if (!bill.dueDate || bill.dueDate >= todayStr) continue;
    const rem = round2(Math.max(0, Math.abs(bill.amount) - (bill.status === 'partial' ? bill.paidAmount ?? 0 : 0)));
    if (rem <= 0.005) continue;
    const impact = round2(convertCurrency(rem, bill.currency ?? main, main, rates));
    addIssue({
      issueKey: `overdue:bill:${bill.id}`,
      category: 'overdue-payment',
      title: `Overdue bill: ${bill.description}`,
      detail: `${formatCurrency(rem, bill.currency ?? main)} remaining since ${bill.dueDate}. Post a real payment or mark resolved once settled.`,
      impactAmount: impact,
      currency: main,
      dueDate: bill.dueDate,
      isBlocking: true,
      targetPage: 'Schedule & Bills',
      actionLabel: 'Open Calendar',
      entityType: 'bill',
      entityId: bill.id,
      entityName: bill.description,
    });
  }

  for (const inv of invoices) {
    if (inv.status === 'paid' || inv.status === 'draft' || inv.status === 'rejected') continue;
    const due = inv.dueDate || inv.date;
    if (!due || due >= todayStr) continue;
    const rem = inv.paymentTerms?.length
      ? round2(inv.paymentTerms.filter(t => t.status !== 'paid').reduce((s, t) => s + Math.max(0, t.amount - (t.paidAmount ?? 0)), 0))
      : inv.total;
    if (rem <= 0.005) continue;
    const isPayable = inv.direction === 'received';
    addIssue({
      issueKey: `overdue:invoice:${inv.id}`,
      category: 'overdue-payment',
      title: `Overdue ${isPayable ? 'payable' : 'receivable'} ${inv.number || inv.entityName}`,
      detail: `${inv.entityName} · ${formatCurrency(rem, inv.currency)} past due ${due}.`,
      impactAmount: round2(convertCurrency(rem, inv.currency, main, rates)),
      currency: main,
      dueDate: due,
      isBlocking: isPayable,
      targetPage: 'Quotes & Invoices',
      actionLabel: 'Open Invoices',
    });
  }

  for (const rt of recurringTransactions) {
    if (rt.type === 'income' || rt.pausedAt || isSpendingAllowance(rt)) continue;
    if (!rt.nextDueDate || rt.nextDueDate >= todayStr) continue;
    if (rt.endDate && rt.endDate < rt.nextDueDate) continue;
    const hasRecentMatch = transactions.some(
      tx => tx.recurringSourceId === rt.id && (tx.recurringOccurrenceDate === rt.nextDueDate || tx.date === rt.nextDueDate),
    );
    if (hasRecentMatch) continue;
    const val = round2(Math.abs(convertCurrency(rt.amount, rt.currency ?? main, main, rates)));
    addIssue({
      issueKey: `overdue:recurring:${rt.id}:${rt.nextDueDate}`,
      category: 'overdue-payment',
      title: `Overdue recurring leg: ${rt.description}`,
      detail: `Expected ${rt.nextDueDate} (${formatCurrency(val, main)}). Post or match in Calendar; completing a task does not record payment.`,
      impactAmount: val,
      currency: main,
      dueDate: rt.nextDueDate,
      isBlocking: true,
      targetPage: 'Schedule & Bills',
      actionLabel: 'Reconcile in Calendar',
      entityType: 'bill',
      entityId: rt.id,
      entityName: rt.description,
    });
  }

  // 3b. Ambiguous / duplicate booked candidate check (multiple bills with same due date & amount)
  const seenSig = new Map<string, BillPayment>();
  for (const bill of billsAndPayments) {
    if (bill.status !== 'unpaid' && bill.status !== 'partial') continue;
    const sig = `${bill.dueDate}|${round2(Math.abs(bill.amount))}|${bill.description.trim().toLowerCase()}`;
    const prev = seenSig.get(sig);
    if (prev) {
      addIssue({
        issueKey: `ambiguous:bill-dup:${prev.id}:${bill.id}`,
        category: 'overdue-payment',
        title: `Possible duplicate bill: "${bill.description}"`,
        detail: `Two open bills share ${bill.dueDate} and ${formatCurrency(Math.abs(bill.amount), bill.currency ?? main)}.`,
        impactAmount: round2(convertCurrency(Math.abs(bill.amount), bill.currency ?? main, main, rates)),
        currency: main,
        dueDate: bill.dueDate,
        isBlocking: false,
        targetPage: 'Schedule & Bills',
        actionLabel: 'Review duplicates',
      });
    } else {
      seenSig.set(sig, bill);
    }
  }

  // 4. Warrant taxes unpaid/overdue
  for (const w of warrants) {
    for (const term of w.taxPayments ?? []) {
      if (term.status === 'paid') continue;
      const rem = round2(Math.max(0, term.amount - (term.paidAmount ?? 0)));
      if (rem <= 0.005) continue;
      const isOverdue = !!term.dueDate && term.dueDate < todayStr;
      const termCur = term.currency ?? w.taxCurrency ?? w.grantCurrency ?? main;
      const impact = round2(convertCurrency(rem, termCur, main, rates));
      const horizonCutoff = iso(addDays(today, 30));
      if (!isOverdue && term.dueDate > horizonCutoff) continue;
      addIssue({
        issueKey: `tax:warrant:${w.id}:${term.id}`,
        category: 'tax',
        title: isOverdue ? `Overdue warrant tax (${w.name})` : `Upcoming warrant tax (${w.name})`,
        detail: `${term.label}: ${formatCurrency(rem, termCur)} due ${term.dueDate}.`,
        impactAmount: impact,
        currency: main,
        dueDate: term.dueDate,
        isBlocking: isOverdue,
        targetPage: 'Tax Pack',
        actionLabel: 'Open Tax Pack',
      });
    }
  }

  // 5. Loan / Debt discrepancies (zero minimum, negative amortization, & contractual schedule checks)
  for (const acc of accounts) {
    if (acc.status === 'closed') continue;
    if (acc.type !== 'Loan' && acc.type !== 'Credit Card' && acc.type !== 'Other Liabilities') continue;
    if (acc.balance >= -0.005) continue;
    const owedMain = round2(convertCurrency(Math.abs(acc.balance), acc.currency, main, rates));
    const ov = preferences?.debtPlan?.overrides?.[acc.id];
    const rate = ov?.rate ?? acc.interestRate ?? acc.apr ?? 0;
    const minPaymentNative = ov?.payment ?? acc.monthlyPayment ?? acc.minimumPayment ?? 0;
    const minPaymentMain = round2(convertCurrency(minPaymentNative, acc.currency, main, rates));
    const monthlyInterest = round2(owedMain * (rate / 100 / 12));
    if (minPaymentNative <= 0.005) {
      addIssue({
        issueKey: `loan:zero-min:${acc.id}`,
        category: 'loan-discrepancy',
        title: `No minimum configured on ${acc.name}`,
        detail: `${formatCurrency(owedMain, main)} stays outstanding unless you configure a payment or target payoff.`,
        impactAmount: owedMain,
        currency: main,
        isBlocking: false,
        targetPage: 'Debt Payoff',
        actionLabel: 'Review Debt Payoff',
        entityType: 'account',
        entityId: acc.id,
        entityName: acc.name,
      });
    } else if (rate > 0 && minPaymentMain <= monthlyInterest + 0.01) {
      addIssue({
        issueKey: `loan:neg-amort:${acc.id}`,
        category: 'loan-discrepancy',
        title: `Negative amortization risk on ${acc.name}`,
        detail: `Configured payment (${formatCurrency(minPaymentMain, main)}/mo) does not exceed monthly interest (${formatCurrency(monthlyInterest, main)}/mo).`,
        impactAmount: owedMain,
        currency: main,
        isBlocking: true,
        targetPage: 'Debt Payoff',
        actionLabel: 'Inspect contract',
        entityType: 'account',
        entityId: acc.id,
        entityName: acc.name,
      });
    }

    if (acc.type === 'Loan' && acc.principalAmount && acc.duration && acc.loanStartDate && acc.interestRate !== undefined) {
      const schedule = generateAmortizationSchedule(acc, [...transactions], loanPaymentOverrides[acc.id] ?? {}, today, todayStr);
      const overdueInst = schedule.find(inst => inst.status === 'Overdue' || (inst.date < todayStr && inst.status !== 'Paid' && inst.status !== 'Deferred'));
      if (overdueInst) {
        const unpaidAmt = overdueInst.remainingAmount ?? overdueInst.totalPayment;
        addIssue({
          issueKey: `loan:overdue-installment:${acc.id}:${overdueInst.date}`,
          category: 'loan-discrepancy',
          title: `Overdue loan installment: ${acc.name}`,
          detail: `Installment #${overdueInst.paymentNumber} (${formatCurrency(unpaidAmt, acc.currency)}) due ${overdueInst.date}.`,
          impactAmount: round2(convertCurrency(unpaidAmt, acc.currency, main, rates)),
          currency: main,
          dueDate: overdueInst.date,
          isBlocking: true,
          targetPage: 'Debt Payoff',
          actionLabel: 'Review loan schedule',
          entityType: 'account',
          entityId: acc.id,
          entityName: acc.name,
        });
      } else if (acc.monthlyPayment && acc.monthlyPayment > 0 && schedule.length > 0) {
        const refInst = schedule.find(inst => inst.date >= todayStr) ?? schedule[0];
        if (Math.abs(refInst.totalPayment - acc.monthlyPayment) > 1) {
          addIssue({
            issueKey: `loan:contract-mismatch:${acc.id}`,
            category: 'loan-discrepancy',
            title: `Loan payment mismatch: ${acc.name}`,
            detail: `Account payment (${formatCurrency(acc.monthlyPayment, acc.currency)}) differs from contractual installment (${formatCurrency(refInst.totalPayment, acc.currency)}).`,
            impactAmount: round2(convertCurrency(Math.abs(refInst.totalPayment - acc.monthlyPayment), acc.currency, main, rates)),
            currency: main,
            dueDate: refInst.date,
            isBlocking: false,
            targetPage: 'Debt Payoff',
            actionLabel: 'Inspect loan terms',
            entityType: 'account',
            entityId: acc.id,
            entityName: acc.name,
          });
        }
      }
    }
  }

  // 6. Spending allowance overruns (P7-01, explicit allowances only)
  const monthKey = todayStr.slice(0, 7);
  const currentAllowances = recurringTransactions.filter(isSpendingAllowance);
  if (currentAllowances.length > 0) {
    const targets: AllowanceOccurrenceTarget[] = currentAllowances.map(rt => {
      const occDate = rt.nextDueDate || todayStr;
      return {
        key: `${rt.id}|${occDate}`,
        source: 'recurring',
        sourceId: rt.id,
        type: 'expense',
        originalDate: occDate,
        date: occDate,
        amount: -Math.abs(rt.amount),
        currency: rt.currency ?? main,
        category: rt.category,
        accountId: rt.accountId,
        status: 'upcoming',
        series: rt,
      };
    });
    const reconciled = reconcileSpendingAllowances(
      targets,
      transactions,
      accounts,
      expenseCategories,
      new Set<string>(),
      todayStr,
    );
    for (const occ of reconciled) {
      const st = occ.allowanceState;
      if (!st || st.overrun <= 0.01 || !occ.series) continue;
      const excessMain = round2(convertCurrency(st.overrun, occ.currency, main, rates));
      addIssue({
        issueKey: `estimate-overrun:${occ.sourceId}:${monthKey}`,
        category: 'estimate-overrun',
        title: `Allowance overrun: ${occ.series.description}`,
        detail: `Actual ${formatCurrency(st.actualSpent, occ.currency)} vs. allowance ${formatCurrency(st.sourceAmount, occ.currency)} in current period.`,
        impactAmount: excessMain,
        currency: main,
        isBlocking: false,
        targetPage: 'Budget',
        actionLabel: 'Review Allowance',
      });
    }
  }

  // 7. Budget warnings (analytics-only; explicitly clarifies zero forecast impact)
  const analyticsTxs = actualAnalyticsTransactions([...transactions], todayStr).filter(
    tx => tx.type === 'expense' && !tx.transferId && !tx.isSplitParent && !tx.isCombinedParent && !tx.isBalanceAdjustment && !tx.isMarketAdjustment && tx.date.startsWith(monthKey),
  );
  for (const b of budgets) {
    if (b.period !== 'monthly' || b.amount <= 0) continue;
    const names = collectCategoryDescendants(expenseCategories, b.categoryName);
    const spent = analyticsTxs
      .filter(tx => names.has(tx.category))
      .reduce((s, tx) => safeAdd(s, convertCurrency(Math.abs(tx.amount), tx.currency, b.currency, rates)), 0);
    const ratio = spent / b.amount;
    if (ratio >= 0.9) {
      const over = round2(Math.max(0, spent - b.amount));
      const impact = round2(convertCurrency(over > 0 ? over : spent * 0.1, b.currency, main, rates));
      addIssue({
        issueKey: `budget-warning:${b.id}:${monthKey}`,
        category: 'budget-warning',
        title: ratio >= 1 ? `Budget exceeded: ${b.categoryName}` : `Budget near limit: ${b.categoryName}`,
        detail: `${Math.round(ratio * 100)}% used (${formatCurrency(spent, b.currency)} / ${formatCurrency(b.amount, b.currency)}). Informational limit only — does not alter Forecast.`,
        impactAmount: impact,
        currency: main,
        isBlocking: false,
        targetPage: 'Budget',
        actionLabel: 'Open Budget',
      });
    }
  }

  // 8. Goal underfunding
  const goalsById = new Map(financialGoals.map(g => [g.id, g]));
  const activeGoalSet = new Set(activeGoalIds);
  for (const g of financialGoals) {
    if (!isActiveGoal(g, goalsById, activeGoalSet)) continue;
    if (goalCategoryOf(g) === 'income' || !g.date || g.date <= todayStr) continue;
    const proj = projectGoal(g, today);
    if ((proj.status === 'off-track' || proj.status === 'at-risk' || proj.status === 'no-plan') && proj.remaining > 0.01) {
      const gapMain = round2(convertCurrency(proj.remaining, g.currency, main, rates));
      addIssue({
        issueKey: `goal-underfunded:${g.id}`,
        category: 'goal-underfunding',
        title: `Goal underfunded: ${g.name}`,
        detail: `${formatCurrency(proj.remaining, g.currency)} remaining before ${g.date} (${proj.status === 'no-plan' ? 'no contribution schedule' : 'projected behind schedule'}).`,
        impactAmount: gapMain,
        currency: main,
        dueDate: g.date,
        isBlocking: false,
        targetPage: 'Goals',
        actionLabel: 'Open Goals',
        entityType: 'goal',
        entityId: g.id,
        entityName: g.name,
      });
    }
  }

  // 9. Subscription renewals (within 14 days) & price increases (last 45 days)
  const renewLimit = iso(addDays(today, 14));
  const priceWindowStart = iso(addDays(today, -45));
  const reversedIds = collectReversedTransactionIds([...transactions]);
  const splitParentIds = collectSplitParentIds(transactions);
  const normSubText = (s?: string) => (s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const recentSubExpenses = transactions
    .filter(
      tx =>
        tx.type === 'expense' &&
        !tx.isPending &&
        !tx.transferId &&
        !reversedIds.has(tx.id) &&
        !splitParentIds.has(tx.id) &&
        tx.date >= priceWindowStart &&
        tx.date <= todayStr,
    )
    .sort((a, b) => b.date.localeCompare(a.date));

  for (const rt of recurringTransactions) {
    if (rt.type !== 'expense' || rt.pausedAt) continue;
    const isSub = (rt.frequency === 'yearly' || rt.frequency === 'monthly' || rt.frequency === 'weekly')
      && (rt.category?.toLowerCase().includes('subscription') || !!rt.merchant);
    if (!isSub) continue;

    if (rt.nextDueDate && rt.nextDueDate >= todayStr && rt.nextDueDate <= renewLimit) {
      const val = round2(Math.abs(convertCurrency(rt.amount, rt.currency ?? main, main, rates)));
      addIssue({
        issueKey: `sub:renewal:${rt.id}:${rt.nextDueDate}`,
        category: 'subscription',
        title: `Upcoming renewal: ${rt.merchant || rt.description}`,
        detail: `${formatCurrency(Math.abs(rt.amount), rt.currency ?? main)} expected ${rt.nextDueDate}.`,
        impactAmount: val,
        currency: main,
        dueDate: rt.nextDueDate,
        isBlocking: false,
        targetPage: 'Subscriptions',
        actionLabel: 'Open Subscriptions',
        entityType: 'bill',
        entityId: rt.id,
        entityName: rt.merchant || rt.description,
      });
    }

    const expectedNative = round2(Math.abs(rt.amount));
    if (expectedNative > 0) {
      const targetName = normSubText(rt.merchant || rt.description);
      const latestMatch = recentSubExpenses.find(tx => {
        if (tx.recurringSourceId === rt.id) return true;
        if (!targetName) return false;
        const txName = normSubText(tx.merchant || tx.description);
        return txName === targetName || (txName.length >= 4 && targetName.includes(txName));
      });
      if (latestMatch) {
        const seriesCur = rt.currency ?? main;
        const actualInSeriesCur = round2(convertCurrency(Math.abs(latestMatch.amount), latestMatch.currency, seriesCur, rates));
        const increase = round2(actualInSeriesCur - expectedNative);
        if (increase >= 0.5 && actualInSeriesCur > expectedNative * 1.01) {
          addIssue({
            issueKey: `sub:price-hike:${rt.id}:${latestMatch.date.slice(0, 10)}`,
            category: 'subscription',
            title: `Price increase detected: ${rt.merchant || rt.description}`,
            detail: `Charged ${formatCurrency(actualInSeriesCur, seriesCur)} on ${latestMatch.date.slice(0, 10)} vs. scheduled ${formatCurrency(expectedNative, seriesCur)}.`,
            impactAmount: round2(convertCurrency(increase, seriesCur, main, rates)),
            currency: main,
            dueDate: rt.nextDueDate,
            isBlocking: false,
            targetPage: 'Subscriptions',
            actionLabel: 'Review price change',
            entityType: 'bill',
            entityId: rt.id,
            entityName: rt.merchant || rt.description,
          });
        }
      }
    }
  }

  return [...byKey.values()].sort((a, b) => b.priorityScore - a.priorityScore || a.issueKey.localeCompare(b.issueKey));
}

/**
 * Separates detected open issues into Active, Snoozed (until `wakeDate > today`), and Dismissed.
 * Any issue whose source condition cleared is automatically absent (`A80`).
 */
export function partitionActionIssues(params: {
  issues: readonly FinancialActionIssue[];
  dismissals?: Record<string, string>;
  snoozes?: Record<string, string>;
  today: Date;
}): PartitionedActionIssues {
  const { issues, dismissals = {}, snoozes = {}, today } = params;
  const todayStr = iso(today);
  const active: FinancialActionIssue[] = [];
  const snoozed: FinancialActionIssue[] = [];
  const dismissed: FinancialActionIssue[] = [];

  for (const issue of issues) {
    if (dismissals[issue.issueKey]) {
      dismissed.push(issue);
      continue;
    }
    const wake = snoozes[issue.issueKey];
    if (wake && wake > todayStr) {
      snoozed.push(issue);
      continue;
    }
    active.push(issue);
  }
  return { active, snoozed, dismissed };
}

/** Builds default workflow list merged cleanly with saved preferences (`P7-02`). */
export function resolveWorkflowConfigs(
  saved: readonly RecurringWorkflowConfig[] | undefined,
  today: Date,
): RecurringWorkflowConfig[] {
  const savedById = new Map((saved ?? []).map(w => [w.id, w]));
  const defaultDue = iso(addDays(today, 7));
  return WORKFLOW_TEMPLATES.map(tpl => {
    const existing = savedById.get(tpl.id);
    return existing
      ? { ...existing }
      : {
          id: tpl.id,
          title: tpl.title,
          cadence: tpl.defaultCadence,
          targetPage: tpl.targetPage,
          enabled: false,
          nextDueDate: defaultDue,
        };
  });
}

export function advanceWorkflowDueDate(fromDate: string, cadence: RecurringWorkflowCadence): string {
  const d = parseLocalDate(fromDate);
  const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : cadence === 'semi-annual' ? 6 : 12;
  const next = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
  return iso(next);
}

/**
 * Idempotently completes a recurring workflow cycle for its `periodKey` (`YYYY-MM` / due-date cycle):
 * repeating completion in the same cycle does not double-log or skip an extra period (`P7-02`).
 */
export function completeWorkflowCycle(params: {
  workflows: readonly RecurringWorkflowConfig[];
  history: readonly WorkflowCompletionRecord[];
  workflowId: RecurringWorkflowTemplateId;
  today: Date;
}): {
  workflows: RecurringWorkflowConfig[];
  history: WorkflowCompletionRecord[];
  wasDuplicate: boolean;
} {
  const { workflows, history, workflowId, today } = params;
  const todayStr = iso(today);
  const nowIso = new Date().toISOString();
  const target = workflows.find(w => w.id === workflowId);
  if (!target) {
    return { workflows: [...workflows], history: [...history], wasDuplicate: true };
  }

  const periodKey = `${workflowId}:${target.nextDueDate}`;
  if (history.some(h => h.periodKey === periodKey)) {
    return { workflows: [...workflows], history: [...history], wasDuplicate: true };
  }

  const nextDue = advanceWorkflowDueDate(target.nextDueDate <= todayStr ? todayStr : target.nextDueDate, target.cadence);
  const nextWorkflows = workflows.map(w =>
    w.id === workflowId
      ? { ...w, nextDueDate: nextDue, lastCompletedAt: nowIso }
      : w,
  );
  const nextHistory: WorkflowCompletionRecord[] = [
    {
      id: `wf-done-${workflowId}-${target.nextDueDate}`,
      workflowId,
      completedDate: todayStr,
      completedAt: nowIso,
      periodKey,
    },
    ...history,
  ].slice(0, 200);

  return { workflows: nextWorkflows, history: nextHistory, wasDuplicate: false };
}

/**
 * Generates shared in-app workflow & action alerts WITHOUT financial amounts in notification text
 * unless explicitly requested (`P7-02`: no unsolicited external delivery, privacy by default).
 */
export function buildPrivacySafeWorkflowAlerts(params: {
  workflows: readonly RecurringWorkflowConfig[];
  issues: readonly FinancialActionIssue[];
  dismissedIds: readonly string[];
  showAmounts?: boolean;
  today: Date;
}): PrivacySafeAlert[] {
  const { workflows, issues, dismissedIds, showAmounts = false, today } = params;
  const dismissedSet = new Set(dismissedIds);
  const alerts: PrivacySafeAlert[] = [];
  const todayStr = iso(today);
  const soonStr = iso(addDays(today, 3));

  for (const wf of workflows) {
    if (!wf.enabled || wf.nextDueDate > soonStr) continue;
    const id = `workflow-${wf.id}-${wf.nextDueDate}`;
    if (dismissedSet.has(id)) continue;
    const overdue = wf.nextDueDate < todayStr;
    alerts.push({
      id,
      title: wf.title,
      message: overdue
        ? `Check-in due since ${wf.nextDueDate}. Open ${wf.targetPage} to review.`
        : `Scheduled check-in on ${wf.nextDueDate}. Open ${wf.targetPage} to review.`,
      severity: overdue ? 'high' : 'default',
      page: wf.targetPage,
    });
  }

  for (const issue of issues.filter(i => i.severity === 'critical').slice(0, 3)) {
    const id = `action-center-${issue.issueKey}`;
    if (dismissedSet.has(id)) continue;
    alerts.push({
      id,
      title: issue.title,
      message: showAmounts
        ? issue.detail
        : `Critical attention needed in ${issue.targetPage}${issue.dueDate ? ` (due ${issue.dueDate})` : ''}.`,
      severity: 'high',
      page: issue.targetPage,
    });
  }

  return alerts;
}

/** Creates a manual reminder `Task` linked to an Action Center issue without settling the underlying item (`A79`). */
export function buildFollowUpTaskFromIssue(issue: FinancialActionIssue): Omit<Task, 'id'> {
  return {
    title: issue.title,
    description: `${issue.detail} (Task reminder only — marking Done does not mark any payment or obligation settled.)`,
    dueDate: issue.dueDate,
    status: 'To Do',
    priority: (issue.severity === 'critical' || issue.severity === 'high' ? 'High' : issue.severity === 'medium' ? 'Medium' : 'Low') as TaskPriority,
    linkedPage: issue.targetPage,
    ...(issue.entityType ? { linkedEntityType: issue.entityType } : {}),
    ...(issue.entityId ? { linkedEntityId: issue.entityId } : {}),
    ...(issue.entityName ? { linkedEntityName: issue.entityName } : {}),
    sourceIssueKey: issue.issueKey,
  };
}

/**
 * Lightweight critical-issue detector for App-level NotificationCenter (`P7-01` / `P7-02`).
 * Avoids running a 90D forecast projection on every global state tick while surfacing
 * critical overdue obligations, missing funding accounts, loan schedule issues, and expired bank consents.
 */
export function detectCriticalGlobalActionIssues(params: {
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  recurringTransactions: readonly RecurringTransaction[];
  billsAndPayments: readonly BillPayment[];
  warrants?: readonly Warrant[];
  loanPaymentOverrides?: LoanPaymentOverrides;
  enableBankingConnections?: readonly EnableBankingConnection[];
  preferences?: Partial<AppPreferences>;
  today: Date;
}): FinancialActionIssue[] {
  const {
    accounts,
    transactions,
    recurringTransactions,
    billsAndPayments,
    warrants = [],
    loanPaymentOverrides = {},
    enableBankingConnections = [],
    preferences,
    today,
  } = params;
  const main = getMainCurrency();
  const rates = preferences?.conversionRates;
  const todayStr = iso(today);
  const openIds = new Set(accounts.filter(a => a.status !== 'closed').map(a => a.id));
  const raw: FinancialActionIssue[] = [];

  const push = (item: Omit<FinancialActionIssue, 'priorityScore' | 'severity'>) => {
    const { score, severity } = scoreIssue({ impactAmount: item.impactAmount, dueDate: item.dueDate, isBlocking: item.isBlocking, todayStr });
    if (severity === 'critical') raw.push({ ...item, priorityScore: score, severity });
  };

  for (const bill of billsAndPayments) {
    if ((bill.status === 'unpaid' || bill.status === 'partial') && bill.dueDate && bill.dueDate < todayStr) {
      const rem = round2(Math.max(0, Math.abs(bill.amount) - (bill.status === 'partial' ? bill.paidAmount ?? 0 : 0)));
      if (rem > 0.005) {
        push({
          issueKey: `overdue:bill:${bill.id}`,
          category: 'overdue-payment',
          title: `Overdue bill: ${bill.description}`,
          detail: `${formatCurrency(rem, bill.currency ?? main)} remaining since ${bill.dueDate}.`,
          impactAmount: round2(convertCurrency(rem, bill.currency ?? main, main, rates)),
          currency: main,
          dueDate: bill.dueDate,
          isBlocking: true,
          targetPage: 'Schedule & Bills',
          actionLabel: 'Open Calendar',
        });
      }
    }
  }

  for (const rt of recurringTransactions) {
    if (rt.endDate && rt.endDate < todayStr) continue;
    if (!rt.accountId || !openIds.has(rt.accountId)) {
      push({
        issueKey: `missing-account:recurring:${rt.id}`,
        category: 'missing-account',
        title: `Missing funding account for "${rt.description}"`,
        detail: 'Assign an active funding account in Calendar.',
        impactAmount: round2(Math.abs(convertCurrency(rt.amount, rt.currency ?? main, main, rates))),
        currency: main,
        dueDate: rt.nextDueDate,
        isBlocking: true,
        targetPage: 'Schedule & Bills',
        actionLabel: 'Assign account',
      });
    }
  }

  for (const w of warrants) {
    for (const term of w.taxPayments ?? []) {
      if (term.status !== 'paid' && term.dueDate && term.dueDate < todayStr) {
        const rem = round2(Math.max(0, term.amount - (term.paidAmount ?? 0)));
        if (rem > 0.005) {
          const termCur = term.currency ?? w.taxCurrency ?? w.grantCurrency ?? main;
          push({
            issueKey: `tax:warrant:${w.id}:${term.id}`,
            category: 'tax',
            title: `Overdue warrant tax (${w.name})`,
            detail: `${term.label}: ${formatCurrency(rem, termCur)} due ${term.dueDate}.`,
            impactAmount: round2(convertCurrency(rem, termCur, main, rates)),
            currency: main,
            dueDate: term.dueDate,
            isBlocking: true,
            targetPage: 'Tax Pack',
            actionLabel: 'Open Tax Pack',
          });
        }
      }
    }
  }

  for (const acc of accounts) {
    if (acc.status === 'closed' || acc.balance >= -0.005) continue;
    if (acc.type === 'Loan' && acc.principalAmount && acc.duration && acc.loanStartDate && acc.interestRate !== undefined) {
      const schedule = generateAmortizationSchedule(acc, [...transactions], loanPaymentOverrides[acc.id] ?? {}, today, todayStr);
      const overdueInst = schedule.find(inst => inst.status === 'Overdue' || (inst.date < todayStr && inst.status !== 'Paid' && inst.status !== 'Deferred'));
      if (overdueInst) {
        const unpaidAmt = overdueInst.remainingAmount ?? overdueInst.totalPayment;
        push({
          issueKey: `loan:overdue-installment:${acc.id}:${overdueInst.date}`,
          category: 'loan-discrepancy',
          title: `Overdue loan installment: ${acc.name}`,
          detail: `Installment #${overdueInst.paymentNumber} (${formatCurrency(unpaidAmt, acc.currency)}) due ${overdueInst.date}.`,
          impactAmount: round2(convertCurrency(unpaidAmt, acc.currency, main, rates)),
          currency: main,
          dueDate: overdueInst.date,
          isBlocking: true,
          targetPage: 'Debt Payoff',
          actionLabel: 'Review loan schedule',
        });
      }
    }
  }

  for (const conn of enableBankingConnections) {
    if (conn.status !== 'disconnected' && conn.sessionExpiresAt && new Date(conn.sessionExpiresAt).getTime() <= today.getTime()) {
      push({
        issueKey: `stale:bank-consent:${conn.id}`,
        category: 'stale-data',
        title: `${conn.selectedBank || 'Bank'} connection expired`,
        detail: 'Reconnect to restore automatic statement syncing.',
        impactAmount: 0,
        currency: main,
        dueDate: conn.sessionExpiresAt.slice(0, 10),
        isBlocking: true,
        targetPage: 'Integrations',
        actionLabel: 'Reconnect bank',
      });
    }
  }

  return partitionActionIssues({
    issues: raw.sort((a, b) => b.priorityScore - a.priorityScore),
    dismissals: preferences?.actionIssueDismissals,
    snoozes: preferences?.actionIssueSnoozes,
    today,
  }).active;
}
