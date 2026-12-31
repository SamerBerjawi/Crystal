
import React, { useMemo, useState, Suspense } from 'react';
import AccountDeletePreview from '../components/accounts/AccountDeletePreview';
import { Account, Transaction, DisplayTransaction, ScheduledPayment, MileageLog, EnableBankingConnection, EnableBankingAccount, EnableBankingSyncOptions, AssetClosureDetails } from '../types';
import { convertCurrency, parseLocalDate, toLocalISOString } from '../utils';
import AddTransactionModal from '../components/AddTransactionModal';
import AccountForm from '../components/AccountForm';
import TransactionDetailModal from '../components/TransactionDetailModal';
import AddMileageLogModal from '../components/AddMileageLogModal';
import { ConfirmDialog } from '../components/ui/Overlays';
import BalanceAdjustmentModal from '../components/BalanceAdjustmentModal';
import PropertyValuationModal from '../components/PropertyValuationModal';
import CloseAssetModal from '../components/CloseAssetModal';
import { v4 as uuidv4 } from 'uuid';
import { useAccountsContext, usePreferencesSelector, useTransactionsContext } from '../contexts/DomainProviders';
import { useCategoryContext, useScheduleContext, useTagsContext } from '../contexts/FinancialDataContext';
import EnableBankingSyncModal from '../components/EnableBankingSyncModal';
import MealVoucherTopUpModal from '../components/MealVoucherTopUpModal';
import { isMealVoucherAccount } from '../utils/accountsModel';
import { toast } from 'sonner';
import PageSkeleton from '../components/PageSkeleton';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { valueAfterValuationChange } from '../utils/accountDetailModel';
import { isUnreviewedSync, REVIEW_SEARCH_KEY } from '../utils/syncedReviewModel';
import { isUncategorised } from '../utils/overviewSummary';
import { buildLoanPaymentTransfers, type EarlyLoanPaymentItem } from '../utils/scheduleModel';

const AccountPanels = lazyWithRetry(() => import('../components/AccountPanels'));

const AccountDetail: React.FC<{
    account: Account;
    setCurrentPage: (page: any, tab?: string | null) => void;
    setViewingAccountId: (id: string | null) => void;
    saveAccount: (account: Omit<Account, 'id'> & { id?: string }) => void;
    deleteAccount?: (id: string) => void;
    onToggleStatus?: (id: string, closedOn?: string) => void;
    onOpenAccount?: (id: string, tab?: string) => void;
    enableBankingLink?: { connection: EnableBankingConnection; account: EnableBankingAccount };
    onTriggerEnableBankingSync?: (connectionId: string, connectionOverride?: EnableBankingConnection, options?: EnableBankingSyncOptions) => void | Promise<void>;
    onCloseAsset?: (accountId: string, details: AssetClosureDetails) => void;
    onRevertClosure?: (accountId: string) => void;
    onNavigateToTransactions?: (filters: { accountId: string }) => void;
}> = ({ account, setCurrentPage, setViewingAccountId, saveAccount, deleteAccount, onToggleStatus, onOpenAccount, enableBankingLink, onTriggerEnableBankingSync, onCloseAsset, onRevertClosure, onNavigateToTransactions }) => {
    const { accounts } = useAccountsContext();
    const { transactions, saveTransaction, deleteTransactions } = useTransactionsContext();
    const { incomeCategories, expenseCategories } = useCategoryContext();
    const { tags } = useTagsContext();
    const showBalanceAdjustments = usePreferencesSelector(p => p.showBalanceAdjustments ?? true);
    const conversionRates = usePreferencesSelector(p => p.conversionRates);
    const { loanPaymentOverrides, saveLoanPaymentOverrides } = useScheduleContext();
    const ninetyDaysAgoStr = useMemo(() => toLocalISOString(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)), []);
    const twoYearsAgoStr = useMemo(() => toLocalISOString(new Date(Date.now() - 730 * 24 * 60 * 60 * 1000)), []);
    const todayStr = useMemo(() => toLocalISOString(new Date()), []);
    const clampSyncDate = useMemo(
      () => (value?: string) => {
        if (!value) return value;
        const parsed = parseLocalDate(value);
        const min = parseLocalDate(twoYearsAgoStr);
        const max = parseLocalDate(todayStr);

        if (parsed < min) return twoYearsAgoStr;
        if (parsed > max) return todayStr;
        return toLocalISOString(parsed);
      },
      [twoYearsAgoStr, todayStr]
    );

    const allCategories = useMemo(
        () => [...incomeCategories, ...expenseCategories],
        [expenseCategories, incomeCategories]
    );
    
    const [isTransactionModalOpen, setTransactionModalOpen] = useState(false);
    const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
    const [initialModalState, setInitialModalState] = useState<{
        from?: string,
        to?: string,
        type?: 'expense' | 'income' | 'transfer',
        details?: {
            date?: string;
            amount?: string;
            principal?: string;
            interest?: string;
            loanInstallmentNumber?: number;
            description?: string;
            assetId?: string;
        }
    }>({});
    
    const [isDetailModalOpen, setDetailModalOpen] = useState(false);
    const [modalTransactions, setModalTransactions] = useState<Transaction[]>([]);
    const [modalTitle, setModalTitle] = useState('');
    const [isMileageModalOpen, setIsMileageModalOpen] = useState(false);
    const [editingLog, setEditingLog] = useState<MileageLog | null>(null);
    const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
    const [isAdjustModalOpen, setAdjustModalOpen] = useState(false);
    const [isValuationModalOpen, setValuationModalOpen] = useState(false);
    const [isCloseModalOpen, setCloseModalOpen] = useState(false);
    const [isVoucherTopUpOpen, setVoucherTopUpOpen] = useState(false);
    const [isEditAccountModalOpen, setEditAccountModalOpen] = useState(false);
    const [isDeletingAccount, setIsDeletingAccount] = useState(false);
    const [syncPrompt, setSyncPrompt] = useState<{
        connectionId: string;
        connectionOverride: EnableBankingConnection;
        syncStartDate: string;
        transactionMode: EnableBankingSyncOptions['transactionMode'];
        updateBalance: boolean;
        targetAccountIds?: string[];
    } | null>(null);

    // AT-404: rows from this account waiting in the Queue (newly synced or without a category).
    const reviewCount = useMemo(() => transactions.filter(tx => tx.accountId === account.id && (isUnreviewedSync(tx) || isUncategorised(tx))).length, [transactions, account.id]);

    const handleOpenTransactionModal = (tx?: Transaction) => {
        setEditingTransaction(tx || null);
        // Pre-configure transfer details if it's a loan with a linked account
        if (!tx && (account.type === 'Loan' || account.type === 'Lending') && account.linkedAccountId) {
            setInitialModalState({
                type: 'transfer',
                from: account.type === 'Loan' ? account.linkedAccountId : account.id,
                to: account.type === 'Loan' ? account.id : account.linkedAccountId
            });
        } else if (!tx && (account.type === 'Property' || account.type === 'Vehicle')) {
            // Money for an asset is paid from another account; the form starts tied to this asset.
            setInitialModalState({ details: { assetId: account.id } });
        } else if (!tx) {
            setInitialModalState({
                from: account.id,
                to: account.id
            });
        } else {
            setInitialModalState({});
        }
        setTransactionModalOpen(true);
    };
    
    const handleOpenAdjustModal = () => {
        setAdjustModalOpen(true);
    };

    const handleOpenValuationModal = () => {
        setValuationModalOpen(true);
    };

    const handleOpenCloseModal = () => {
        setCloseModalOpen(true);
    };

    const handleSaveValuation = (newValue: number, date: string) => {
        const historyEntry = { date, price: newValue };
        const updatedHistory = [...(account.priceHistory || [])];
        
        // Add or update entry for this date
        const existingIdx = updatedHistory.findIndex(h => h.date === date);
        if (existingIdx >= 0) {
            updatedHistory[existingIdx] = historyEntry;
        } else {
            updatedHistory.push(historyEntry);
            updatedHistory.sort((a, b) => a.date.localeCompare(b.date));
        }

        saveAccount({
            ...account,
            // ACC-03: a dated valuation only moves today's value when it is the latest one up to today.
            balance: valueAfterValuationChange(account.priceHistory || [], updatedHistory, account.balance, toLocalISOString(new Date())),
            priceHistory: updatedHistory
        });
        setValuationModalOpen(false);
    };

    const handleDeleteValuation = (date: string) => {
        const updatedHistory = (account.priceHistory || []).filter(h => h.date !== date);
        saveAccount({
            ...account,
            balance: valueAfterValuationChange(account.priceHistory || [], updatedHistory, account.balance, toLocalISOString(new Date()), account.purchasePrice || account.balance),
            priceHistory: updatedHistory
        });
    };

    const handleSaveAdjustment = (adjustmentAmount: number, date: string, notes: string, isMarketAdjustment?: boolean) => {
        const txData: Omit<Transaction, 'id'> = {
            accountId: account.id,
            date,
            description: isMarketAdjustment ? 'Market Value Adjustment' : 'Cash Reconciliation',
            merchant: notes || (isMarketAdjustment ? 'Market Update' : 'Manual count adjustment'),
            amount: adjustmentAmount,
            category: isMarketAdjustment 
                ? (adjustmentAmount >= 0 ? 'Investment Income' : 'Investments') 
                : (adjustmentAmount >= 0 ? 'Income' : 'Miscellaneous'),
            type: adjustmentAmount >= 0 ? 'income' : 'expense',
            currency: account.currency,
            isMarketAdjustment,
            isBalanceAdjustment: true,
        };
        
        saveTransaction([txData], []);
        setAdjustModalOpen(false);
    };

    const handleOpenSyncPrompt = () => {
        if (!enableBankingLink) return;

        const defaultTransactionMode = enableBankingLink.account.lastSyncedAt ? 'incremental' : 'full';
        const defaultSyncStart = clampSyncDate(enableBankingLink.account.syncStartDate) || ninetyDaysAgoStr;

        setSyncPrompt({
            connectionId: enableBankingLink.connection.id,
            connectionOverride: enableBankingLink.connection,
            syncStartDate: defaultSyncStart,
            transactionMode: defaultTransactionMode,
            updateBalance: true,
            targetAccountIds: [enableBankingLink.account.id],
        });
    };

    const handleConfirmSync = (
        options: Required<Pick<EnableBankingSyncOptions, 'transactionMode' | 'updateBalance' | 'syncStartDate'>>,
    ) => {
        if (!syncPrompt || !onTriggerEnableBankingSync) return;

        const syncStartDate = clampSyncDate(options.syncStartDate) || syncPrompt.syncStartDate || ninetyDaysAgoStr;

        onTriggerEnableBankingSync(syncPrompt.connectionId, syncPrompt.connectionOverride, {
            transactionMode: options.transactionMode,
            updateBalance: options.updateBalance,
            syncStartDate,
            targetAccountIds: syncPrompt.targetAccountIds,
        });

        setSyncPrompt(null);
    };

    // Specialized handler for Loan/Lending payments
    const handleMakePayment = (payment: ScheduledPayment, description: string) => {
        const isLoan = account.type === 'Loan';
        const fromId = isLoan ? account.linkedAccountId : account.id;
        const toId = isLoan ? account.id : account.linkedAccountId;

        if (!fromId || !toId) {
            toast.error('A linked account must be set on the loan to record a payment.');
            return;
        }

        setEditingTransaction(null);
        setInitialModalState({
            type: 'transfer',
            from: fromId,
            to: toId,
            details: {
                date: payment.date,
                amount: String(payment.totalPayment.toFixed(2)),
                principal: String(payment.principal.toFixed(2)),
                interest: String(payment.interest.toFixed(2)),
                loanInstallmentNumber: payment.paymentNumber,
                description: description
            }
        });
        setTransactionModalOpen(true);
    };

    const handleRecordEarlyPayments = (items: EarlyLoanPaymentItem[], paymentDate: string) => {
        if (items.length === 0) return;
        const linkedAccount = accounts.find(a => a.id === account.linkedAccountId);
        if (!linkedAccount) {
            toast.error('A linked account must be set on the loan to record a payment.');
            return;
        }
        const legs = buildLoanPaymentTransfers({ account, linkedAccount, items, paymentDate });
        if (legs.length === 0) return;
        const saved = saveTransaction(legs, undefined, { skipRules: true });
        if (saved === false) return;
        const label = items.length === 1
            ? `Payment #${items[0].payment.paymentNumber}`
            : `${items.length} payments (${items.map(i => `#${i.payment.paymentNumber}`).join(', ')})`;
        toast.success(`Recorded ${label}`);
    };

    const handleOverridesChange = (newOverrides: Record<number, Partial<ScheduledPayment>>) => {
        saveLoanPaymentOverrides(account.id, newOverrides);
    };

    // Specialized handlers for Mileage Logs
    const handleOpenMileageModal = (log?: MileageLog) => {
        setEditingLog(log || null);
        setIsMileageModalOpen(true);
    };

    const handleSaveMileageLog = (logData: Omit<MileageLog, 'id'> & { id?: string }) => {
        let updatedLogs = [...(account.mileageLogs || [])];
        if (logData.id) {
            updatedLogs = updatedLogs.map(log => log.id === logData.id ? { ...log, ...logData } as MileageLog : log);
        } else {
            updatedLogs.push({ ...logData, id: `log-${uuidv4()}` } as MileageLog);
        }
        saveAccount({ ...account, mileageLogs: updatedLogs });
        setIsMileageModalOpen(false);
    };

    const handleBatchSaveMileageLogs = (logsData: Array<Omit<MileageLog, 'id'> & { id?: string }>) => {
        const existingLogs = [...(account.mileageLogs || [])];
        const newLogs: MileageLog[] = logsData.map(item => ({
            id: item.id || `log-${uuidv4()}`,
            date: item.date,
            reading: item.reading,
        }));
        const merged = [...existingLogs, ...newLogs].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        saveAccount({ ...account, mileageLogs: merged });
        setIsMileageModalOpen(false);
    };

    const handleDeleteMileageLog = (id: string) => {
        setDeletingLogId(id);
    };

    const confirmDeleteLog = () => {
        if (deletingLogId) {
            const updatedLogs = (account.mileageLogs || []).filter(log => log.id !== deletingLogId);
            saveAccount({ ...account, mileageLogs: updatedLogs });
            setDeletingLogId(null);
        }
    };

    const accountTransactions = useMemo(() => {
        return transactions
            .filter(tx => tx.accountId === account.id)
            .filter(tx => showBalanceAdjustments || !tx.isBalanceAdjustment)
            .map(tx => ({
                tx,
                parsedDate: parseLocalDate(tx.date),
                convertedAmount: convertCurrency(tx.amount, tx.currency, account.currency, conversionRates)
            }));
    }, [transactions, account.id, account.currency, showBalanceAdjustments, conversionRates]);

    const handleTransactionClick = (tx: DisplayTransaction) => {
        setModalTransactions([tx]);
        setModalTitle('Transaction Details');
        setDetailModalOpen(true);
    };

    const handleEditTransaction = (tx: Transaction) => {
        setDetailModalOpen(false);
        handleOpenTransactionModal(tx);
    };

    const handleDeleteTransactions = (ids: string[]) => {
        setDetailModalOpen(false);
        deleteTransactions(ids);
    };

    const handleBack = () => {
        setViewingAccountId(null);
        const tab = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
        const fallbackTab = tab || (
            account.type === 'Loan' || account.type === 'Lending' || account.type === 'Other Liabilities' ? 'loans' :
            account.type === 'Property' || account.type === 'Vehicle' || (account.type === 'Other Assets' && account.otherSubType !== 'Cash') ? 'assets' :
            account.type === 'Checking' || account.type === 'Savings' || (account.type === 'Other Assets' && account.otherSubType === 'Cash') ? 'accounts' :
            account.type === 'Credit Card' ? 'cards' :
            null
        );

        if (typeof window !== 'undefined' && window.history.state?.internal && window.history.state?.fromAccounts) {
            window.history.back();
        } else {
            setCurrentPage('Accounts', fallbackTab);
        }
    };

    const handleOpenLinkedAccount = (targetAccountId: string) => {
        if (onOpenAccount) {
            const tab = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
            onOpenAccount(targetAccountId, tab ?? undefined);
        } else {
            setViewingAccountId(targetAccountId);
            const tab = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
            const tabSuffix = tab ? `?tab=${encodeURIComponent(tab)}` : '';
            if (typeof window !== 'undefined') {
                window.history.pushState({ internal: true, fromAccounts: true }, '', `/accounts/${encodeURIComponent(targetAccountId)}${tabSuffix}`);
            }
        }
    };

    return (
        <>
             {isTransactionModalOpen && (
                <AddTransactionModal
                    onClose={() => setTransactionModalOpen(false)}
                    onSave={(data, toDelete) => { saveTransaction(data, toDelete); setTransactionModalOpen(false); }}
                    accounts={accounts} incomeCategories={incomeCategories} expenseCategories={expenseCategories}
                    transactionToEdit={editingTransaction} transactions={transactions} tags={tags}
                    initialType={initialModalState.type} initialFromAccountId={initialModalState.from}
                    initialToAccountId={initialModalState.to} initialDetails={initialModalState.details}
                />
            )}
            
            <TransactionDetailModal
                isOpen={isDetailModalOpen}
                onClose={() => setDetailModalOpen(false)}
                title={modalTitle}
                transactions={modalTransactions}
                accounts={accounts}
                tags={tags}
                onEdit={handleEditTransaction}
                onDelete={handleDeleteTransactions}
            />
            
            {isAdjustModalOpen && (
                <BalanceAdjustmentModal
                    onClose={() => setAdjustModalOpen(false)}
                    onSave={handleSaveAdjustment}
                    account={account}
                />
            )}

            {isEditAccountModalOpen && (
                <AccountForm
                    account={account}
                    accounts={accounts}
                    onClose={() => setEditAccountModalOpen(false)}
                    onSave={data => {
                        saveAccount(data);
                        setEditAccountModalOpen(false);
                    }}
                    onDelete={deleteAccount ? () => {
                        setEditAccountModalOpen(false);
                        setIsDeletingAccount(true);
                    } : undefined}
                    onToggleStatus={onToggleStatus}
                />
            )}

            <ConfirmDialog
                isOpen={isDeletingAccount}
                onClose={() => setIsDeletingAccount(false)}
                onConfirm={() => {
                    setIsDeletingAccount(false);
                    deleteAccount?.(account.id);
                    setViewingAccountId(null);
                    setCurrentPage('Accounts');
                }}
                title={`Delete ${account.name}?`}
                message={<AccountDeletePreview account={account} bankLinked={!!enableBankingLink} />}
                confirmLabel="Delete account"
                requireText={account.name}
                isDestructive
            />

            {isValuationModalOpen && (
                <PropertyValuationModal
                    onClose={() => setValuationModalOpen(false)}
                    onSave={handleSaveValuation}
                    onDeleteEntry={handleDeleteValuation}
                    account={account}
                />
            )}

            {isCloseModalOpen && onCloseAsset && (
                <CloseAssetModal
                    onClose={() => setCloseModalOpen(false)}
                    account={account}
                    accounts={accounts}
                    onConfirm={(details) => {
                        onCloseAsset(account.id, details);
                        setCloseModalOpen(false);
                    }}
                />
            )}

            {syncPrompt && enableBankingLink && (
                <EnableBankingSyncModal
                    isOpen={!!syncPrompt}
                    title={`Sync ${account.name}`}
                    description="Import transactions from your chosen start date or refresh balances only."
                    minDate={twoYearsAgoStr}
                    maxDate={todayStr}
                    initialState={{
                        transactionMode: syncPrompt.transactionMode,
                        updateBalance: syncPrompt.updateBalance,
                        syncStartDate: clampSyncDate(syncPrompt.syncStartDate) || ninetyDaysAgoStr,
                    }}
                    onClose={() => setSyncPrompt(null)}
                    onConfirm={handleConfirmSync}
                />
            )}

            {isMileageModalOpen && (
                <AddMileageLogModal
                    onClose={() => setIsMileageModalOpen(false)}
                    onSave={handleSaveMileageLog}
                    onBatchSave={handleBatchSaveMileageLogs}
                    existingLogs={account.mileageLogs || []}
                    logToEdit={editingLog}
                />
            )}
            
            <ConfirmDialog
                isOpen={!!deletingLogId}
                onClose={() => setDeletingLogId(null)}
                onConfirm={confirmDeleteLog}
                title="Delete this reading?"
                message="Mileage totals and the chart are worked out again without it."
                confirmLabel="Delete reading"
                isDestructive
            />

            <MealVoucherTopUpModal
                isOpen={isVoucherTopUpOpen}
                account={account}
                incomeCategories={incomeCategories}
                onClose={() => setVoucherTopUpOpen(false)}
                onConfirm={(tx, savedConfig) => {
                    saveTransaction([tx], [], { skipRules: true });
                    if (savedConfig) saveAccount({ ...account, mealVoucherConfig: savedConfig });
                }}
            />

            <Suspense fallback={<PageSkeleton variant="detail" />}>
                <AccountPanels
                    account={account}
                    transactions={transactions}
                    accountTransactions={accountTransactions}
                    categories={allCategories}
                    accounts={accounts}
                    loanOverrides={loanPaymentOverrides}
                    showBalanceAdjustments={showBalanceAdjustments}
                    onTransactionClick={handleTransactionClick}
                    onAddTransaction={() => handleOpenTransactionModal()}
                    onTopUpMealVoucher={isMealVoucherAccount(account) && account.status !== 'closed' ? () => setVoucherTopUpOpen(true) : undefined}
                    onAddTransfer={account.status !== 'closed' ? prefill => { setEditingTransaction(null); setInitialModalState(prefill ? { type: 'transfer', from: prefill.from, to: prefill.to, details: { amount: String(prefill.amount), date: prefill.date } } : { type: 'transfer', from: account.id }); setTransactionModalOpen(true); } : undefined}
                    reviewCount={reviewCount}
                    onOpenLedger={onNavigateToTransactions ? () => { setViewingAccountId(null); onNavigateToTransactions({ accountId: account.id }); } : undefined}
                    onOpenReview={() => { sessionStorage.setItem(REVIEW_SEARCH_KEY, `${Date.now()}|${account.name}`); setViewingAccountId(null); setCurrentPage('Transactions', 'review'); }}
                    onAdjustBalance={handleOpenAdjustModal}
                    onBack={handleBack}
                    onOpenAccount={handleOpenLinkedAccount}
                    onSync={enableBankingLink ? handleOpenSyncPrompt : undefined}
                    onUpdateValuation={handleOpenValuationModal}
                    onCloseAsset={handleOpenCloseModal}
                    onRevertClosure={onRevertClosure ? () => onRevertClosure(account.id) : undefined}
                    onOverridesChange={handleOverridesChange}
                    onMakePayment={handleMakePayment}
                    onRecordEarlyPayments={handleRecordEarlyPayments}
                    onAddLog={() => handleOpenMileageModal()}
                    onEditLog={handleOpenMileageModal}
                    onDeleteLog={handleDeleteMileageLog}
                    onEditAccount={() => setEditAccountModalOpen(true)}
                    onSaveAccount={saveAccount}
                    onOpenGoals={() => { setViewingAccountId(null); setCurrentPage('Goals'); }}
                    onOpenInvestments={() => { setViewingAccountId(null); setCurrentPage('Investments'); }}
                />
            </Suspense>
        </>
    );
};

export default AccountDetail;
