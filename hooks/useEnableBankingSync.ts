import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import type {
  Account,
  AppPreferences,
  Currency,
  EnableBankingAccount,
  EnableBankingConnection,
  EnableBankingLinkPayload,
  EnableBankingSyncOptions,
  FinancialData,
  Page,
  Transaction,
  User,
} from '../types';
import { toLocalDateTimeString, toLocalISOString } from '../utils';
import { collectSplitParentIds, effectiveBalanceEffect, isRestatedForBalance, roundForCurrency } from '../utils/balanceEngine';
import { parseApiError } from '../utils/apiError';
import { mapWithConcurrency } from '../utils/concurrency';
import { applyBankBalance, type BankBalanceReport } from '../utils/balancePolicy';
import { getConsentExpiry, describeConsentExpiry } from '../utils/consentExpiry';
import { persistPendingConnection, removePendingConnection } from '../utils/enableBankingStorage';
import {
  computeSyncDateFrom,
  extractProviderAccountIdentifiers,
  mapEnableBankingTransaction,
  getLegacyEnableBankingTransactionId,
  matchExistingProviderAccount,
  normalizeSessionAccounts,
  matchKnownBrand,
  resolveEnableBankingBalances,
} from '../utils/enableBankingMapper';
import { normalizeMerchantKey } from '../utils/brandfetch';
import { matchSyncedTransactions } from '../utils/syncMatcher';
import { clearDeleted, deletedIdsByAccount } from '../utils/deletedSync';

/** Errors that stop the whole connection (consent, sign-in, rate limit); anything else fails only the account it hit. */
const isConnectionWideError = (error: unknown) => {
  const parsed = parseApiError(error, '');
  return !!parsed.requiresReauth || parsed.errorCode === 'ASPSP_RATE_LIMIT_EXCEEDED';
};

interface UseEnableBankingSyncParams {
  isAuthenticated: boolean;
  isDataLoaded: boolean;
  isDemoMode: boolean;
  user: User | null;
  demoUser: User | null;
  accounts: Account[];
  setAccounts: React.Dispatch<React.SetStateAction<Account[]>>;
  transactionsRef: React.MutableRefObject<Transaction[]>;
  preferences: AppPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  enableBankingConnections: EnableBankingConnection[];
  setEnableBankingConnections: React.Dispatch<React.SetStateAction<EnableBankingConnection[]>>;
  authorizedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  savePartialDataWithRetry: (data: Partial<FinancialData>, options?: { attempts?: number }) => Promise<boolean>;
  handleSaveAccount: (accountData: Omit<Account, 'id'> & { id?: string }) => void;
  handleSaveTransaction: (
    transactionDataArray: (Omit<Transaction, 'id'> & { id?: string })[],
    transactionIdsToDelete?: string[],
    options?: { autoSpareChange?: boolean; skipRules?: boolean; applyRules?: boolean; isNew?: boolean; fromSync?: boolean; resyncable?: boolean }
  ) => boolean | void;
  setCurrentPage: (page: Page, tab?: string | null) => void;
  onOpenSyncedReview?: () => void;
}

export function useEnableBankingSync({
  isAuthenticated,
  isDataLoaded,
  isDemoMode,
  user,
  demoUser,
  accounts,
  setAccounts,
  transactionsRef,
  preferences,
  setPreferences,
  enableBankingConnections,
  setEnableBankingConnections,
  authorizedFetch,
  savePartialDataWithRetry,
  handleSaveAccount,
  handleSaveTransaction,
  setCurrentPage,
  onOpenSyncedReview,
}: UseEnableBankingSyncParams) {
  const [isSyncingBanks, setIsSyncingBanks] = useState(false);
  const syncingConnectionIdsRef = useRef<Set<string>>(new Set());
  const enableBankingConnectionsRef = useRef(enableBankingConnections);
  enableBankingConnectionsRef.current = enableBankingConnections;
  /** connectionId -> epoch ms until which the bank asked us to stop (ASPSP_RATE_LIMIT_EXCEEDED); in memory only. */
  const bankRateLimitedUntilRef = useRef<Map<string, number>>(new Map());
  /** `${connectionId}:${level}` pairs already announced this session, so each warning shows once. */
  const consentWarnedRef = useRef<Set<string>>(new Set());

  // Warn once per session as each bank consent nears its end (14 days, 7 days, last day, expired).
  useEffect(() => {
    if (!isDataLoaded || isDemoMode) return;
    for (const connection of enableBankingConnections) {
      if (!connection.sessionId) continue;
      const expiry = getConsentExpiry(connection.sessionExpiresAt);
      if (!expiry) continue;
      const key = `${connection.id}:${expiry.level}`;
      if (consentWarnedRef.current.has(key)) continue;
      consentWarnedRef.current.add(key);
      const show = expiry.level === 'expired' || expiry.level === 'last-day' ? toast.error : toast.warning;
      show(describeConsentExpiry(connection.selectedBank || 'Your bank', expiry), {
        duration: 10000,
        action: { label: 'Open connections', onClick: () => setCurrentPage('Integrations') },
      });
    }
  }, [enableBankingConnections, isDataLoaded, isDemoMode, setCurrentPage]);

  const fetchWithAuth = useCallback(async (url: string, options: RequestInit = {}) => {
    const response = await authorizedFetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    if (!response.ok) { const text = await response.text(); throw new Error(text || response.statusText); }
    return response;
  }, [authorizedFetch]);

  const handleFetchEnableBankingBanks = useCallback(async (payload: { applicationId: string; countryCode: string; clientCertificate: string; }) => {
    if (!isAuthenticated) throw new Error('You must be signed in to load banks.');
    const response = await fetchWithAuth('/api/enable-banking/aspsps', { method: 'POST', body: JSON.stringify({ applicationId: payload.applicationId.trim(), countryCode: payload.countryCode.trim().toUpperCase(), clientCertificate: payload.clientCertificate.trim(), }), })
      .catch(error => { throw new Error(parseApiError(error, 'Unable to load banks.').message); });
    const data = await response.json();
    const items: any[] = Array.isArray(data) ? data : data?.aspsps || [];
    if (items.length === 0) throw new Error('No banks returned.');
    return items.map((item: any, index: number) => ({
      id: item.id || item.aspsp_id || item.bank_id || item.name || `aspsp-${index}`,
      name: item.name || item.full_name || item.fullName || 'Bank',
      country: item.country || payload.countryCode,
      logo: typeof item.logo === 'string' ? item.logo : undefined,
      psuTypes: Array.isArray(item.psu_types || item.psuTypes) ? (item.psu_types || item.psuTypes) : undefined,
      maximumConsentValidity: Number.isFinite(Number(item.maximum_consent_validity ?? item.maximumConsentValidity))
        ? Number(item.maximum_consent_validity ?? item.maximumConsentValidity)
        : undefined,
      beta: item.beta === true,
      requiredPsuHeaders: Array.isArray(item.required_psu_headers) ? item.required_psu_headers.filter((h: unknown): h is string => typeof h === 'string') : undefined,
      authMethods: Array.isArray(item.auth_methods)
        ? item.auth_methods
            .filter((method: any) => method && typeof method.name === 'string')
            .map((method: any) => ({
              name: method.name as string,
              title: typeof method.title === 'string' ? method.title : method.name,
              psuType: typeof method.psu_type === 'string' ? method.psu_type : undefined,
              approach: typeof method.approach === 'string' ? method.approach : undefined,
              hidden: method.hidden_method === true,
              credentials: Array.isArray(method.credentials)
                ? method.credentials
                    .filter((c: any) => c && typeof c.name === 'string')
                    .map((c: any) => ({ name: c.name as string, title: typeof c.title === 'string' ? c.title : c.name, required: c.required === true, description: typeof c.description === 'string' ? c.description : undefined }))
                : [],
            }))
        : undefined,
    }));
  }, [fetchWithAuth, isAuthenticated]);

  const handleCreateEnableBankingConnection = useCallback(async (payload: { applicationId: string; countryCode: string; clientCertificate: string; selectedBank: string; connectionId?: string; authMethod?: string; credentials?: Record<string, string>; }) => {
    if (!isAuthenticated) return;

    let selectedBankId = '';
    let selectedBankName = '';
    let bankLogoUrl: string | undefined;
    let psuType: 'personal' | 'business' | undefined;
    let maximumConsentValidity: number | undefined;
    let requiredPsuHeaders: string[] | undefined;
    try {
      const bankData = JSON.parse(payload.selectedBank);
      selectedBankId = bankData.id;
      selectedBankName = bankData.name;
      if (typeof bankData.logo === 'string') bankLogoUrl = bankData.logo;
      if (bankData.psuType === 'personal' || bankData.psuType === 'business') psuType = bankData.psuType;
      if (Number.isFinite(Number(bankData.maximumConsentValidity))) maximumConsentValidity = Number(bankData.maximumConsentValidity);
      if (Array.isArray(bankData.requiredPsuHeaders)) requiredPsuHeaders = bankData.requiredPsuHeaders.filter((h: unknown): h is string => typeof h === 'string');
    } catch {
      selectedBankName = payload.selectedBank;
    }

    const connectionId = payload.connectionId || `eb-${uuidv4()}`;
    const existingConnection = payload.connectionId ? enableBankingConnections.find(conn => conn.id === payload.connectionId) : undefined;
    const baseConnection: EnableBankingConnection = {
      ...(existingConnection && { ...existingConnection }),
      id: connectionId,
      applicationId: (payload.applicationId || '').trim(),
      countryCode: (payload.countryCode || '').trim().toUpperCase(),
      status: 'pending',
      selectedBank: selectedBankName || existingConnection?.selectedBank,
      selectedBankId: selectedBankId || existingConnection?.selectedBankId,
      bankLogoUrl: bankLogoUrl || existingConnection?.bankLogoUrl,
      psuType: psuType || existingConnection?.psuType || 'personal',
      authMethod: payload.authMethod || existingConnection?.authMethod || undefined,
      maximumConsentValidity: maximumConsentValidity ?? existingConnection?.maximumConsentValidity,
      requiredPsuHeaders: requiredPsuHeaders ?? existingConnection?.requiredPsuHeaders,
      accounts: existingConnection?.accounts || [],
    };
    const currentConnections = enableBankingConnectionsRef.current;
    const nextConnections = existingConnection
      ? currentConnections.map(conn => (conn.id === connectionId ? baseConnection : conn))
      : [...currentConnections, baseConnection];
    enableBankingConnectionsRef.current = nextConnections;
    setEnableBankingConnections(nextConnections);
    persistPendingConnection(baseConnection);
    fetchWithAuth('/api/enable-banking/pending', {
      method: 'POST',
      body: JSON.stringify({ connection: baseConnection }),
    }).catch(error => {
      console.warn('Failed to persist pending Enable Banking connection to server', error);
    });
    if (!isDemoMode && isDataLoaded) { void savePartialDataWithRetry({ enableBankingConnections: nextConnections }); }
    try {
      const response = await fetchWithAuth('/api/enable-banking/authorize', {
        method: 'POST',
        body: JSON.stringify({
          applicationId: baseConnection.applicationId,
          clientCertificate: (payload.clientCertificate || '').trim() || undefined,
          countryCode: baseConnection.countryCode,
          aspspName: baseConnection.selectedBank,
          aspspId: baseConnection.selectedBankId,
          psuType: baseConnection.psuType,
          authMethod: baseConnection.authMethod,
          credentials: baseConnection.authMethod ? payload.credentials : undefined,
          maximumConsentValidity: baseConnection.maximumConsentValidity,
          language: (typeof navigator !== 'undefined' && navigator.language ? navigator.language.slice(0, 2).toLowerCase() : undefined),
          state: connectionId,
        }),
      });
      const data = await response.json();
      setEnableBankingConnections(prev => prev.map(conn => conn.id === connectionId ? { ...conn, authorizationId: data.authorizationId, lastError: undefined, } : conn));
      if (data.authorizationUrl) { window.location.href = data.authorizationUrl; }
    } catch (error: any) {
      const { message } = parseApiError(error, 'Unable to start authorization');
      setEnableBankingConnections(prev => prev.map(conn => conn.id === connectionId ? { ...conn, status: 'requires_update', lastError: message, } : conn));
      toast.error('Could not start the bank connection', { description: message.length > 200 ? `${message.slice(0, 197)}…` : message });
    }
  }, [enableBankingConnections, fetchWithAuth, isDataLoaded, isDemoMode, savePartialDataWithRetry, isAuthenticated, setEnableBankingConnections]);

  const runSyncConnection = useCallback(async (connectionId: string, connectionOverride?: EnableBankingConnection, syncOptions?: EnableBankingSyncOptions): Promise<number> => {
    if (!isAuthenticated) return 0;
    const connection = connectionOverride || enableBankingConnectionsRef.current.find(c => c.id === connectionId);
    if (!connection?.sessionId) return 0;
    if (syncingConnectionIdsRef.current.has(connectionId)) return 0;
    syncingConnectionIdsRef.current.add(connectionId);
    let newTransactionCount = 0;
    let updatedTransactionCount = 0;
    let settleSuggestionCount = 0;
    const syncTimestamp = new Date().toISOString();
    const truncatedAccountNames: string[] = [];
    const failedAccountNames: string[] = [];
    const balanceFailedNames: string[] = [];
    try {
      setEnableBankingConnections(prev => prev.map(conn => conn.id === connectionId ? { ...conn, lastError: undefined } : conn));
      // Reuse known session account UIDs when `/sessions/{id}` was fetched within the last 24h to save an upstream bank call.
      const sessionAgeMs = connection.lastSessionFetchAt ? Date.now() - Date.parse(connection.lastSessionFetchAt) : Number.POSITIVE_INFINITY;
      const shouldFetchSession = !connection.accounts?.length || !connection.sessionExpiresAt || !Number.isFinite(sessionAgeMs) || sessionAgeMs > 24 * 60 * 60 * 1000;
      const session = shouldFetchSession
        ? await fetchWithAuth('/api/enable-banking/session/fetch', { method: 'POST', body: JSON.stringify({ sessionId: connection.sessionId, applicationId: connection.applicationId, requiredPsuHeaders: connection.requiredPsuHeaders }), }).then(res => res.json())
        : null;
      const lastSessionFetchAt = shouldFetchSession ? syncTimestamp : connection.lastSessionFetchAt;
      const accountsFromSession: any[] = shouldFetchSession
        ? normalizeSessionAccounts(session)
        : connection.accounts.map(a => ({ uid: a.id, currency: a.currency, name: a.name, cash_account_type: a.cashAccountType, identification_hash: a.identificationHash, account_id: a.accountNumber ? { iban: a.accountNumber } : undefined }));
      const updatedAccounts: EnableBankingAccount[] = [];
      const importedTransactions: Transaction[] = [];
      const shouldSyncTransactions = (syncOptions?.transactionMode || 'full') !== 'none';
      const shouldUpdateLinkedAccountBalances = syncOptions?.updateBalance ?? true;
      const linkedAccountBalanceUpdates = new Map<string, BankBalanceReport>();

      const currentTransactions = transactionsRef.current;
      const existingMerchantNames = Array.from(
        new Set([
          ...Object.keys(preferences.merchantRules || {}),
          ...currentTransactions.map(t => t.merchant).filter((m): m is string => Boolean(m && m.trim())),
        ])
      );
      const linkedIbanToAccountName: Record<string, string> = {};
      for (const acc of accounts) {
        if (acc.accountNumber) {
          const clean = acc.accountNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          if (clean) linkedIbanToAccountName[clean] = acc.name;
        }
      }
      for (const conn of enableBankingConnections) {
        for (const ebAcc of conn.accounts || []) {
          if (ebAcc.accountNumber) {
            const clean = ebAcc.accountNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
            const linkedCrystal = ebAcc.linkedAccountId ? accounts.find(a => a.id === ebAcc.linkedAccountId) : undefined;
            if (clean) linkedIbanToAccountName[clean] = linkedCrystal?.name || ebAcc.name;
          }
        }
      }

      const userIdentities = [
        user ? `${user.firstName} ${user.lastName}`.trim() : undefined,
        demoUser ? `${demoUser.firstName} ${demoUser.lastName}`.trim() : undefined,
      ].filter((v): v is string => Boolean(v));

      const existingTxById = new Map<string, Transaction>(currentTransactions.map(tx => [tx.id, tx]));
      // A renewed consent gives every account a new uid; these keep each one on the account it was linked to.
      const crystalAccountNumbers = new Map<string, string>(accounts.filter(a => a.accountNumber).map(a => [a.id, a.accountNumber as string]));
      const claimedProviderAccountIds = new Set<string>();

      const prefetchedAccounts = await mapWithConcurrency(
        accountsFromSession, 2,
        async (account: any) => {
          const initialIds = extractProviderAccountIdentifiers(account);
          if (!initialIds.uid) {
            console.warn('Enable Banking account missing provider account id. Skipping.', account);
            return null;
          }
          const providerAccountId = initialIds.uid;
          const preMatchedAccount = matchExistingProviderAccount(connection.accounts || [], initialIds);
          const needsDetailsFetch = !preMatchedAccount || (!preMatchedAccount.accountNumber && !initialIds.accountNumber);
          const [details, balances] = await Promise.all([
            needsDetailsFetch
              ? fetchWithAuth(`/api/enable-banking/accounts/${encodeURIComponent(providerAccountId)}/details`, { method: 'POST', body: JSON.stringify({ applicationId: connection.applicationId, sessionId: connection.sessionId, requiredPsuHeaders: connection.requiredPsuHeaders }) }).then(res => res.json()).catch(() => null)
              : Promise.resolve(null),
            fetchWithAuth(`/api/enable-banking/accounts/${encodeURIComponent(providerAccountId)}/balances`, { method: 'POST', body: JSON.stringify({ applicationId: connection.applicationId, sessionId: connection.sessionId, requiredPsuHeaders: connection.requiredPsuHeaders }) }).then(res => res.json())
              .catch(error => { if (isConnectionWideError(error)) throw error; return { balanceError: parseApiError(error, 'Balance unavailable').message }; }),
          ]);
          return { account, providerAccountId, preMatchedAccount, details, balances };
        }
      );

      for (const prefetched of prefetchedAccounts) {
        if (!prefetched) continue;
        const { account, providerAccountId, details, balances } = prefetched;
        const identifiers = extractProviderAccountIdentifiers(account, details);
        const balanceError: string | undefined = balances?.balanceError;
        const resolvedBalance = balanceError ? { amount: 0, currency: undefined, balanceType: undefined, bookedBalance: undefined, availableBalance: undefined, balanceUpdatedAt: undefined } : resolveEnableBankingBalances(balances);
        const reportedCurrency = account?.currency || details?.currency || resolvedBalance.currency;
        const existingLinkedAccount = matchExistingProviderAccount(connection.accounts || [], identifiers, {
          exclude: claimedProviderAccountIds,
          name: details?.name || details?.product || account?.name || account?.product,
          currency: reportedCurrency,
          crystalAccountNumbers,
        });
        if (existingLinkedAccount) claimedProviderAccountIds.add(existingLinkedAccount.id);
        const currency = (reportedCurrency || existingLinkedAccount?.currency || 'EUR') as Currency;
        const linkedAccountId = existingLinkedAccount?.linkedAccountId;
        const accountName = details?.name || details?.product || account?.name || account?.product || existingLinkedAccount?.name || 'Bank account';

        if (identifiers.accountNumber) {
          const cleanOwn = identifiers.accountNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          const linkedCrystal = linkedAccountId ? accounts.find(a => a.id === linkedAccountId) : undefined;
          if (cleanOwn) linkedIbanToAccountName[cleanOwn] = linkedCrystal?.name || accountName;
        }

        updatedAccounts.push({
          id: providerAccountId,
          identificationHash: identifiers.identificationHash || existingLinkedAccount?.identificationHash,
          accountNumber: identifiers.accountNumber || existingLinkedAccount?.accountNumber,
          cashAccountType: (typeof account?.cash_account_type === 'string' && account.cash_account_type) || (typeof details?.cash_account_type === 'string' && details.cash_account_type) || existingLinkedAccount?.cashAccountType || undefined,
          name: accountName,
          bankName: connection.selectedBank || 'Enable Banking',
          currency,
          balance: balanceError ? existingLinkedAccount?.balance ?? 0 : resolvedBalance.amount,
          balanceType: balanceError ? existingLinkedAccount?.balanceType : resolvedBalance.balanceType,
          bookedBalance: balanceError ? existingLinkedAccount?.bookedBalance : resolvedBalance.bookedBalance,
          availableBalance: balanceError ? existingLinkedAccount?.availableBalance : resolvedBalance.availableBalance,
          balanceUpdatedAt: balanceError ? existingLinkedAccount?.balanceUpdatedAt : resolvedBalance.balanceUpdatedAt,
          linkedAccountId,
          syncStartDate: existingLinkedAccount?.syncStartDate,
          syncPending: existingLinkedAccount?.syncPending,
          deletedTransactionIds: existingLinkedAccount?.deletedTransactionIds,
          lastSyncedAt: existingLinkedAccount?.lastSyncedAt,
        });

        // Record every valid balance report resolved by priority (CLBD/ITBD preferred, falling back to XPCD/ITAV/FWAV/OPBD so banks like Revolut stay in sync with the Connections page).
        // Whether it updates the account's balance is decided per account (applyBankBalance).
        if (linkedAccountId && !balanceError && resolvedBalance.balanceType) {
          linkedAccountBalanceUpdates.set(linkedAccountId, {
            amount: resolvedBalance.amount,
            currency,
            type: resolvedBalance.balanceType,
            observedAt: toLocalDateTimeString(new Date()),
          });
        }

        const accountTargeted = !syncOptions?.targetAccountIds?.length
          || syncOptions.targetAccountIds.includes(providerAccountId)
          || (existingLinkedAccount?.id ? syncOptions.targetAccountIds.includes(existingLinkedAccount.id) : false);
        if (!shouldSyncTransactions || !linkedAccountId || !accountTargeted) {
          continue;
        }

        const dateFrom = computeSyncDateFrom({
          transactionMode: syncOptions?.transactionMode,
          syncStartDate: syncOptions?.syncStartDate,
          accountSyncStartDate: existingLinkedAccount?.syncStartDate,
          accountLastSyncedAt: existingLinkedAccount?.lastSyncedAt,
        });
        // Only use `strategy=longest` when importing >90 days of history (it issues extra bank calls and ignores `date_to`).
        // If `strategy=default` fails with WRONG_TRANSACTIONS_PERIOD, retry once with `strategy=longest`.
        const daysBack = dateFrom ? (Date.now() - Date.parse(dateFrom)) / 86_400_000 : 0;
        let strategy: 'default' | 'longest' = syncOptions?.transactionMode !== 'incremental' && daysBack > 90 ? 'longest' : 'default';
        const includePending = Boolean(syncOptions?.includePending ?? existingLinkedAccount?.syncPending);

        const fetchBookedPage = (pageContinuationKey?: string, activeStrategy: 'default' | 'longest' = strategy) =>
          fetchWithAuth(`/api/enable-banking/accounts/${encodeURIComponent(providerAccountId)}/transactions`, {
            method: 'POST',
            body: JSON.stringify({
              applicationId: connection.applicationId,
              sessionId: connection.sessionId,
              requiredPsuHeaders: connection.requiredPsuHeaders,
              dateFrom,
              continuationKey: pageContinuationKey,
              strategy: activeStrategy,
              transactionStatus: 'BOOK',
            }),
          }).then(res => res.json());

        let continuationKey: string | undefined;
        const seenPageKeys = new Set<string>();
        let pageCapReached = true;
        let accountError: string | undefined;
        try {
        for (let page = 0; page < 100; page += 1) {
          let txResponse: any;
          try {
            txResponse = await fetchBookedPage(continuationKey, strategy);
          } catch (pageErr) {
            const parsedPageErr = parseApiError(pageErr, '');
            if (page === 0 && strategy === 'default' && parsedPageErr.errorCode === 'WRONG_TRANSACTIONS_PERIOD') {
              strategy = 'longest';
              txResponse = await fetchBookedPage(undefined, 'longest');
            } else {
              throw pageErr;
            }
          }

          const bookedTransactions = txResponse?.transactions?.booked ?? txResponse?.booked ?? (Array.isArray(txResponse?.transactions) ? txResponse.transactions : []);
          bookedTransactions.forEach((providerTx: any) => {
            const mappedTx = mapEnableBankingTransaction(providerTx, {
              linkedAccountId,
              providerAccountId,
              currency,
              connectionId,
              accountDisplayName: accountName,
              ownerName: details?.owner_name || details?.ownerName || account?.owner_name,
              userIdentities,
              existingMerchantNames,
              linkedIbanToAccountName,
              ownAccountNumbers: identifiers.accountNumber ? [identifiers.accountNumber] : [],
            });
            if (mappedTx) {
              const legacyId = getLegacyEnableBankingTransactionId(providerTx, connectionId, providerAccountId);
              const legacyExisting = legacyId ? existingTxById.get(legacyId) : undefined;
              importedTransactions.push(legacyExisting ? { ...mappedTx, id: legacyExisting.id, sureId: legacyExisting.sureId ?? mappedTx.sureId } : mappedTx);
            }
          });

          const nextContinuationKey = txResponse?.continuation_key || txResponse?.continuationKey;
          if (!nextContinuationKey || seenPageKeys.has(nextContinuationKey)) { pageCapReached = false; break; }
          seenPageKeys.add(nextContinuationKey);
          continuationKey = nextContinuationKey;
        }

        // Opt-in pending (`PDNG`) authorizations: best-effort so banks without PDNG support never fail the account sync.
        if (includePending) {
          try {
            const pendingResponse = await fetchWithAuth(`/api/enable-banking/accounts/${encodeURIComponent(providerAccountId)}/transactions`, {
              method: 'POST',
              body: JSON.stringify({
                applicationId: connection.applicationId,
                sessionId: connection.sessionId,
                requiredPsuHeaders: connection.requiredPsuHeaders,
                transactionStatus: 'PDNG',
                strategy: 'default',
              }),
            }).then(res => res.json());
            const pendingTransactions = pendingResponse?.transactions?.pending ?? pendingResponse?.pending ?? (Array.isArray(pendingResponse?.transactions) ? pendingResponse.transactions : []);
            pendingTransactions.forEach((providerTx: any) => {
              const mappedTx = mapEnableBankingTransaction({ ...providerTx, status: providerTx?.status || 'PDNG' }, {
                linkedAccountId,
                providerAccountId,
                currency,
                connectionId,
                accountDisplayName: accountName,
                ownerName: details?.owner_name || details?.ownerName || account?.owner_name,
                userIdentities,
                existingMerchantNames,
                linkedIbanToAccountName,
                ownAccountNumbers: identifiers.accountNumber ? [identifiers.accountNumber] : [],
              });
              if (mappedTx) {
                const legacyId = getLegacyEnableBankingTransactionId(providerTx, connectionId, providerAccountId);
                const legacyExisting = legacyId ? existingTxById.get(legacyId) : undefined;
                importedTransactions.push({ ...(legacyExisting ? { ...mappedTx, id: legacyExisting.id, sureId: legacyExisting.sureId ?? mappedTx.sureId } : mappedTx), isPending: true });
              }
            });
          } catch (pendingErr) {
            if (isConnectionWideError(pendingErr)) throw pendingErr;
          }
        }
        } catch (error) {
          if (isConnectionWideError(error)) throw error;
          // Pages already read are kept (matching is idempotent); lastSyncedAt stays, so the next sync reads this range again.
          accountError = parseApiError(error, 'Transactions unavailable').message;
          failedAccountNames.push(accountName);
          updatedAccounts[updatedAccounts.length - 1] = { ...updatedAccounts[updatedAccounts.length - 1], lastSyncedAt: existingLinkedAccount?.lastSyncedAt, lastResult: { at: syncTimestamp, added: 0, updated: 0, skippedDeleted: 0, error: accountError } };
          continue;
        }
        if (balanceError) {
          balanceFailedNames.push(accountName);
          updatedAccounts[updatedAccounts.length - 1] = { ...updatedAccounts[updatedAccounts.length - 1], lastResult: { at: syncTimestamp, added: 0, updated: 0, skippedDeleted: 0, balanceError } };
        }

        if (pageCapReached) {
          truncatedAccountNames.push(updatedAccounts[updatedAccounts.length - 1].name);
          updatedAccounts[updatedAccounts.length - 1] = {
            ...updatedAccounts[updatedAccounts.length - 1],
            lastSyncedAt: existingLinkedAccount?.lastSyncedAt,
          };
        } else {
          updatedAccounts[updatedAccounts.length - 1] = {
            ...updatedAccounts[updatedAccounts.length - 1],
            lastSyncedAt: toLocalDateTimeString(new Date()),
          };
        }
      }

      if (importedTransactions.length > 0) {
        const matched = matchSyncedTransactions(transactionsRef.current, importedTransactions, { deleted: deletedIdsByAccount(connection), syncedAt: syncTimestamp });
        const deduped = matched.created;
        const toUpdate = matched.updates;
        newTransactionCount = deduped.length;
        updatedTransactionCount = toUpdate.length;
        settleSuggestionCount = matched.suggestions;
        const countBy = (rows: Transaction[]) => rows.reduce((m, tx) => m.set(tx.accountId, (m.get(tx.accountId) ?? 0) + 1), new Map<string, number>());
        const addedBy = countBy(deduped);
        const updatedBy = countBy(toUpdate);
        for (let k = 0; k < updatedAccounts.length; k += 1) {
          const acc = updatedAccounts[k];
          if (!acc.linkedAccountId || acc.lastResult?.error) continue;
          updatedAccounts[k] = { ...acc, lastResult: { at: syncTimestamp, added: addedBy.get(acc.linkedAccountId) ?? 0, updated: updatedBy.get(acc.linkedAccountId) ?? 0, skippedDeleted: matched.suppressed.get(acc.linkedAccountId) ?? 0, ...(acc.lastResult?.balanceError ? { balanceError: acc.lastResult.balanceError } : {}) } };
        }

        const brandUpdates: Record<string, string> = {};
        for (const tx of [...deduped, ...toUpdate]) {
          if (!tx.merchant) continue;
          const known = matchKnownBrand(tx.merchant);
          if (!known?.domain) continue;
          const logoKey = normalizeMerchantKey(tx.merchant);
          if (logoKey && !preferences.merchantRules?.[logoKey]?.logo) {
            brandUpdates[logoKey] = known.domain;
          }
        }
        if (Object.keys(brandUpdates).length > 0) {
          setPreferences(prev => {
            const nextRules = { ...(prev.merchantRules || {}) };
            for (const [logoKey, domain] of Object.entries(brandUpdates)) {
              if (!nextRules[logoKey]?.logo) {
                nextRules[logoKey] = { ...(nextRules[logoKey] || {}), logo: domain };
              }
            }
            return { ...prev, merchantRules: nextRules };
          });
        }

        if (deduped.length > 0 && handleSaveTransaction(deduped, [], { autoSpareChange: true, isNew: true }) === false) {
          // Refused (it would break a link): report it, and keep lastSyncedAt so the next sync offers these rows again (ACC-07).
          throw new Error('New transactions could not be saved.');
        }

        if (toUpdate.length > 0) {
          handleSaveTransaction(toUpdate, [], { fromSync: true });
        }
      }

      const currencyConflicts: string[] = [];
      if (linkedAccountBalanceUpdates.size > 0) {
        const todayIso = toLocalISOString(new Date());
        const currentTxs = transactionsRef.current;
        for (const acc of accounts) {
          const report = linkedAccountBalanceUpdates.get(acc.id);
          if (report && report.currency !== acc.currency) currencyConflicts.push(`${acc.name} is in ${acc.currency}, the bank reports ${report.currency}`);
        }
        setAccounts(prev => prev.map(acc => {
          const report = linkedAccountBalanceUpdates.get(acc.id);
          return report ? applyBankBalance(acc, report, currentTxs, { todayIso, updateBalance: shouldUpdateLinkedAccountBalances }).account : acc;
        }));
      }
      if (currencyConflicts.length > 0) {
        toast.warning('Balance not updated: currency differs', { description: `${currencyConflicts.join('. ')}. Crystal keeps the account's own currency and amounts; change the currency in Edit if the bank is right.` });
      }

      setEnableBankingConnections(prev => prev.map(conn => conn.id === connectionId ? {
        ...conn,
        status: 'ready',
        sessionExpiresAt: session?.access?.valid_until || conn.sessionExpiresAt,
        lastSessionFetchAt,
        accounts: updatedAccounts.map(account => ({
          ...account,
          deletedTransactionIds: matchExistingProviderAccount(conn.accounts || [], {
            uid: account.id,
            identificationHash: account.identificationHash,
            accountNumber: account.accountNumber,
          })?.deletedTransactionIds ?? account.deletedTransactionIds,
        })),
        lastSyncedAt: toLocalDateTimeString(new Date()),
      } : conn));
      const bankName = connection.selectedBank || 'your bank';
      if (failedAccountNames.length > 0) {
        toast.warning(`${bankName}: ${failedAccountNames.join(', ')} not synced`, { description: `${newTransactionCount} new transaction${newTransactionCount === 1 ? '' : 's'} from the other accounts were saved. Sync again to retry; nothing from the failed range is skipped.` });
      } else if (balanceFailedNames.length > 0) {
        toast.warning(`${bankName}: balance not updated for ${balanceFailedNames.join(', ')}`, { description: 'The bank didn’t return a balance this time. Transactions were synced; your balance is unchanged.' });
      } else if (truncatedAccountNames.length > 0) {
        toast.warning(`${bankName}: sync incomplete`, { description: `Very long history for ${truncatedAccountNames.join(', ')}. Sync again to fetch the rest.` });
      } else if (!syncOptions?.silent) {
        toast.success(`${bankName} synced`, {
          description: `${newTransactionCount} new transaction${newTransactionCount === 1 ? '' : 's'}${updatedTransactionCount ? `, ${updatedTransactionCount} updated` : ''}.${settleSuggestionCount ? ` ${settleSuggestionCount} may settle a pending one; check them in the Queue.` : ''}`,
          ...(newTransactionCount > 0 && onOpenSyncedReview ? { action: { label: 'Review new', onClick: onOpenSyncedReview } } : {}),
        });
      }
      return newTransactionCount;
    } catch (error: any) {
      const parsedError = parseApiError(error, 'Sync failed');
      const cleanMessage = parsedError.message;
      const requiresReauth = parsedError.requiresReauth ?? false;
      if (parsedError.errorCode === 'ASPSP_RATE_LIMIT_EXCEEDED') {
        const waitSeconds = parsedError.retryAfterSeconds ?? 6 * 60 * 60;
        bankRateLimitedUntilRef.current.set(connectionId, Date.now() + waitSeconds * 1000);
      }
      setEnableBankingConnections(prev => prev.map(conn => conn.id === connectionId ? {
        ...conn,
        status: requiresReauth ? 'requires_update' : conn.status,
        lastError: cleanMessage,
      } : conn));
      toast.error(`${connection.selectedBank || 'Bank'} sync failed`, { description: cleanMessage.length > 160 ? cleanMessage.slice(0, 157) + '…' : cleanMessage });
      return 0;
    } finally {
      syncingConnectionIdsRef.current.delete(connectionId);
    }
  }, [accounts, enableBankingConnections, fetchWithAuth, handleSaveTransaction, isAuthenticated, onOpenSyncedReview, preferences.merchantRules, setAccounts, setEnableBankingConnections, setPreferences, transactionsRef, user, demoUser]);

  const handleSyncEnableBankingConnection = useCallback(async (connectionId: string, connectionOverride?: EnableBankingConnection, syncOptions?: EnableBankingSyncOptions) => {
    await runSyncConnection(connectionId, connectionOverride, syncOptions);
  }, [runSyncConnection]);

  const handleSyncAllEnableBankingConnections = useCallback(async () => {
    const now = Date.now();
    const currentConnections = enableBankingConnectionsRef.current;
    const activeConnections = currentConnections.filter(c => c.sessionId && c.status !== 'pending' && (bankRateLimitedUntilRef.current.get(c.id) ?? 0) <= now);
    const skippedForRateLimit = currentConnections.filter(c => c.sessionId && c.status !== 'pending' && (bankRateLimitedUntilRef.current.get(c.id) ?? 0) > now);
    if (activeConnections.length === 0 && skippedForRateLimit.length > 0) {
      toast.info('Banks are rate limited', { description: `${skippedForRateLimit.map(c => c.selectedBank || 'A bank').join(', ')} limit${skippedForRateLimit.length === 1 ? 's' : ''} automatic requests. Try again in a few hours.` });
      return;
    }
    if (activeConnections.length === 0) {
      toast.info('No connected banks to sync yet', { description: 'Add a bank under Settings → Connections.' });
      return;
    }

    setIsSyncingBanks(true);
    let totalNew = 0;
    try {
      for (const connection of activeConnections) {
        const freshConnection = enableBankingConnectionsRef.current.find(c => c.id === connection.id) || connection;
        totalNew += await runSyncConnection(freshConnection.id, freshConnection, { transactionMode: 'incremental', silent: true });
      }
      toast.success(`Synced ${activeConnections.length} bank connection${activeConnections.length === 1 ? '' : 's'}`, {
        description: totalNew > 0 ? `${totalNew} new transaction${totalNew === 1 ? '' : 's'} ready to review.` : undefined,
        ...(totalNew > 0 && onOpenSyncedReview ? { action: { label: 'Review new', onClick: onOpenSyncedReview } } : {}),
      });
    } finally {
      setIsSyncingBanks(false);
    }
  }, [onOpenSyncedReview, runSyncConnection]);

  const handleResetDeletedBankTransactions = useCallback((connectionId: string) => {
    setEnableBankingConnections(prev => clearDeleted(prev, connectionId));
    toast.success('Deleted transactions reset. The next sync can bring them back.');
  }, [setEnableBankingConnections]);

  const handleDeleteEnableBankingConnection = useCallback((connectionId: string) => {
    const existing = enableBankingConnections.find(conn => conn.id === connectionId);
    if (existing?.sessionId) {
      fetchWithAuth(`/api/enable-banking/session/${encodeURIComponent(existing.sessionId)}`, {
        method: 'DELETE',
        body: JSON.stringify({ applicationId: existing.applicationId, requiredPsuHeaders: existing.requiredPsuHeaders }),
      }).catch(() => { /* best-effort upstream consent revocation */ });
    }
    setEnableBankingConnections(prev => prev.filter(conn => conn.id !== connectionId));
    removePendingConnection(connectionId);
  }, [enableBankingConnections, fetchWithAuth, setEnableBankingConnections]);

  const handleLinkEnableBankingAccount = useCallback((connectionId: string, providerAccountId: string, payload: EnableBankingLinkPayload) => {
    const connection = enableBankingConnections.find(conn => conn.id === connectionId);
    const providerAccount = connection?.accounts.find(a => a.id === providerAccountId);
    let finalLinkedAccountId: string | undefined = 'linkedAccountId' in payload ? payload.linkedAccountId : undefined;
    if ('newAccount' in payload) {
      const generatedId = `acc-${uuidv4()}`;
      handleSaveAccount({
        ...payload.newAccount,
        id: generatedId,
        accountNumber: providerAccount?.accountNumber || payload.newAccount.accountNumber,
        financialInstitution: connection?.selectedBank || providerAccount?.bankName || payload.newAccount.financialInstitution,
      });
      finalLinkedAccountId = generatedId;
    }
    if (!finalLinkedAccountId) return;
    setEnableBankingConnections(prev => prev.map(conn => {
      if (conn.id !== connectionId) return conn;
      return { ...conn, accounts: conn.accounts.map(a => a.id === providerAccountId ? { ...a, linkedAccountId: finalLinkedAccountId, syncStartDate: payload.syncStartDate, syncPending: payload.syncPending } : a) };
    }));
  }, [enableBankingConnections, handleSaveAccount, setEnableBankingConnections]);

  // When bank OAuth completes in Safari / SFSafariViewController outside a standalone PWA window,
  // pick up the completed session handoff automatically on return to the app.
  const hasPendingConnection = enableBankingConnections.some(c => c.status === 'pending' && !c.sessionId);
  useEffect(() => {
    if (!isAuthenticated || isDemoMode || !isDataLoaded || !hasPendingConnection) return;
    let cancelled = false;
    let checking = false;

    const checkHandoffs = async () => {
      if (cancelled || checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const response = await fetchWithAuth('/api/enable-banking/handoffs');
        const payload = await response.json().catch(() => ({ handoffs: [] }));
        const handoffs: Array<{ connectionId?: string | null; sessionId?: string; sessionExpiresAt?: string }> =
          Array.isArray(payload?.handoffs) ? payload.handoffs : [];
        if (cancelled || handoffs.length === 0) return;

        for (const handoff of handoffs) {
          if (!handoff.connectionId || !handoff.sessionId) continue;
          const existing = enableBankingConnectionsRef.current.find(c => c.id === handoff.connectionId);
          if (!existing) continue;
          const updated: EnableBankingConnection = {
            ...existing,
            sessionId: handoff.sessionId,
            sessionExpiresAt: handoff.sessionExpiresAt,
            authorizationId: undefined,
            status: 'ready',
            lastError: undefined,
          };
          enableBankingConnectionsRef.current = enableBankingConnectionsRef.current.map(c => c.id === existing.id ? updated : c);
          setEnableBankingConnections(prev => prev.map(c => c.id === existing.id ? updated : c));
          removePendingConnection(existing.id);
          await runSyncConnection(existing.id, updated);
          toast.success('Bank connected', { description: `${existing.selectedBank || 'Your bank'} is synced.`, duration: 5000 });
        }
      } catch {
        // Ignore transient offline errors; will check again on next focus.
      } finally {
        checking = false;
      }
    };

    void checkHandoffs();
    window.addEventListener('focus', checkHandoffs);
    document.addEventListener('visibilitychange', checkHandoffs);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', checkHandoffs);
      document.removeEventListener('visibilitychange', checkHandoffs);
    };
  }, [fetchWithAuth, hasPendingConnection, isAuthenticated, isDataLoaded, isDemoMode, runSyncConnection, setEnableBankingConnections]);

  const linkedEnableBankingAccountIds = useMemo(
    () => new Set(enableBankingConnections.flatMap(c => (c.accounts || []).map(a => a.linkedAccountId).filter(Boolean))),
    [enableBankingConnections]
  );

  const enableBankingLinkMap = useMemo(() => {
    const map = new Map<string, { connection: EnableBankingConnection; account: EnableBankingAccount }>();
    enableBankingConnections.forEach(c => (c.accounts || []).forEach(a => { if (a.linkedAccountId) map.set(a.linkedAccountId, { connection: c, account: a }); }));
    return map;
  }, [enableBankingConnections]);

  return {
    isSyncingBanks,
    handleFetchEnableBankingBanks,
    handleCreateEnableBankingConnection,
    handleSyncEnableBankingConnection,
    handleSyncAllEnableBankingConnections,
    handleResetDeletedBankTransactions,
    handleDeleteEnableBankingConnection,
    handleLinkEnableBankingAccount,
    linkedEnableBankingAccountIds,
    enableBankingLinkMap,
  };
}
