import { z } from 'zod';
import {
    PERSISTED_SLICE_KEYS,
    ENTITY_ARRAY_KEYS,
    ORDER_ARRAY_KEYS,
    OBJECT_SLICE_KEYS,
    DELTA_ELIGIBLE_KEYS,
    type PersistedSliceKey,
} from './sliceRegistry';

export {
    PERSISTED_SLICE_KEYS,
    ENTITY_ARRAY_KEYS,
    ORDER_ARRAY_KEYS,
    OBJECT_SLICE_KEYS,
    DELTA_ELIGIBLE_KEYS,
    type PersistedSliceKey,
};

const MAX_ENTITY_ARRAY_LENGTH = 100_000;
const MAX_DELTA_ITEMS = 25_000;
const MAX_PATCH_OPERATIONS = 1_000;

// Calendar-valid "YYYY-MM-DD" optionally followed by a valid ISO time portion (rejects trailing garbage).
export const isValidDateString = (value: string): boolean => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1) return false;
    return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
};
const dateString = z.string().refine(isValidDateString, { message: 'must be a valid YYYY-MM-DD date' });
const nonEmptyId = z.string().trim().min(1, { message: 'must be a non-empty string' }).max(256);

const finiteNumberSchema = z.union([
    z.number().refine(Number.isFinite, { message: 'must be a finite number' }),
    z.string().transform((value, ctx) => {
        const trimmed = value.trim();
        if (!trimmed) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'must be a finite number' });
            return z.NEVER;
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'must be a finite number' });
            return z.NEVER;
        }
        return parsed;
    }),
]);

export const accountSchema = z.object({
    id: nonEmptyId,
    name: z.string(),
    type: z.string(),
    balance: finiteNumberSchema,
    currency: z.string(),
    subType: z.string().optional(),
    status: z.string().optional(),
    includeInAnalytics: z.boolean().optional(),
    vacantMonths: z.array(z.string()).optional(),
}).passthrough();

export const transactionSchema = z.object({
    id: nonEmptyId,
    accountId: z.string(),
    amount: finiteNumberSchema,
    date: dateString,
    description: z.string(),
    category: z.string().optional(),
    type: z.string().optional(),
    currency: z.string().optional(),
    assetId: z.string().optional(),
}).passthrough();

const goalSourceLinkSchema = z.object({
    kind: z.enum(['bill', 'invoice', 'trip', 'recurring']),
    id: nonEmptyId,
    label: z.string().optional(),
}).passthrough();

export const financialGoalSchema = z.object({
    id: nonEmptyId,
    name: z.string(),
    amount: finiteNumberSchema,
    currency: z.string(),
    type: z.string().optional(),
    goalKind: z.enum(['virtual-reserve', 'transfer', 'expense-milestone', 'expected-income', 'investment', 'debt-reduction', 'ongoing', 'project']).optional(),
    priority: z.enum(['mandatory', 'protected', 'flexible']).optional(),
    isVirtualReserve: z.boolean().optional(),
    reserveAccountId: z.string().optional(),
    isEmergencyCushion: z.boolean().optional(),
    fundingSources: z.array(z.object({
        accountId: nonEmptyId,
        sharePct: finiteNumberSchema.optional(),
        amount: finiteNumberSchema.optional(),
    }).passthrough()).optional(),
    sourceLinks: z.array(goalSourceLinkSchema).optional(),
    expenseTransactionIds: z.array(nonEmptyId).optional(),
    expenseSettledAmount: finiteNumberSchema.refine(val => val >= 0).optional(),
    milestones: z.array(z.object({
        id: nonEmptyId,
        name: z.string(),
        kind: z.enum(['deposit', 'installment', 'final-payment', 'income']),
        amount: finiteNumberSchema.refine(val => val >= 0),
        date: dateString,
        accountId: z.string().optional(),
        currency: z.string().optional(),
        priority: z.enum(['mandatory', 'protected', 'flexible']).optional(),
        sourceLink: goalSourceLinkSchema.optional(),
        paid: z.boolean().optional(),
        paidTransactionId: z.string().optional(),
    }).passthrough()).optional(),
    notes: z.string().optional(),
    bookedContributions: z.array(z.object({
        transactionId: nonEmptyId,
        manualOverlap: finiteNumberSchema.refine(amount => amount >= 0),
    })).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
}).passthrough();

export const recurringTransactionSchema = z.object({
    id: nonEmptyId,
    accountId: z.string(),
    amount: finiteNumberSchema,
    frequency: z.string(),
    startDate: dateString,
    spendingAllowance: z.object({
        kind: z.literal('allowance'),
        mode: z.enum(['manual', 'auto']),
        accountAllocations: z.array(z.object({
            accountId: nonEmptyId,
            amount: finiteNumberSchema.refine(val => val >= 0, { message: 'allocation amount must be non-negative' }),
        })).optional(),
        eligibleAccountIds: z.array(z.string()).optional(),
        eligibleCategories: z.array(z.string()).optional(),
        excludedTransactionIds: z.array(z.string()).optional(),
        carryPolicy: z.enum(['none', 'carry-unused']).optional(),
        includePendingInAuto: z.boolean().optional(),
        seasonalAmounts: z.array(z.object({
            id: nonEmptyId,
            fromDate: dateString,
            toDate: dateString,
            amount: finiteNumberSchema.refine(val => val >= 0, { message: 'seasonal amount must be non-negative' }),
            label: z.string().optional(),
        })).optional(),
        originBudgetCategory: z.string().optional(),
    }).passthrough().optional(),
    subscriptionDetails: z.object({
        cancellationDeadline: dateString.optional(),
        accessEndsOn: dateString.optional(),
        noticeDays: finiteNumberSchema.refine(val => val >= 0 && val <= 365).optional(),
        billingTerm: z.enum(['monthly', 'quarterly', 'semiannual', 'annual', 'custom']).optional(),
        prepaidNonRefundable: z.boolean().optional(),
        priceHistory: z.array(z.object({
            id: nonEmptyId,
            effectiveDate: dateString,
            amount: finiteNumberSchema.refine(val => val >= 0),
            status: z.enum(['confirmed', 'estimated']),
            note: z.string().optional(),
        }).passthrough()).optional(),
    }).passthrough().optional(),
}).passthrough();

const entityRecordSchema = z.record(z.string(), z.any());
const deltaIdEntitySchema = entityRecordSchema.refine(
    (item) => typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 256,
    { message: 'delta entity must have a non-empty string id' }
);

export const entityDeltaSchema = z.object({
    upserts: z.array(deltaIdEntitySchema).max(MAX_DELTA_ITEMS).optional(),
    deletedIds: z.array(nonEmptyId).max(MAX_DELTA_ITEMS).optional(),
}).strict();

export const preferencesSchema = z.object({
    currency: z.string().optional(),
    displayCurrency: z.string().optional(),
    language: z.string().optional(),
    timezone: z.string().optional(),
    dateFormat: z.string().optional(),
    numberFormat: z.enum(['auto', 'en-US', 'en-GB', 'de-DE', 'fr-FR']).optional(),
    country: z.string().optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    accent: z.enum(['forest', 'ocean', 'plum', 'copper', 'graphite']).optional(),
    autoLockMinutes: finiteNumberSchema.optional(),
    onboardingCompleted: z.boolean().optional(),
    isPrivacyMode: z.boolean().optional(),
    financialYearStartMonth: finiteNumberSchema.optional(),
    safeToSpendCushion: finiteNumberSchema.optional(),
    rulesVersion: finiteNumberSchema.optional(),
    showBalanceAdjustments: z.boolean().optional(),
    excludeTransfersFromAnalytics: z.boolean().optional(),
    ignoredSubscriptions: z.array(z.string()).optional(),
    ignoredBillMatches: z.array(z.string()).optional(),
    ignoredTransferMatches: z.array(z.string()).optional(),
    dismissedBillNotifications: z.array(z.string()).optional(),
    dismissedInsights: z.array(z.string()).optional(),
    dismissedAllowanceSuggestions: z.array(z.string()).optional(),
    activeGoalIds: z.array(z.string()).optional(),
    knownGoalIds: z.array(z.string()).optional(),
    hiddenMerchants: z.array(z.string()).optional(),
    actionIssueDismissals: z.record(z.string(), z.string()).optional(),
    actionIssueSnoozes: z.record(z.string(), z.string()).optional(),
    recurringWorkflows: z.array(entityRecordSchema).max(25).optional(),
    workflowCompletionHistory: z.array(entityRecordSchema).max(500).optional(),
    actionNotificationShowAmounts: z.boolean().optional(),
    benchmarkPicks: z.array(z.string()).max(10).optional(),
    forecastSnapshots: z.array(entityRecordSchema).max(100).optional(),
    forecastSnapshotConfig: z.object({
        cadence: z.enum(['off', 'weekly', 'monthly']),
        maxRetained: finiteNumberSchema,
        lastAutoSnapshotDate: dateString.optional(),
    }).passthrough().optional(),
    investmentLibrary: z.object({
        instruments: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH),
        listings: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH),
        positions: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH),
        unresolvedCollisions: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH),
        migrationVersion: finiteNumberSchema.optional(),
    }).passthrough().optional(),
    historicalFx: z.object({
        rates: z.record(z.string(), entityRecordSchema),
        manualOverrides: z.record(z.string(), entityRecordSchema),
        lastSyncedFrom: dateString.optional(),
        lastSyncedTo: dateString.optional(),
    }).passthrough().optional(),
}).passthrough();

export const recurringTransactionOverrideSchema = z.object({
    recurringTransactionId: nonEmptyId,
    originalDate: dateString,
    amount: finiteNumberSchema.optional(),
    date: dateString.optional(),
    expectedDate: dateString.optional(),
    accountId: z.string().optional(),
    description: z.string().optional(),
    isSkipped: z.boolean().optional(),
    suppressed: z.boolean().optional(),
    manualResolution: z.boolean().optional(),
    closedPeriod: z.boolean().optional(),
    revision: finiteNumberSchema.optional(),
    updatedAt: z.string().optional(),
    reason: z.string().optional(),
}).passthrough();

export const forecastScenarioSchema = z.object({
    id: nonEmptyId,
    name: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    version: finiteNumberSchema,
    baselineRevision: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    assumptions: z.object({
        incomeChange: finiteNumberSchema,
        excludeConditionalIncome: z.boolean().optional(),
        excludeSpendingAllowances: z.boolean().optional(),
        allowanceChange: finiteNumberSchema.optional(),
        marketReturn: finiteNumberSchema,
        inflation: finiteNumberSchema,
        creditedInterestOnly: z.boolean().optional(),
        fxShockPct: finiteNumberSchema.optional(),
        incomeDelayDays: finiteNumberSchema.optional(),
        extraMonthlyDebtCost: finiteNumberSchema.optional(),
    }).passthrough(),
    changes: z.array(entityRecordSchema).max(500),
    suppressDebtAccountIds: z.array(nonEmptyId).optional(),
    isStressPreset: z.boolean().optional(),
}).passthrough();

const deltaEligibleKeySet = new Set<string>(DELTA_ELIGIBLE_KEYS);

export const financialDataSchema = z.object({
    preferences: preferencesSchema.optional(),
    deltas: z.record(
        z.string().refine(key => deltaEligibleKeySet.has(key), { message: 'deltas are only supported for delta-eligible slices' }),
        entityDeltaSchema,
    ).optional(),
    accounts: z.array(accountSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    transactions: z.array(transactionSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    investmentTransactions: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    recurringTransactions: z.array(recurringTransactionSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    recurringTransactionOverrides: z.array(recurringTransactionOverrideSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    financialGoals: z.array(financialGoalSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    budgets: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    tasks: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    warrants: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    memberships: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    importExportHistory: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    billsAndPayments: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    forecastScenarios: z.array(forecastScenarioSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    invoices: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    tags: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    predictions: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    lifeEvents: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    cleanupProposals: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    enableBankingConnections: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    incomeCategories: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    expenseCategories: z.array(entityRecordSchema).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    accountOrder: z.array(z.string()).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    taskOrder: z.array(z.string()).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    goalOrder: z.array(z.string()).max(MAX_ENTITY_ARRAY_LENGTH).optional(),
    loanPaymentOverrides: z.record(z.string(), z.any()).optional(),
    manualWarrantPrices: z.record(z.string(), z.any()).optional(),
    priceHistory: z.record(z.string(), z.any()).optional(),
    userStats: z.record(z.string(), z.any()).optional(),
    userProfile: z.record(z.string(), z.any()).optional(),
    lastUpdatedAt: z.string().optional(),
}).passthrough();

const investmentDeltaSchema = z.object({
    id: nonEmptyId,
    symbol: z.string().optional(),
    date: dateString.optional(),
    quantity: finiteNumberSchema.optional(),
    price: finiteNumberSchema.optional(),
    total: finiteNumberSchema.optional(),
    fee: finiteNumberSchema.optional(),
    withholding: finiteNumberSchema.optional(),
    grossAmount: finiteNumberSchema.optional(),
    netAmount: finiteNumberSchema.optional(),
    settlementAmount: finiteNumberSchema.optional(),
    fxRate: finiteNumberSchema.optional(),
    splitRatio: finiteNumberSchema.optional(),
    personalCashCost: finiteNumberSchema.optional(),
    taxableBasis: finiteNumberSchema.optional(),
    tradeDate: dateString.optional(),
    settlementDate: dateString.optional(),
    effectiveDate: dateString.optional(),
    accountId: z.string().optional(),
    instrumentId: z.string().optional(),
    listingId: z.string().optional(),
    positionId: z.string().optional(),
    eventType: z.string().optional(),
    status: z.enum(['booked', 'pending', 'future', 'reversed', 'unresolved']).optional(),
}).passthrough();

export const validateFinancialDataPayload = (
    body: unknown
): { success: boolean; data?: z.infer<typeof financialDataSchema>; error?: string } => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { success: false, error: 'Request body must be a non-empty object.' };
    }

    const payload = body as Record<string, any>;
    if (payload.partial) {
        if (
            payload.data !== undefined &&
            (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data))
        ) {
            return { success: false, error: 'Partial payload data must be a plain object.' };
        }
    }

    const targetData = payload.partial
        ? { ...(payload.data || {}), ...(payload.deltas !== undefined ? { deltas: payload.deltas } : {}) }
        : payload;

    const result = financialDataSchema.safeParse(targetData);
    if (!result.success) {
        const issueMsg = result.error.issues
            .map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`)
            .join('; ');
        return { success: false, error: `Invalid payload structure: ${issueMsg}` };
    }

    if (result.data.deltas?.transactions?.upserts) {
        const txCheck = z.array(transactionSchema).safeParse(result.data.deltas.transactions.upserts);
        if (!txCheck.success) {
            const issueMsg = txCheck.error.issues
                .map(issue => `deltas.transactions.upserts.${issue.path.join('.')}: ${issue.message}`)
                .join('; ');
            return { success: false, error: `Invalid payload structure: ${issueMsg}` };
        }
        result.data.deltas.transactions.upserts = txCheck.data;
    }

    if (result.data.deltas?.investmentTransactions?.upserts) {
        const invCheck = z.array(investmentDeltaSchema).safeParse(result.data.deltas.investmentTransactions.upserts);
        if (!invCheck.success) {
            const issueMsg = invCheck.error.issues
                .map(issue => `deltas.investmentTransactions.upserts.${issue.path.join('.')}: ${issue.message}`)
                .join('; ');
            return { success: false, error: `Invalid payload structure: ${issueMsg}` };
        }
        result.data.deltas.investmentTransactions.upserts = invCheck.data;
    }

    return { success: true, data: result.data };
};

const isSafePatchPath = (path: string): boolean => {
    const segments = path.split('/').slice(1);
    if (segments.length < 1 || segments.length > 2) return false;
    return !segments.some(s => s === '__proto__' || s === 'constructor' || s === 'prototype');
};

export const jsonPatchOperationSchema = z.object({
    op: z.enum(['add', 'remove', 'replace', 'test']),
    path: z.string().startsWith('/').refine(isSafePatchPath, { message: 'patch path must have 1 or 2 safe segments' }),
    value: z.any().optional(),
}).superRefine((op, ctx) => {
    if (op.op !== 'remove' && op.value === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'value is required for add, replace, and test operations' });
    }
});

export type JsonPatchOperation = z.infer<typeof jsonPatchOperationSchema>;

export const jsonPatchPayloadSchema = z.union([
    z.object({
        patch: z.array(jsonPatchOperationSchema).min(1).max(MAX_PATCH_OPERATIONS),
        previousUpdatedAt: z.string().nullable().optional(),
    }),
    z.array(jsonPatchOperationSchema).min(1).max(MAX_PATCH_OPERATIONS),
]);

export const validateJsonPatchPayload = (
    body: unknown
): { success: boolean; patch?: JsonPatchOperation[]; previousUpdatedAt?: string | null; error?: string } => {
    if (!body || (typeof body !== 'object' && !Array.isArray(body))) {
        return { success: false, error: 'Request body must be a non-empty object or array of patch operations.' };
    }

    const result = jsonPatchPayloadSchema.safeParse(body);
    if (!result.success) {
        const issueMsg = result.error.issues
            .map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`)
            .join('; ');
        return { success: false, error: `Invalid JSON Patch payload structure: ${issueMsg}` };
    }

    if (Array.isArray(result.data)) {
        return { success: true, patch: result.data };
    }

    return { success: true, patch: result.data.patch, previousUpdatedAt: result.data.previousUpdatedAt };
};

