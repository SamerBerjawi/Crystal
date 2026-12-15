import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  BillPayment,
  Budget,
  Category,
  EnableBankingConnection,
  FinancialGoal,
  Invoice,
  RecurringTransaction,
  Transaction,
  Warrant,
} from '../../types';
import { computeAccountLiquidity } from '../../utils/forecastLiquidity';
import { NO_ASSUMPTIONS, forecastFromData, forecastScopeAccounts, rangeEnd } from '../../utils/forecastModel';
import {
  WORKFLOW_TEMPLATES,
  buildFollowUpTaskFromIssue,
  buildPrivacySafeWorkflowAlerts,
  completeWorkflowCycle,
  detectCriticalGlobalActionIssues,
  detectFinancialActionIssues,
  partitionActionIssues,
  resolveWorkflowConfigs,
} from '../../utils/financialActionCenter';
import { makeConverter } from '../../utils/scheduleModel';

const TODAY = new Date('2026-06-15T12:00:00Z');
const CONVERT = makeConverter('EUR');

const CATS: Category[] = [
  { id: 'cat-food', name: 'Food', color: '#2F6F4E', classification: 'expense', subCategories: [] },
  { id: 'cat-sub', name: 'Subscriptions', color: '#D97706', classification: 'expense', subCategories: [] },
];

const mkAcc = (id: string, type: Account['type'], balance: number, extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  type,
  currency: 'EUR',
  balance,
  includeInAnalytics: true,
  status: 'open',
  ...extra,
});

function buildAllScenarioInputs() {
  const checking = mkAcc('acc-chk', 'Checking', 200);
  const zeroMinDebt = mkAcc('acc-zero', 'Other Liabilities', -1000, { interestRate: 0, monthlyPayment: 0 });
  const negAmortLoan = mkAcc('acc-loan', 'Loan', -50000, { interestRate: 6, monthlyPayment: 150 }); // interest ~250/mo > 150

  const accounts: Account[] = [checking, zeroMinDebt, negAmortLoan];
  const billsAndPayments: BillPayment[] = [
    {
      id: 'bill-overdue',
      type: 'payment',
      description: 'Electric Bill',
      amount: -350,
      currency: 'EUR',
      dueDate: '2026-06-05',
      category: 'Utilities',
      status: 'unpaid',
      accountId: 'acc-chk',
    },
    // Ambiguous possible duplicate pair
    {
      id: 'bill-dup-1',
      type: 'payment',
      description: 'Water Utility',
      amount: -80,
      currency: 'EUR',
      dueDate: '2026-06-25',
      category: 'Utilities',
      status: 'unpaid',
      accountId: 'acc-chk',
    },
    {
      id: 'bill-dup-2',
      type: 'payment',
      description: 'Water Utility',
      amount: -80,
      currency: 'EUR',
      dueDate: '2026-06-25',
      category: 'Utilities',
      status: 'unpaid',
      accountId: 'acc-chk',
    },
  ];

  const recurringTransactions: RecurringTransaction[] = [
    // Missing funding account
    {
      id: 'rt-no-acc',
      description: 'Garage Rent',
      amount: -120,
      currency: 'EUR',
      category: 'Housing',
      type: 'expense',
      frequency: 'monthly',
      weekendAdjustment: 'on',
      startDate: '2026-01-01',
      nextDueDate: '2026-06-28',
      accountId: 'missing-acc-id',
    },
    // Subscription renewal within 14d
    {
      id: 'rt-sub',
      description: 'Cloud Suite Pro',
      merchant: 'Cloud Suite',
      amount: -49,
      currency: 'EUR',
      category: 'Subscriptions',
      type: 'expense',
      frequency: 'monthly',
      weekendAdjustment: 'on',
      startDate: '2026-01-01',
      nextDueDate: '2026-06-22',
      accountId: 'acc-chk',
    },
    // Explicit allowance that overran in current period [2026-06-10, 2026-06-17)
    {
      id: 'rt-allow',
      description: 'Groceries Allowance',
      amount: -100,
      currency: 'EUR',
      category: 'Food',
      type: 'expense',
      frequency: 'weekly',
      weekendAdjustment: 'on',
      startDate: '2026-06-03',
      nextDueDate: '2026-06-10',
      accountId: 'acc-chk',
      spendingAllowance: { kind: 'allowance', mode: 'manual' },
    },
  ];

  const transactions: Transaction[] = [
    {
      id: 'tx-food-1',
      accountId: 'acc-chk',
      date: '2026-06-14',
      description: 'Supermarket',
      category: 'Food',
      type: 'expense',
      amount: -185,
      currency: 'EUR',
    },
  ];

  const budgets: Budget[] = [
    { id: 'b-food', categoryId: 'cat-food', categoryName: 'Food', amount: 180, currency: 'EUR', period: 'monthly' },
  ];

  const invoices: Invoice[] = [
    {
      id: 'inv-1',
      type: 'invoice',
      direction: 'received',
      number: 'INV-2026-09',
      date: '2026-05-01',
      dueDate: '2026-06-01',
      entityName: 'Roofing Co',
      currency: 'EUR',
      items: [],
      subtotal: 600,
      taxAmount: 0,
      total: 600,
      status: 'overdue',
    },
  ];

  const warrants: Warrant[] = [
    {
      id: 'war-1',
      isin: 'BE0001',
      name: 'RSU Tax Tranche',
      grantDate: '2025-01-10',
      quantity: 100,
      grantPrice: 50,
      taxPayments: [
        { id: 'term-1', label: 'Final tax', percentage: 100, amount: 900, dueDate: '2026-06-10', status: 'pending', currency: 'EUR' },
      ],
    },
  ];

  const financialGoals: FinancialGoal[] = [
    {
      id: 'g-emergency',
      name: 'Emergency Fund',
      type: 'one-time',
      transactionType: 'expense',
      amount: 5000,
      currentAmount: 500,
      currency: 'EUR',
      date: '2026-07-10',
    },
  ];

  const connections: EnableBankingConnection[] = [
    {
      id: 'eb-1',
      applicationId: 'app-1',
      countryCode: 'BE',
      accounts: [],
      selectedBank: 'KBC Bank',
      status: 'ready',
      sessionExpiresAt: '2026-06-12T00:00:00Z',
    },
  ];

  const scope = forecastScopeAccounts(accounts);
  const projection = forecastFromData(
    {
      recurring: recurringTransactions,
      overrides: [],
      bills: billsAndPayments,
      invoices,
      categories: CATS,
      accounts,
      transactions,
      loanPaymentOverrides: {},
    },
    scope,
    financialGoals,
    ['g-emergency'],
    TODAY,
    rangeEnd('90', TODAY),
    CONVERT,
    NO_ASSUMPTIONS,
    { globalCushion: 0 },
  );
  const liquidity = computeAccountLiquidity({
    projection,
    accounts: scope,
    globalCushion: 0,
    convert: CONVERT,
  });

  return {
    accounts,
    transactions,
    recurringTransactions,
    billsAndPayments,
    invoices,
    warrants,
    budgets,
    financialGoals,
    activeGoalIds: new Set(['g-emergency']),
    expenseCategories: CATS,
    enableBankingConnections: connections,
    projection,
    liquidity,
  };
}

test('P7-01 / A80: detects all 10 source categories cleanly without duplicates and clears when source resolves', () => {
  const input = buildAllScenarioInputs();
  const issues1 = detectFinancialActionIssues({ ...input, today: TODAY });
  const issues2 = detectFinancialActionIssues({ ...input, today: TODAY });

  // Strict deduplication & determinism (A80)
  assert.deepEqual(
    issues1.map(i => i.issueKey),
    issues2.map(i => i.issueKey),
  );
  assert.equal(new Set(issues1.map(i => i.issueKey)).size, issues1.length);

  const cats = new Set(issues1.map(i => i.category));
  for (const expected of [
    'shortage',
    'missing-account',
    'overdue-payment',
    'tax',
    'loan-discrepancy',
    'estimate-overrun',
    'budget-warning',
    'goal-underfunding',
    'subscription',
    'stale-data',
  ] as const) {
    assert.ok(cats.has(expected), `Missing detected issue category: ${expected}`);
  }

  // Budget warning never alters Forecast (informational disclosure included)
  const budgetIssue = issues1.find(i => i.category === 'budget-warning')!;
  assert.ok(budgetIssue.detail.includes('does not alter Forecast'));

  // Resolve overdue Electric Bill -> issue disappears automatically without touching other issues (A80)
  const resolvedBills = input.billsAndPayments.map(b =>
    b.id === 'bill-overdue' ? { ...b, status: 'paid' as const, paidDate: '2026-06-15' } : b,
  );
  const afterClear = detectFinancialActionIssues({
    ...input,
    billsAndPayments: resolvedBills,
    today: TODAY,
  });
  assert.ok(issues1.some(i => i.issueKey === 'overdue:bill:bill-overdue'));
  assert.ok(!afterClear.some(i => i.issueKey === 'overdue:bill:bill-overdue'));
});

test('P7-01 / A79: creating and completing a follow-up Task leaves underlying financial obligations unpaid', () => {
  const input = buildAllScenarioInputs();
  const issues = detectFinancialActionIssues({ ...input, today: TODAY });
  const billIssue = issues.find(i => i.issueKey === 'overdue:bill:bill-overdue')!;
  assert.ok(billIssue);

  const taskDraft = buildFollowUpTaskFromIssue(billIssue);
  assert.equal(taskDraft.sourceIssueKey, 'overdue:bill:bill-overdue');
  assert.equal(taskDraft.status, 'To Do');
  assert.equal(taskDraft.linkedPage, 'Schedule & Bills');

  // Even when the user checks off the reminder task as Done, source bill status stays 'unpaid' and issue remains active
  const completedTask = { id: 'task-1', ...taskDraft, status: 'Done' as const };
  assert.equal(completedTask.status, 'Done');
  assert.equal(input.billsAndPayments[0].status, 'unpaid');
  const reEvaluated = detectFinancialActionIssues({ ...input, today: TODAY });
  assert.ok(reEvaluated.some(i => i.issueKey === 'overdue:bill:bill-overdue'));
});

test('P7-01: partitionActionIssues handles dismiss and time-bounded snooze cleanly', () => {
  const input = buildAllScenarioInputs();
  const issues = detectFinancialActionIssues({ ...input, today: TODAY });
  const k1 = issues[0].issueKey;
  const k2 = issues[1].issueKey;

  const part1 = partitionActionIssues({
    issues,
    dismissals: { [k1]: '2026-06-15T10:00:00Z' },
    snoozes: { [k2]: '2026-06-20' }, // still snoozed on 2026-06-15
    today: TODAY,
  });
  assert.equal(part1.dismissed.map(i => i.issueKey).includes(k1), true);
  assert.equal(part1.snoozed.map(i => i.issueKey).includes(k2), true);
  assert.equal(part1.active.some(i => i.issueKey === k1 || i.issueKey === k2), false);

  // Once wake date passes, snoozed issue returns cleanly to Active
  const partAfterWake = partitionActionIssues({
    issues,
    dismissals: { [k1]: '2026-06-15T10:00:00Z' },
    snoozes: { [k2]: '2026-06-20' },
    today: new Date('2026-06-20T12:00:00Z'),
  });
  assert.equal(partAfterWake.active.some(i => i.issueKey === k2), true);
  assert.equal(partAfterWake.snoozed.length, 0);
});

test('P7-02: recurring workflow templates complete idempotently and workflow alerts hide monetary amounts by default', () => {
  assert.equal(WORKFLOW_TEMPLATES.length, 6);
  const workflows = resolveWorkflowConfigs(undefined, TODAY).map(w =>
    w.id === 'monthly-review' ? { ...w, enabled: true, nextDueDate: '2026-06-14' } : w,
  );

  // First completion advances nextDueDate by 1 month and logs history
  const step1 = completeWorkflowCycle({
    workflows,
    history: [],
    workflowId: 'monthly-review',
    today: TODAY,
  });
  assert.equal(step1.wasDuplicate, false);
  assert.equal(step1.history.length, 1);
  assert.equal(step1.workflows.find(w => w.id === 'monthly-review')!.nextDueDate, '2026-07-15');

  // Re-submitting same original cycle is blocked idempotently (simulate stale button double-submit on original workflows)
  const dup = completeWorkflowCycle({
    workflows,
    history: step1.history,
    workflowId: 'monthly-review',
    today: TODAY,
  });
  assert.equal(dup.wasDuplicate, true);
  assert.equal(dup.history.length, 1);

  // Privacy check: default notifications never expose currency symbols or monetary figures
  const alertsDefault = buildPrivacySafeWorkflowAlerts({
    workflows,
    issues: [
      {
        issueKey: 'shortage:neg:acc-chk',
        category: 'shortage',
        severity: 'critical',
        priorityScore: 95,
        title: 'Checking dips below zero',
        detail: 'Projected low of -€450.00 on 2026-06-20.',
        impactAmount: 450,
        currency: 'EUR',
        dueDate: '2026-06-20',
        isBlocking: true,
        targetPage: 'Forecasting',
        actionLabel: 'Inspect Forecast',
      },
    ],
    dismissedIds: [],
    today: TODAY,
  });
  assert.equal(alertsDefault.length, 2);
  for (const a of alertsDefault) {
    assert.ok(!/€|\$|£|450/.test(a.message), `Private financial amount leaked in default notification: ${a.message}`);
  }
});

test('P7-01 / P7-02 hardening: detects subscription price hikes, loan contract discrepancies, and privacy-safe critical global alerts', () => {
  const input = buildAllScenarioInputs();
  // Add a price-hiked subscription charge (-65 vs scheduled -49) and a contractual Loan schedule mismatch/overdue installment
  const subHikeTx: Transaction = {
    id: 'tx-sub-hike',
    accountId: 'acc-chk',
    date: '2026-06-10',
    description: 'Cloud Suite',
    merchant: 'Cloud Suite',
    category: 'Subscriptions',
    type: 'expense',
    amount: -65,
    currency: 'EUR',
    recurringSourceId: 'rt-sub',
  };
  const contractLoan: Account = mkAcc('acc-contract-loan', 'Loan', -10000, {
    principalAmount: 10000,
    interestRate: 4.5,
    duration: 24,
    loanStartDate: '2026-05-01',
    monthlyPayment: 500, // contractual ~436 vs 500 mismatch AND unpaid past 2026-06-01 installment
  });
  const issues = detectFinancialActionIssues({
    ...input,
    accounts: [...input.accounts, contractLoan],
    transactions: [...input.transactions, subHikeTx],
    today: TODAY,
  });

  assert.ok(issues.some(i => i.issueKey === 'sub:price-hike:rt-sub:2026-06-10'), 'Missing subscription price-hike issue');
  assert.ok(issues.some(i => i.issueKey.startsWith('loan:overdue-installment:acc-contract-loan')), 'Missing contractual overdue loan installment');

  // Lightweight global critical alert feed surfaces critical items without amounts by default
  const criticalGlobal = detectCriticalGlobalActionIssues({
    accounts: [...input.accounts, contractLoan],
    transactions: [...input.transactions, subHikeTx],
    recurringTransactions: input.recurringTransactions,
    billsAndPayments: input.billsAndPayments,
    warrants: input.warrants,
    enableBankingConnections: input.enableBankingConnections,
    today: TODAY,
  });
  assert.ok(criticalGlobal.length >= 2);
  const alerts = buildPrivacySafeWorkflowAlerts({
    workflows: [],
    issues: criticalGlobal,
    dismissedIds: [],
    showAmounts: false,
    today: TODAY,
  });
  assert.ok(alerts.length >= 2);
  for (const a of alerts) {
    assert.ok(!/€|\$|£/.test(a.message), `Global alert leaked private amount: ${a.message}`);
  }
});
