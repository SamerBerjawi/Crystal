import React, { useMemo, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { toast } from 'sonner';
import { useLocalDate } from '../hooks/useLocalDay';
import { Budget, Category, Transaction, Account, AppPreferences, type RecurringTransaction } from '../types';
import { QUICK_CREATE_BUDGET_OPTIONS } from '../constants';
import { formatCurrency, convertToMain, getMainCurrency, round2 } from '../utils';
import BudgetModal from '../components/BudgetModal';
import BudgetRow from '../components/BudgetRow';
import QuickBudgetPreviewModal from '../components/QuickBudgetPreviewModal';
import AllowanceReconciliationPreview from '../components/AllowanceReconciliationPreview';
import SpendingAllowanceModal, { type SpendingAllowanceModalProps } from '../components/SpendingAllowanceModal';
import SpendingAllowancePanel from '../components/SpendingAllowancePanel';
import PageHeader, { type PageStat } from '../components/PageHeader';
import { EntityGlyph } from '../components/EntityIcon';
import { Button, IconButton } from '../components/ui/Actions';
import { Badge, ProgressRing } from '../components/ui/Display';
import { AmountInput, Switch } from '../components/ui/Fields';
import { Menu, type MenuAction } from '../components/ui/Menu';
import Icon from '../components/ui/Icon';
import { Amount } from '../components/ui/Money';
import { ConfirmDialog } from '../components/ui/Overlays';
import { MultiSelect, Select, type PickerOption } from '../components/ui/Pickers';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import { useAccountsContext, useInvoicesContext, usePreferencesContext, useTransactionsContext } from '../contexts/DomainProviders';
import { useBudgetsContext, useCategoryContext, useScheduleContext } from '../contexts/FinancialDataContext';
import { addDays, buildOccurrences, makeConverter, parseAmountInput } from '../utils/scheduleModel';
import { isSpendingAllowance } from '../utils/spendingAllowances';
import {
  analyzeCategorySpending,
  suggestSpendingAllowances,
  type WeeklyAllowanceSuggestion,
} from '../utils/spendingIntelligence';
import {
  allocation,
  annualBudgetPlan,
  applyBudgetRollover,
  averageMonthlySpend,
  budgetAccountIds,
  budgetLines,
  budgetSuggestions,
  dailyAllowance,
  FORECAST_MIN_DAYS,
  forecastMonthEnd,
  monthBounds,
  monthOf,
  monthPace,
  scheduledCategoryContext,
  simulateBudgetAdjustment,
  sortLines,
  spendByCategory,
  spendByCategoryAndAccount,
  summarize,
  unbudgeted,
  type LineSort,
} from '../utils/budgetModel';

interface BudgetingProps {
  budgets?: Budget[];
  transactions?: Transaction[];
  expenseCategories?: Category[];
  saveBudget?: (budgetData: Omit<Budget, 'id'> & { id?: string }) => void;
  deleteBudget?: (id: string) => void;
  accounts?: Account[];
  preferences?: AppPreferences;
}

type Filter = 'all' | 'attention' | 'none';
type BudgetView = 'monthly' | 'annual' | 'allowances';

const VIEWS = [{ id: 'monthly', label: 'Monthly' }, { id: 'annual', label: 'Annual' }, { id: 'allowances', label: 'Allowances' }];
const FILTERS = [{ id: 'all', label: 'All' }, { id: 'attention', label: 'Near or over' }, { id: 'none', label: 'No cap' }];
const SORTS = [{ id: 'used', label: '% used' }, { id: 'left', label: 'Left' }, { id: 'name', label: 'A–Z' }];

const Budgeting: React.FC<BudgetingProps> = ({
  budgets: propsBudgets,
  transactions: propsTransactions,
  expenseCategories: propsExpenseCategories,
  saveBudget: propsSaveBudget,
  deleteBudget: propsDeleteBudget,
  accounts: propsAccounts,
  preferences: propsPreferences,
}) => {
  const contextBudgets = useBudgetsContext();
  const contextCategories = useCategoryContext();
  const contextTransactions = useTransactionsContext();
  const contextAccounts = useAccountsContext();
  const contextPreferences = usePreferencesContext();
  const contextSchedule = useScheduleContext();
  const { invoices } = useInvoicesContext();

  const budgets = propsBudgets || contextBudgets.budgets;
  const transactions = propsTransactions || contextTransactions.transactions;
  const expenseCategories = propsExpenseCategories || contextCategories.expenseCategories;
  const saveBudget = propsSaveBudget || contextBudgets.saveBudget;
  const deleteBudget = propsDeleteBudget || contextBudgets.deleteBudget;
  const accounts = propsAccounts || contextAccounts.accounts;
  const preferences = propsPreferences || contextPreferences.preferences;

  const today = useLocalDate();
  const [view, setView] = useState<BudgetView>('monthly');
  const [currentDate, setCurrentDate] = useState(today);
  const [selectedYear, setSelectedYear] = useState(today.getFullYear());
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);
  const [categoryNameToCreate, setCategoryNameToCreate] = useState<string | undefined>();
  const [quickPeriod, setQuickPeriod] = useState<number | null>(null);
  const [deletingBudget, setDeletingBudget] = useState<Budget | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<LineSort>('used');
  const [rolloverEnabled, setRolloverEnabled] = useState(false);
  const [allowancePrefill, setAllowancePrefill] = useState<SpendingAllowanceModalProps['prefill'] | null>(null);
  const [editingSuggestedAllowance, setEditingSuggestedAllowance] = useState<RecurringTransaction | null>(null);
  const [simBudgetId, setSimBudgetId] = useState<string>('');
  const [simInputText, setSimInputText] = useState<string>('');
  const [simAdjustments, setSimAdjustments] = useState<Record<string, number>>({});

  const handleMonthChange = (offset: number) => {
    setCurrentDate(prev => {
      const newDate = new Date(prev);
      newDate.setDate(1);
      newDate.setMonth(newDate.getMonth() + offset);
      return newDate;
    });
  };

  const allBudgetAccountIds = useMemo(() => budgetAccountIds(accounts), [accounts]);
  const eligibleBudgetAccounts = useMemo(
    () => accounts.filter(a => allBudgetAccountIds.has(a.id)),
    [accounts, allBudgetAccountIds],
  );
  const accountOptions = useMemo<PickerOption[]>(
    () => eligibleBudgetAccounts.map(a => ({ id: a.id, label: a.name, description: a.type })),
    [eligibleBudgetAccounts],
  );
  const accountIds = useMemo(
    () => (selectedAccountIds.length > 0 ? new Set(selectedAccountIds.filter(id => allBudgetAccountIds.has(id))) : allBudgetAccountIds),
    [selectedAccountIds, allBudgetAccountIds],
  );
  const accountNameById = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts]);
  const currentMonth = useMemo(() => monthOf(currentDate), [currentDate]);
  const mainCurrency = getMainCurrency();
  const convert = useMemo(
    () => makeConverter(mainCurrency, preferences.conversionRates),
    [mainCurrency, preferences.conversionRates],
  );

  const handleApplyBatchBudgets = (drafts: (Omit<Budget, 'id'> & { id?: string })[]) => {
    drafts.forEach(draft => saveBudget(draft));
    toast.success(`${drafts.length} ${drafts.length === 1 ? 'budget' : 'budgets'} created or updated from your spending.`);
  };

  const quickOptions = useMemo(() => {
    const preferred = preferences.defaultQuickCreatePeriod || 3;
    return [...QUICK_CREATE_BUDGET_OPTIONS].sort((a, b) => Number(b.value === preferred) - Number(a.value === preferred));
  }, [preferences.defaultQuickCreatePeriod]);

  const currentBounds = useMemo(() => monthBounds(currentMonth), [currentMonth]);
  const spendMap = useMemo(
    () =>
      spendByCategory(transactions, currentBounds, {
        accountIds,
        categories: expenseCategories,
        convert: convertToMain,
      }),
    [transactions, currentBounds, accountIds, expenseCategories]
  );
  const spendByAcctMap = useMemo(
    () =>
      spendByCategoryAndAccount(transactions, currentBounds, {
        accountIds,
        categories: expenseCategories,
        convert: convertToMain,
      }),
    [transactions, currentBounds, accountIds, expenseCategories]
  );

  // What each category usually comes to in a month, over up to the six months before this one. It needs a month and a half of history to mean anything.
  const hasSufficientHistory = useMemo(() => {
    if (transactions.length === 0) return false;
    const earliest = transactions.reduce((min, tx) => (tx.date < min ? tx.date : min), transactions[0].date).slice(0, 10);
    return (new Date(currentBounds.from).getTime() - new Date(earliest).getTime()) / 86400000 >= 45;
  }, [transactions, currentBounds.from]);

  const usualMap = useMemo(() => {
    if (!hasSufficientHistory) return new Map<string, number>();
    return averageMonthlySpend(transactions, currentMonth, 6, { accountIds, categories: expenseCategories, convert: convertToMain });
  }, [hasSufficientHistory, transactions, currentMonth, accountIds, expenseCategories]);

  const prevMonthSpendMap = useMemo(() => {
    const prevDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1);
    return spendByCategory(transactions, monthBounds(monthOf(prevDate)), {
      accountIds,
      categories: expenseCategories,
      convert: convertToMain,
    });
  }, [transactions, currentDate, accountIds, expenseCategories]);

  const historyByCategory = useMemo(() => {
    const result = new Map<string, { label: string; spent: number }[]>();
    const months = [-3, -2, -1].map(offset => {
      const d = new Date(currentDate.getFullYear(), currentDate.getMonth() + offset, 1);
      const label = d.toLocaleString('default', { month: 'short' });
      const map = spendByCategory(transactions, monthBounds(monthOf(d)), {
        accountIds,
        categories: expenseCategories,
        convert: convertToMain,
      });
      return { label, map };
    });
    for (const cat of expenseCategories.filter(c => !c.parentId)) {
      result.set(
        cat.name,
        months.map(m => ({ label: m.label, spent: m.map.get(cat.name) ?? 0 }))
      );
    }
    return result;
  }, [transactions, currentDate, accountIds, expenseCategories]);

  const rolloverResults = useMemo(
    () =>
      applyBudgetRollover(
        budgets,
        prevMonthSpendMap,
        currentMonth,
        (amount, currency) => convertToMain(amount, currency || mainCurrency),
        rolloverEnabled,
        mainCurrency,
      ),
    [budgets, prevMonthSpendMap, currentMonth, rolloverEnabled, mainCurrency],
  );
  const rolloverByBudgetId = useMemo(
    () => new Map(rolloverResults.map(r => [r.budget.id, r])),
    [rolloverResults],
  );
  const effectiveBudgets = useMemo(() => rolloverResults.map(r => r.budget), [rolloverResults]);

  const monthName = currentDate.toLocaleString('default', { month: 'long', year: 'numeric' });
  const pace = monthPace(currentMonth, today);

  const lines = useMemo(
    () => budgetLines(effectiveBudgets, spendMap, (amount, currency) => convertToMain(amount, currency || mainCurrency), pace),
    [effectiveBudgets, spendMap, mainCurrency, pace.when, pace.elapsedPct]
  );
  const budgetSummary = useMemo(() => summarize(lines, spendMap), [lines, spendMap]);
  const totalBudgeted = budgetSummary.budgeted;
  const totalSpent = round2(budgetSummary.spent + budgetSummary.outside);
  const totalRemaining = budgetSummary.remaining;
  const overallProgress = budgetSummary.pct;
  const dailySafeSpend = dailyAllowance(totalRemaining, pace);

  // Read-only scheduled expense context for Budget month-end pace (P3-02): separates fixed recurring bills from variable daily spend.
  const scheduledContext = useMemo(() => {
    const from = new Date(currentMonth.year, currentMonth.month, 1);
    const to = new Date(currentMonth.year, currentMonth.month + 1, 0);
    const occs = buildOccurrences({
      recurring: contextSchedule.recurringTransactions,
      overrides: contextSchedule.recurringTransactionOverrides,
      bills: contextSchedule.billsAndPayments,
      accounts,
      transactions,
      loanPaymentOverrides: contextSchedule.loanPaymentOverrides,
      from,
      to,
      today,
      includeSynthetic: false,
    });
    const budgetedNames = new Set(budgets.map(b => b.categoryName));
    return scheduledCategoryContext(occs, currentBounds, expenseCategories, convert, budgetedNames);
  }, [
    currentMonth,
    currentBounds,
    contextSchedule.recurringTransactions,
    contextSchedule.recurringTransactionOverrides,
    contextSchedule.billsAndPayments,
    contextSchedule.loanPaymentOverrides,
    accounts,
    transactions,
    today,
    budgets,
    expenseCategories,
    convert,
  ]);

  const projectedMonthEnd = useMemo(
    () => forecastMonthEnd(budgetSummary.spent, pace, scheduledContext.budgetedTotal),
    [budgetSummary.spent, pace, scheduledContext.budgetedTotal],
  );

  const essentialTotals = useMemo(() => {
    let essential = 0;
    let discretionary = 0;
    for (const line of lines) {
      if (line.budget.classification === 'essential') essential += line.limit;
      else if (line.budget.classification === 'discretionary') discretionary += line.limit;
    }
    return { essential: round2(essential), discretionary: round2(discretionary) };
  }, [lines]);

  const annualPlan = useMemo(
    () =>
      annualBudgetPlan(
        selectedYear,
        budgets,
        transactions,
        accounts,
        expenseCategories,
        convert,
        today,
        { accountIds },
      ),
    [selectedYear, budgets, transactions, accounts, expenseCategories, convert, today, accountIds],
  );

  const counts = budgetSummary.counts;
  const shares = useMemo(() => allocation(lines), [lines]);
  const suggestions = useMemo(() => {
    const avg3m = averageMonthlySpend(transactions, monthOf(today), 3, {
      accountIds,
      categories: expenseCategories,
      convert: convertToMain,
    });
    return budgetSuggestions(avg3m, budgets, (amount, currency) => convertToMain(amount, currency || getMainCurrency())).slice(0, 4);
  }, [transactions, accountIds, expenseCategories, budgets, today]);
  const categoryOf = (name: string) => expenseCategories.find(category => category.name === name);

  const dismissedSuggestionIds = preferences?.dismissedAllowanceSuggestions ?? [];
  const spendingInsights = useMemo(
    () =>
      analyzeCategorySpending({
        accounts,
        transactions,
        categories: expenseCategories,
        recurringTransactions: contextSchedule.recurringTransactions,
        billsAndPayments: contextSchedule.billsAndPayments,
        convert,
        today,
        accountIds,
      }),
    [accounts, transactions, expenseCategories, contextSchedule.recurringTransactions, contextSchedule.billsAndPayments, convert, today, accountIds],
  );
  const weeklySuggestions = useMemo(
    () => suggestSpendingAllowances(spendingInsights, contextSchedule.recurringTransactions, accounts, convert, dismissedSuggestionIds),
    [spendingInsights, contextSchedule.recurringTransactions, accounts, convert, dismissedSuggestionIds],
  );

  const handleDismissSuggestion = (id: string) => {
    if (!contextPreferences?.setPreferences) return;
    contextPreferences.setPreferences(prev => ({
      ...prev,
      dismissedAllowanceSuggestions: Array.from(new Set([...(prev.dismissedAllowanceSuggestions ?? []), id])),
    }));
    toast('Suggestion dismissed');
  };

  const handleResetSuggestions = () => {
    if (!contextPreferences?.setPreferences) return;
    contextPreferences.setPreferences(prev => ({
      ...prev,
      dismissedAllowanceSuggestions: [],
    }));
    toast.success('Dismissed spending suggestions restored');
  };

  const handleReviewSuggestion = (suggestion: WeeklyAllowanceSuggestion) => {
    if (suggestion.existingAllowanceId) {
      const existing = contextSchedule.recurringTransactions.find(r => r.id === suggestion.existingAllowanceId);
      if (existing) {
        setEditingSuggestedAllowance(existing);
        setAllowancePrefill({
          description: existing.description,
          amount: suggestion.recommendedNativeWeeklyAmount,
          category: suggestion.categoryName,
          accountId: suggestion.accountId,
          frequency: existing.frequency,
          originBudgetCategory: suggestion.categoryName,
        });
        return;
      }
    }
    setEditingSuggestedAllowance(null);
    setAllowancePrefill({
      description: `${suggestion.categoryName} weekly allowance`,
      amount: suggestion.recommendedNativeWeeklyAmount,
      category: suggestion.categoryName,
      accountId: suggestion.accountId,
      frequency: 'weekly',
      originBudgetCategory: suggestion.categoryName,
    });
  };

  const allowancePreviewOccurrences = useMemo(() => {
    if (view !== 'allowances') return [];
    const curMonth = monthOf(today);
    const monthStart = new Date(curMonth.year, curMonth.month, 1);
    const monthEnd = new Date(curMonth.year, curMonth.month + 1, 0);
    const from = addDays(today, -14) < monthStart ? addDays(today, -14) : monthStart;
    const to = addDays(today, 14) > monthEnd ? addDays(today, 14) : monthEnd;
    return buildOccurrences({
      recurring: contextSchedule.recurringTransactions,
      overrides: contextSchedule.recurringTransactionOverrides,
      bills: contextSchedule.billsAndPayments,
      invoices,
      categories: expenseCategories,
      accounts,
      transactions,
      loanPaymentOverrides: contextSchedule.loanPaymentOverrides,
      from,
      to,
      today,
      overdueDays: 31,
      includeSynthetic: false,
    });
  }, [
    view,
    today,
    contextSchedule.recurringTransactions,
    contextSchedule.recurringTransactionOverrides,
    contextSchedule.billsAndPayments,
    contextSchedule.loanPaymentOverrides,
    invoices,
    expenseCategories,
    accounts,
    transactions,
  ]);

  const activeSimBudgetId = simBudgetId && budgets.some(b => b.id === simBudgetId)
    ? simBudgetId
    : (budgets[0]?.id ?? '');

  const budgetSimulation = useMemo(
    () =>
      simulateBudgetAdjustment(
        effectiveBudgets,
        simAdjustments,
        spendMap,
        (amount, currency) => convertToMain(amount, currency || mainCurrency),
        pace,
        contextSchedule.recurringTransactions.filter(isSpendingAllowance),
        mainCurrency,
      ),
    [effectiveBudgets, simAdjustments, spendMap, mainCurrency, pace, contextSchedule.recurringTransactions],
  );

  const shownLines = useMemo(() => {
    if (filter === 'none') return [];
    const sorted = sortLines(lines, sort);
    return filter === 'attention' ? sorted.filter(line => line.status === 'over' || line.status === 'near') : sorted;
  }, [lines, sort, filter]);

  const uncappedWithSpend = useMemo(() => unbudgeted(spendMap, budgets), [spendMap, budgets]);
  const totalUnbudgeted = useMemo(
    () => uncappedWithSpend.reduce((sum, item) => sum + item.spent, 0),
    [uncappedWithSpend]
  );

  const uncapped = useMemo(() => {
    if (filter === 'attention') return [];
    const withSpend = uncappedWithSpend;
    if (filter === 'all') return withSpend;
    const spentNames = new Set(withSpend.map(item => item.name));
    const quiet = expenseCategories
      .filter(category => !category.parentId && !spentNames.has(category.name) && !budgets.some(budget => budget.categoryName === category.name))
      .map(category => ({ name: category.name, spent: 0 }));
    return [...withSpend, ...quiet];
  }, [filter, uncappedWithSpend, budgets, expenseCategories]);

  const monthPickerItems = useMemo<MenuAction[]>(() => {
    const items: MenuAction[] = [];
    const now = today;
    const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const selectedYearMonth = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;

    let lastYear: number | null = null;
    for (let offset = -18; offset <= 6; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      const year = d.getFullYear();
      const month = d.getMonth();
      const key = `${year}-${String(month + 1).padStart(2, '0')}`;
      const label = d.toLocaleString('default', { month: 'long', year: 'numeric' });
      const isCurrent = key === currentYearMonth;
      const isSelected = key === selectedYearMonth;
      const startsGroup = lastYear !== null && lastYear !== year;
      lastYear = year;

      items.push({
        id: key,
        label: isCurrent ? `${label} (Current)` : label,
        icon: isSelected ? 'check' : undefined,
        startsGroup,
        onAction: () => {
          setCurrentDate(new Date(year, month, 1));
        },
      });
    }
    return items;
  }, [currentDate, today]);

  const openForm = (budget?: Budget, categoryName?: string) => {
    setEditingBudget(budget || null);
    setCategoryNameToCreate(budget ? undefined : categoryName);
    setIsModalOpen(true);
  };

  const closeForm = () => {
    setIsModalOpen(false);
    setEditingBudget(null);
    setCategoryNameToCreate(undefined);
  };

  const pageStats: PageStat[] = view === 'annual'
    ? [
        { label: `Planned (${selectedYear})`, icon: 'pie-chart-01', value: annualPlan.totals.planned, format: 'money' },
        { label: `Actual (${selectedYear})`, icon: 'money-send-01', value: annualPlan.totals.actual, format: 'money' },
        { label: 'Unbudgeted spend', icon: 'alert-02', value: annualPlan.totals.unbudgeted, format: 'money' },
      ]
    : [
        { label: 'Budgeted this month', icon: 'pie-chart-01', value: totalBudgeted, format: 'money' },
        { label: 'Spent in budgets', icon: 'money-send-01', value: budgetSummary.spent, format: 'money' },
        { label: 'Left to spend', icon: 'piggy-bank', value: totalRemaining, format: 'money' },
      ];

  const ringTone = overallProgress > 100 ? 'loss' : overallProgress >= 85 ? 'amber' : 'pine';

  return (
    <div className="space-y-6 pb-8 max-md:space-y-4">
      <PageHeader
        title="Budget"
        stats={pageStats}
        actions={
          <>
            <Menu
              title="Quick budget"
              trigger={<Button variant="secondary" icon="flash">Quick budget</Button>}
              items={quickOptions.map(option => ({ id: String(option.value), label: option.label, onAction: () => setQuickPeriod(option.value) }))}
            />
            <Button icon="add-01" onPress={() => openForm()}>Set a budget</Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl items={VIEWS} activeId={view} onChange={id => setView(id as BudgetView)} />
          {view === 'monthly' ? (
            <div className="flex items-center gap-1">
              <IconButton icon="arrow-left-01" label="Previous month" onPress={() => handleMonthChange(-1)} />
              <Menu
                title="Jump to month"
                placement="bottom start"
                trigger={
                  <AriaButton
                    className="group flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-md)] px-2.5 py-1 text-left outline-none transition-colors hover:bg-inset focus-visible:outline-2 focus-visible:outline-focus"
                    aria-label="Select month"
                  >
                    <h2 className="type-card-title text-ink" aria-live="polite">{monthName}</h2>
                    <Icon name="arrow-down-01" size={16} className="text-muted transition-transform group-hover:text-ink" />
                  </AriaButton>
                }
                items={monthPickerItems}
              />
              <IconButton icon="arrow-right-01" label="Next month" onPress={() => handleMonthChange(1)} />
              {pace.when !== 'current' && <Button variant="ghost" onPress={() => setCurrentDate(today)}>This month</Button>}
            </div>
          ) : view === 'annual' ? (
            <div className="flex items-center gap-1">
              <IconButton icon="arrow-left-01" label="Previous year" onPress={() => setSelectedYear(y => y - 1)} />
              <h2 className="type-card-title px-2 text-ink" aria-live="polite">{selectedYear}</h2>
              <IconButton icon="arrow-right-01" label="Next year" onPress={() => setSelectedYear(y => y + 1)} />
              {selectedYear !== today.getFullYear() && <Button variant="ghost" onPress={() => setSelectedYear(today.getFullYear())}>This year</Button>}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {view !== 'allowances' && accountOptions.length > 1 && (
            <div className="w-52 max-sm:w-full">
              <MultiSelect
                label="Accounts (analytics)"
                options={accountOptions}
                value={selectedAccountIds}
                onChange={setSelectedAccountIds}
                placeholder="All budget accounts"
              />
            </div>
          )}
          {view === 'monthly' && (
            <Switch isSelected={rolloverEnabled} onChange={setRolloverEnabled}>Roll over last month</Switch>
          )}
        </div>
      </div>

      <div role="note" aria-label="Budget forecast independence" className="flex items-start gap-2.5 rounded-[var(--radius-lg)] border border-line bg-inset/60 px-4 py-3 text-ink">
        <Icon name="info" size={18} className="mt-0.5 shrink-0 text-muted" />
        <p className="type-caption text-muted">
          <strong className="font-semibold text-ink">Budgets do not affect cash-flow forecasts.</strong>{' '}
          Budgets track spending limits across your accounts ({selectedAccountIds.length ? `${selectedAccountIds.length} filtered` : 'personal, joint & card accounts'}). Month-end pace and suggestions are analytics only, not projected bank debits.
        </p>
      </div>

      {view === 'allowances' ? (
        <div className="space-y-6">
          <SpendingAllowancePanel
            accounts={accounts}
            transactions={transactions}
            expenseCategories={expenseCategories}
            recurringTransactions={contextSchedule.recurringTransactions}
            recurringTransactionOverrides={contextSchedule.recurringTransactionOverrides}
            billsAndPayments={contextSchedule.billsAndPayments}
            invoices={invoices}
            loanPaymentOverrides={contextSchedule.loanPaymentOverrides}
            onSaveSeries={contextSchedule.saveRecurringTransaction}
            onDeleteSeries={contextSchedule.deleteRecurringTransaction}
            onSaveOverride={contextSchedule.saveRecurringOverride}
            onDeleteOverride={contextSchedule.deleteRecurringOverride}
          />

          <AllowanceReconciliationPreview
            today={today}
            accounts={accounts}
            transactions={transactions}
            categories={expenseCategories}
            recurringTransactions={contextSchedule.recurringTransactions}
            occurrences={allowancePreviewOccurrences}
            displayCurrency={mainCurrency}
          />

          <section aria-label="Weekly spending suggestions" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="type-card-title text-ink">Weekly spending suggestions</h2>
                <p className="type-caption text-muted">
                  Based on past variable spending (fixed scheduled bills excluded). Forecast only updates if you explicitly confirm an allowance.
                </p>
              </div>
              {dismissedSuggestionIds.length > 0 && (
                <Button size="sm" variant="secondary" onPress={handleResetSuggestions}>
                  Reset dismissed ({dismissedSuggestionIds.length})
                </Button>
              )}
            </div>

            {weeklySuggestions.length === 0 ? (
              <p className="type-body mt-4 text-muted">
                {dismissedSuggestionIds.length > 0
                  ? 'All current weekly spending suggestions are dismissed. Use Reset dismissed to bring them back.'
                  : 'Not enough categorized variable expense history yet to suggest weekly spending allowances.'}
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-line">
                {weeklySuggestions.map(item => {
                  const matchedCat = categoryOf(item.categoryName);
                  const uncertaintyTone = item.uncertainty === 'low' ? 'positive' : item.uncertainty === 'medium' ? 'attention' : 'neutral';
                  return (
                    <li key={item.id} className="space-y-2 py-3.5 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityGlyph icon={matchedCat?.icon} label={item.categoryName} color={matchedCat?.color} size={20} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="type-body-strong text-ink">{item.categoryName}</span>
                              <Badge tone={uncertaintyTone}>{item.uncertainty} uncertainty</Badge>
                              {item.evidence.incompleteHistory && <Badge tone="attention">Incomplete history</Badge>}
                              {item.evidence.seasonal.peakMonthName && (
                                <Badge tone="neutral">Peak {item.evidence.seasonal.peakMonthName}</Badge>
                              )}
                              {item.existingAllowanceId && <Badge tone="neutral">Active allowance</Badge>}
                            </div>
                            <p className="type-caption text-muted">
                              Suggest <span className="font-medium text-ink"><Amount value={item.recommendedNativeWeeklyAmount} currency={item.currency} />/wk</span> from {item.accountName}
                              {item.evidence.monthsAvailable > 0 ? ` · ${item.evidence.monthsAvailable}m history` : ' · current month only'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="secondary" onPress={() => handleDismissSuggestion(item.id)}>
                            Dismiss
                          </Button>
                          <Button size="sm" onPress={() => handleReviewSuggestion(item)}>
                            {item.existingAllowanceId ? 'Review update' : 'Review & create allowance'}
                          </Button>
                        </div>
                      </div>

                      <div className="grid gap-2 rounded-[var(--radius-md)] bg-inset px-3 py-2 text-xs sm:grid-cols-4">
                        <div>
                          <span className="type-caption block text-muted">3m / 6m / 12m avg</span>
                          <span className="type-figure-row text-ink">
                            <Amount value={item.evidence.avg3m} currency={mainCurrency} /> · <Amount value={item.evidence.avg6m} currency={mainCurrency} /> · <Amount value={item.evidence.avg12m} currency={mainCurrency} />
                          </span>
                        </div>
                        <div>
                          <span className="type-caption block text-muted">Median / trend</span>
                          <span className="type-figure-row text-ink">
                            <Amount value={item.evidence.medianMonthly} currency={mainCurrency} />
                            {item.evidence.trendPct !== null ? ` (${item.evidence.trendPct >= 0 ? '+' : ''}${item.evidence.trendPct}%)` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="type-caption block text-muted">No-lookahead backtest</span>
                          <span className="type-figure-row text-ink">
                            {item.evidence.backtest.weeksEvaluated > 0
                              ? `${Math.round(item.evidence.backtest.withinTolerancePct)}% within tol. (MAE ${formatCurrency(item.evidence.backtest.meanAbsError, mainCurrency)})`
                              : 'Too few weeks'}
                          </span>
                        </div>
                        <div>
                          <span className="type-caption block text-muted">Fixed excluded & accounts</span>
                          <span className="type-figure-row text-ink">
                            {item.evidence.excludedFixedCount > 0
                              ? `${item.evidence.excludedFixedCount} fixed (${formatCurrency(item.evidence.excludedFixedTotal, mainCurrency)}) · `
                              : ''}
                            {item.evidence.accountBreakdown.slice(0, 2).map(a => `${a.accountName} ${Math.round(a.sharePct)}%`).join(', ')}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : view === 'annual' ? (
        <div className="space-y-6">
          <section aria-label="Annual budget summary" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="type-caption text-muted">Annual planned limits</p>
                <p className="type-figure-lg text-ink"><Amount value={annualPlan.totals.planned} currency={mainCurrency} /></p>
              </div>
              <div>
                <p className="type-caption text-muted">Actual budgeted spend</p>
                <p className="type-figure-lg text-ink"><Amount value={annualPlan.totals.budgetedActual} currency={mainCurrency} /></p>
              </div>
              <div>
                <p className="type-caption text-muted">Essential caps</p>
                <p className="type-figure-lg text-ink"><Amount value={annualPlan.totals.essentialPlanned} currency={mainCurrency} /></p>
                <p className="type-caption text-muted">Actual <Amount value={annualPlan.totals.essentialActual} currency={mainCurrency} /></p>
              </div>
              <div>
                <p className="type-caption text-muted">Discretionary caps</p>
                <p className="type-figure-lg text-ink"><Amount value={annualPlan.totals.discretionaryPlanned} currency={mainCurrency} /></p>
                <p className="type-caption text-muted">Actual <Amount value={annualPlan.totals.discretionaryActual} currency={mainCurrency} /></p>
              </div>
            </div>
          </section>

          <section aria-label="Monthly breakdown" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4">
            <h2 className="type-card-title text-ink">{selectedYear} monthly planner</h2>
            <p className="type-caption text-muted">Includes seasonal monthly overrides. Select a month to inspect its category breakdown.</p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line type-caption text-muted">
                    <th className="py-2 pr-3 font-medium">Month</th>
                    <th className="py-2 px-3 text-right font-medium">Planned</th>
                    <th className="py-2 px-3 text-right font-medium">Budgeted actual</th>
                    <th className="py-2 px-3 text-right font-medium">Unbudgeted</th>
                    <th className="py-2 pl-3 text-right font-medium">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {annualPlan.months.map(row => (
                    <tr
                      key={row.key}
                      onClick={() => {
                        setCurrentDate(new Date(row.month.year, row.month.month, 1));
                        setView('monthly');
                      }}
                      className="cursor-pointer transition-colors hover:bg-inset"
                    >
                      <td className="py-2.5 pr-3 type-body-strong text-ink">
                        <span className="inline-flex items-center gap-2">
                          {row.label}
                          {row.isCurrent && <Badge tone="positive">Current</Badge>}
                          {row.isFuture && <Badge tone="neutral">Future</Badge>}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.planned} currency={mainCurrency} /></td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-ink"><Amount value={row.budgetedActual} currency={mainCurrency} /></td>
                      <td className="py-2.5 px-3 text-right type-figure-row text-muted"><Amount value={row.unbudgeted} currency={mainCurrency} /></td>
                      <td className={`py-2.5 pl-3 text-right type-figure-row ${row.variance < 0 ? 'text-money-out' : 'text-money-in'}`}>
                        <Amount value={row.variance} currency={mainCurrency} tone="flow" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {annualPlan.categories.length > 0 && (
            <section aria-label="Annual category targets" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4">
              <h2 className="type-card-title text-ink">Category annual targets</h2>
              <ul className="mt-3 divide-y divide-line">
                {annualPlan.categories.map(row => (
                  <li key={row.budget.id}>
                    <button
                      type="button"
                      onClick={() => openForm(row.budget)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-md)] px-2 py-2.5 text-left transition-colors hover:bg-inset"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="type-body-strong truncate text-ink">{row.categoryName}</span>
                        {row.classification && <Badge tone="neutral">{row.classification === 'essential' ? 'Essential' : 'Discretionary'}</Badge>}
                        {row.seasonalMonths > 0 && <Badge tone="neutral">{row.seasonalMonths} seasonal</Badge>}
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="type-figure-row text-ink"><Amount value={row.annualActual} currency={mainCurrency} /></span>
                        <span className="type-caption text-muted"> / <Amount value={row.annualPlanned} currency={mainCurrency} /></span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <>
      <section aria-label="Month summary" className="surface-card flex items-center gap-6 rounded-[var(--radius-xl)] p-6 max-sm:flex-col max-sm:items-start max-md:p-5">
        <ProgressRing value={overallProgress} tone={ringTone} label={`${Math.round(overallProgress)}%`} caption="used" />
        <div className="min-w-0">
          <p className="type-figure-lg text-ink">
            <Amount value={budgetSummary.spent} currency={mainCurrency} countUp />{' '}
            <span className="type-body text-muted">
              of <Amount value={totalBudgeted} currency={mainCurrency} /> budgeted
              {budgetSummary.outside > 0 && <> · <Amount value={budgetSummary.outside} currency={mainCurrency} /> unbudgeted</>}
            </span>
          </p>
          <p className="type-body mt-1 text-muted">
            {pace.left > 0
              ? totalRemaining >= 0
                ? <><Amount value={totalRemaining} currency={mainCurrency} /> left for the next {pace.left} {pace.left === 1 ? 'day' : 'days'}, about <Amount value={dailySafeSpend} currency={mainCurrency} /> a day.{projectedMonthEnd !== null ? <> At this pace (separating fixed scheduled bills), month-end budgeted spend will reach <Amount value={projectedMonthEnd} currency={mainCurrency} />.</> : <> History is incomplete early in the month (under {FORECAST_MIN_DAYS} days elapsed) to project month-end pace.</>}</>
                : <><Amount value={Math.abs(totalRemaining)} currency={mainCurrency} /> over budget, with {pace.left} {pace.left === 1 ? 'day' : 'days'} to go.{projectedMonthEnd !== null ? <> At this pace (separating fixed scheduled bills), month-end budgeted spend will reach <Amount value={projectedMonthEnd} currency={mainCurrency} />.</> : <> History is incomplete early in the month (under {FORECAST_MIN_DAYS} days elapsed) to project month-end pace.</>}</>
              : totalRemaining >= 0
                ? <>This month closed with <Amount value={totalRemaining} currency={mainCurrency} /> left.</>
                : <>This month closed <Amount value={Math.abs(totalRemaining)} currency={mainCurrency} /> over budget.</>}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {counts.over > 0 && <Badge tone="negative">{counts.over} over</Badge>}
            {counts.near + counts.ahead > 0 && <Badge tone="attention">{counts.near + counts.ahead} to watch</Badge>}
            {counts.ok > 0 && <Badge tone="positive">{counts.ok} on track</Badge>}
            {!hasSufficientHistory && <Badge tone="attention">Incomplete spending history (&lt; 45 days)</Badge>}
            {essentialTotals.essential > 0 && <Badge tone="neutral">Essential: <Amount value={essentialTotals.essential} currency={mainCurrency} /></Badge>}
            {essentialTotals.discretionary > 0 && <Badge tone="neutral">Discretionary: <Amount value={essentialTotals.discretionary} currency={mainCurrency} /></Badge>}
            {scheduledContext.budgetedTotal.due > 0 && (
              <Badge tone="neutral">Scheduled bills left: <Amount value={scheduledContext.budgetedTotal.due} currency={mainCurrency} /></Badge>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-6 max-md:gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-label="Categories" className="surface-card min-w-0 rounded-[var(--radius-xl)] p-6 max-md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="type-card-title text-ink">Categories</h2>
              <p className="type-caption text-muted">The tick on each bar is where even spending would be today. Select a row to change its budget.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <SegmentedControl items={FILTERS} activeId={filter} onChange={id => setFilter(id as Filter)} />
              {filter !== 'none' && <SegmentedControl items={SORTS} activeId={sort} onChange={id => setSort(id as LineSort)} />}
            </div>
          </div>

          {totalUnbudgeted > 0 && (
            <div className="mt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-amber/35 bg-amber/8 p-3.5 sm:p-4 text-ink">
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-amber/15 text-amber">
                  <Icon name="alert-02" size={20} />
                </span>
                <div className="min-w-0">
                  <p className="type-body-strong text-ink">
                    <Amount value={totalUnbudgeted} currency={getMainCurrency()} /> unbudgeted spending
                  </p>
                  <p className="type-caption text-muted">
                    Across {uncappedWithSpend.length} {uncappedWithSpend.length === 1 ? 'category' : 'categories'} without a budget cap this month: {uncappedWithSpend.slice(0, 3).map(u => u.name).join(', ')}{uncappedWithSpend.length > 3 ? `, +${uncappedWithSpend.length - 3} more` : ''}.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                {filter !== 'none' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onPress={() => setFilter('none')}
                  >
                    Review uncapped
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  icon="flash"
                  onPress={() => setQuickPeriod(3)}
                >
                  Autofill caps
                </Button>
              </div>
            </div>
          )}

          {shownLines.length + uncapped.length > 0 ? (
            <div className="mt-4 grid gap-x-6 gap-y-1 lg:grid-cols-2">
              {shownLines.map(line => {
                const category = categoryOf(line.name);
                const rawBudget = budgets.find(b => b.id === line.budget.id) ?? line.budget;
                const rolloverInfo = rolloverByBudgetId.get(line.budget.id);
                const scheduledCat = scheduledContext.byCategory.get(line.name);
                const expectedEnd = forecastMonthEnd(line.spent, pace, scheduledCat);
                const acctMap = spendByAcctMap.get(line.name);
                const accountBreakdown = acctMap && acctMap.size > 1
                  ? [...acctMap.entries()]
                    .map(([id, amount]) => ({ name: accountNameById.get(id) ?? id, amount }))
                    .sort((a, b) => b.amount - a.amount)
                  : undefined;
                return (
                  <BudgetRow
                    key={line.budget.id}
                    name={line.name}
                    icon={category?.icon}
                    color={category?.color}
                    spent={line.spent}
                    limit={line.limit}
                    pct={line.pct}
                    status={line.status}
                    pacePct={pace.when === 'current' ? pace.elapsedPct : undefined}
                    usual={usualMap.has(line.name) ? usualMap.get(line.name)! * (pace.when === 'current' ? pace.elapsedPct / 100 : 1) : undefined}
                    classification={rawBudget.classification}
                    isSeasonal={rolloverInfo?.hasSeasonalOverride}
                    rolloverDelta={rolloverInfo?.rolloverApplied ? rolloverInfo.rolloverDelta : undefined}
                    committedDue={scheduledCat?.due}
                    expectedMonthEnd={expectedEnd}
                    accountBreakdown={accountBreakdown}
                    currency={mainCurrency}
                    onPress={() => openForm(rawBudget)}
                  />
                );
              })}
              {uncapped.map(item => {
                const category = categoryOf(item.name);
                const acctMap = spendByAcctMap.get(item.name);
                const accountBreakdown = acctMap && acctMap.size > 1
                  ? [...acctMap.entries()]
                    .map(([id, amount]) => ({ name: accountNameById.get(id) ?? id, amount }))
                    .sort((a, b) => b.amount - a.amount)
                  : undefined;
                return (
                  <BudgetRow
                    key={item.name}
                    name={item.name}
                    icon={category?.icon}
                    color={category?.color}
                    spent={item.spent}
                    usual={usualMap.has(item.name) ? usualMap.get(item.name)! * (pace.when === 'current' ? pace.elapsedPct / 100 : 1) : undefined}
                    accountBreakdown={accountBreakdown}
                    currency={mainCurrency}
                    onPress={() => openForm(undefined, category ? item.name : undefined)}
                  />
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="pie-chart-01"
              title={filter === 'attention' ? 'Nothing near its cap' : 'No budgets yet'}
              description={filter === 'attention' ? 'Every budget is within its limit.' : 'Set a budget, or build them all from your recent spending.'}
              actionLabel={filter === 'attention' ? undefined : 'Set a budget'}
              onAction={filter === 'attention' ? undefined : () => openForm()}
            />
          )}
        </section>

        {(shares.length > 0 || suggestions.length > 0 || weeklySuggestions.length > 0) && (
          <div className="space-y-4 self-start">
            {shares.length > 0 && (
              <section aria-label="Where the budget goes" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
                <h2 className="type-card-title text-ink">Where the budget goes</h2>
                <ul className="mt-3 space-y-3">
                  {shares.map(share => {
                    const cat = categoryOf(share.name);
                    return (
                      <li key={share.name}>
                        <p className="type-body flex justify-between gap-3 text-ink">
                          <span className="flex min-w-0 items-center gap-2 truncate">
                            <EntityGlyph icon={cat?.icon} label={share.name} color={cat?.color} size={16} />
                            <span className="truncate">{share.name}</span>
                          </span>
                          <span className="type-figure-row shrink-0"><Amount value={share.value} currency={getMainCurrency()} /></span>
                        </p>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-inset">
                          <div className="h-full rounded-full bg-[var(--chart-1)]" style={{ width: `${share.pct}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {suggestions.length > 0 && (
              <section aria-label="Suggested adjustments" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-5">
                <h2 className="type-card-title text-ink">Suggested from 3-month spend</h2>
                <ul className="mt-3 divide-y divide-line">
                  {suggestions.map(suggestion => {
                    const existing = budgets.find(b => b.categoryName === suggestion.categoryName);
                    const matchedCat = categoryOf(suggestion.categoryName);
                    return (
                      <li key={suggestion.categoryName} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityGlyph icon={matchedCat?.icon} label={suggestion.categoryName} color={matchedCat?.color} size={18} />
                          <div className="min-w-0">
                            <p className="type-body-strong truncate text-ink">{suggestion.categoryName}</p>
                            <p className="type-caption text-muted">
                              Avg <Amount value={suggestion.average} currency={getMainCurrency()} />/mo · suggest <Amount value={suggestion.suggested} currency={getMainCurrency()} />
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onPress={() =>
                            saveBudget({
                              ...(existing ?? {}),
                              id: existing?.id,
                              categoryId: matchedCat?.id ?? existing?.categoryId,
                              categoryName: suggestion.categoryName,
                              amount: suggestion.suggested,
                              currency: mainCurrency,
                              period: 'monthly',
                            })
                          }
                        >
                          Apply
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {weeklySuggestions.length > 0 && (
              <section aria-label="Forecast spending allowances" className="surface-card rounded-[var(--radius-xl)] p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="type-card-title text-ink">Forecast allowances</h2>
                    <p className="type-caption mt-0.5 text-muted">
                      {weeklySuggestions.length} weekly spending {weeklySuggestions.length === 1 ? 'suggestion' : 'suggestions'} ready to review for Forecast.
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onPress={() => setView('allowances')}>Review</Button>
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {budgets.length > 0 && (
        <section aria-label="Simulate budget change" className="surface-card rounded-[var(--radius-xl)] p-6 max-md:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="type-card-title text-ink">Simulate budget change</h2>
              <p className="type-caption text-muted">
                Simulation only — does not change your saved budgets or cash-flow forecast until you explicitly confirm each update.
              </p>
            </div>
            {Object.keys(simAdjustments).length > 0 && (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setSimAdjustments({});
                  setSimInputText('');
                }}
              >
                Reset simulation
              </Button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
            <Select
              label="Category budget"
              options={budgets.map(b => ({ id: b.id, label: b.categoryName }))}
              value={activeSimBudgetId}
              onChange={id => {
                setSimBudgetId(id);
                const val = simAdjustments[id];
                setSimInputText(val !== undefined ? String(val) : '');
              }}
            />
            <AmountInput
              label="Simulated monthly target"
              currency={mainCurrency}
              value={simInputText}
              onChange={val => {
                setSimInputText(val);
                const parsed = parseAmountInput(val);
                if (!activeSimBudgetId) return;
                if (Number.isFinite(parsed) && parsed >= 0) {
                  setSimAdjustments(prev => ({ ...prev, [activeSimBudgetId]: parsed }));
                } else if (val.trim() === '') {
                  setSimAdjustments(prev => {
                    const next = { ...prev };
                    delete next[activeSimBudgetId];
                    return next;
                  });
                }
              }}
            />
            <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
              <span className="type-caption block text-muted">Baseline → Simulated</span>
              <span className="type-figure-row text-ink">
                <Amount value={budgetSimulation.baselineSummary.budgeted} currency={mainCurrency} /> →{' '}
                <Amount value={budgetSimulation.summary.budgeted} currency={mainCurrency} />
              </span>
            </div>
            <div className="rounded-[var(--radius-md)] bg-inset px-3.5 py-2.5">
              <span className="type-caption block text-muted">Monthly budget delta</span>
              <span className={`type-figure-row ${budgetSimulation.deltaBudgeted > 0 ? 'text-money-out' : budgetSimulation.deltaBudgeted < 0 ? 'text-money-in' : 'text-ink'}`}>
                <Amount value={budgetSimulation.deltaBudgeted} currency={mainCurrency} tone="flow" />
              </span>
            </div>
          </div>

          {budgetSimulation.proposedAllowanceUpdates.length > 0 && (
            <ul className="mt-4 divide-y divide-line">
              {budgetSimulation.proposedAllowanceUpdates.map(prop => {
                const matchedExisting = prop.allowanceId
                  ? contextSchedule.recurringTransactions.find(r => r.id === prop.allowanceId)
                  : undefined;
                const defaultAccount = accounts.find(a => a.status !== 'closed' && a.isPrimary)?.id
                  ?? accounts.find(a => a.status !== 'closed')?.id;
                return (
                  <li key={prop.categoryName} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="type-body-strong text-ink">{prop.categoryName} · suggested weekly allowance</p>
                      <p className="type-caption text-muted">
                        {prop.currentWeeklyAmount !== undefined
                          ? <>Current <Amount value={prop.currentWeeklyAmount} currency={prop.currency} />/wk → </>
                          : null}
                        Propose <Amount value={prop.proposedWeeklyAmount} currency={prop.currency} />/wk (requires explicit review)
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        setEditingSuggestedAllowance(matchedExisting ?? null);
                        setAllowancePrefill({
                          description: matchedExisting?.description ?? `${prop.categoryName} weekly allowance`,
                          amount: prop.proposedWeeklyAmount,
                          category: prop.categoryName,
                          accountId: matchedExisting?.accountId ?? defaultAccount,
                          frequency: matchedExisting?.frequency ?? 'weekly',
                          originBudgetCategory: prop.categoryName,
                        });
                      }}
                    >
                      {matchedExisting ? 'Review allowance update' : 'Review & create allowance'}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
        </>
      )}

      {(allowancePrefill || editingSuggestedAllowance) && (
        <SpendingAllowanceModal
          onClose={() => {
            setAllowancePrefill(null);
            setEditingSuggestedAllowance(null);
          }}
          onSave={series => {
            contextSchedule.saveRecurringTransaction(series);
            toast.success(series.id ? 'Spending allowance updated' : 'Spending allowance added to forecast');
          }}
          accounts={accounts}
          expenseCategories={expenseCategories}
          overrides={contextSchedule.recurringTransactionOverrides}
          allowanceToEdit={editingSuggestedAllowance}
          prefill={allowancePrefill ?? undefined}
        />
      )}

      {isModalOpen && (
        <BudgetModal
          onClose={closeForm}
          onSave={saveBudget}
          onDelete={editingBudget ? () => setDeletingBudget(editingBudget) : undefined}
          budgetToEdit={editingBudget ? (budgets.find(b => b.id === editingBudget.id) ?? editingBudget) : null}
          categoryNameToCreate={categoryNameToCreate}
          existingBudgets={budgets}
          expenseCategories={expenseCategories.filter(c => !c.parentId)}
          historyByCategory={historyByCategory}
        />
      )}

      {quickPeriod !== null && (
        <QuickBudgetPreviewModal
          isOpen={quickPeriod !== null}
          onClose={() => setQuickPeriod(null)}
          periodInMonths={quickPeriod}
          periodLabel={quickOptions.find(option => option.value === quickPeriod)?.label ?? `${quickPeriod} months`}
          transactions={transactions}
          budgets={budgets}
          expenseCategories={expenseCategories.filter(c => !c.parentId)}
          accountIds={accountIds}
          currency={getMainCurrency()}
          onApply={handleApplyBatchBudgets}
        />
      )}

      <ConfirmDialog
        isOpen={!!deletingBudget}
        onClose={() => setDeletingBudget(null)}
        onConfirm={() => {
          if (deletingBudget) deleteBudget(deletingBudget.id);
          setDeletingBudget(null);
          closeForm();
        }}
        title={`Delete the ${deletingBudget?.categoryName ?? ''} budget?`}
        message="Your transactions stay as they are."
        confirmLabel="Delete budget"
        isDestructive
      />
    </div>
  );
};

export default Budgeting;
