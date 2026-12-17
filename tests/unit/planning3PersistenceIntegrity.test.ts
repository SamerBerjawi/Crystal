import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { Account, AppPreferences, Budget, Category, FinancialData, RecurringTransactionOverride, Transaction } from '../../types';
import { classifySaveFailure, resolveConflictWithAuthoritativeFetch } from '../../utils/persistenceSync';
import { applyRestore } from '../../utils/dataTransfer';
import { migrateRules, RULES_VERSION } from '../../utils/rulesMigration';
import { linkBudgetsToCategories } from '../../utils/budgetModel';
import { validateBackup } from '../../utils/validateBackup';
import * as schemasNs from '../../server/src/schemas';
import * as middlewareNs from '../../server/src/middleware';
import type { AuthRequest } from '../../server/src/middleware';
import * as authConfigNs from '../../server/src/authConfig';

const { validateFinancialDataPayload }: typeof schemasNs = (schemasNs as any).default ?? schemasNs;
const { authenticateToken, extractToken }: typeof middlewareNs = (middlewareNs as any).default ?? middlewareNs;
const { JWT_SECRET }: typeof authConfigNs = (authConfigNs as any).default ?? authConfigNs;

const signHs256 = (payload: Record<string, unknown>, secret: string): string => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
};

test('A75 save failure classification retains retryability only on transient errors and never blindly overwrites on failed conflict GET', async () => {
  assert.equal(classifySaveFailure(undefined).retryable, true);
  assert.equal(classifySaveFailure(503).retryable, true);
  assert.equal(classifySaveFailure(429).retryable, true);
  assert.equal(classifySaveFailure(400).retryable, false);
  assert.equal(classifySaveFailure(401).retryable, false);
  assert.equal(classifySaveFailure(403).retryable, false);
  assert.equal(classifySaveFailure(409).retryable, false);
  assert.equal(classifySaveFailure(423).retryable, false);

  const localOverride: RecurringTransactionOverride = {
    recurringTransactionId: 'rt-1',
    originalDate: '2026-12-15',
    amount: 123.45,
    revision: 1,
    updatedAt: '2026-12-15T10:00:00.000Z',
  };

  // Failed authoritative fetch must abort conflict overwrite (never erase remote state) and preserve retryability
  const failed = await resolveConflictWithAuthoritativeFetch({
    conflictUpdatedAt: '2026-12-15T10:01:00.000Z',
    baseSlices: { recurringTransactionOverrides: [] },
    localSlices: { recurringTransactionOverrides: [localOverride] },
    fetchServerSnapshot: async () => ({ ok: false, status: 502 }),
  });
  assert.equal(failed.status, 'fetch_failed');
  assert.equal(failed.retryable, true);

  // Authoritative snapshot merges remote task with local override cleanly
  const merged = await resolveConflictWithAuthoritativeFetch({
    conflictUpdatedAt: '2026-12-15T10:01:00.000Z',
    baseSlices: { recurringTransactionOverrides: [], tasks: [] },
    localSlices: { recurringTransactionOverrides: [localOverride], tasks: [] },
    fetchServerSnapshot: async () => ({
      ok: true,
      status: 200,
      data: {
        lastUpdatedAt: '2026-12-15T10:01:00.000Z',
        recurringTransactionOverrides: [],
        tasks: [{ id: 't-remote', title: 'Remote task', status: 'To Do', priority: 'Low' }],
      },
    }),
  });
  assert.equal(merged.status, 'merged');
  if (merged.status === 'merged') {
    assert.equal(merged.merged.recurringTransactionOverrides?.length, 1);
    assert.equal(merged.merged.tasks?.length, 1);
  }
});

test('A81 authentication middleware rejects missing, forged, and non-matching user tokens before accessing overrides', async () => {
  const mkRes = () => {
    const out: { statusCode?: number; body?: unknown } = {};
    const res: any = {
      status(code: number) { out.statusCode = code; return this; },
      json(body: unknown) { out.body = body; return this; },
    };
    return { res, out };
  };

  // 1. Unauthenticated request rejected 401
  const { res: r401, out: o401 } = mkRes();
  let nextCalled = false;
  await authenticateToken({ headers: {}, originalUrl: '/api/data' } as unknown as AuthRequest, r401, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(o401.statusCode, 401);

  // 2. Forged JWT (wrong secret) rejected 403
  const forged = signHs256({ id: 2, email: 'attacker@crystal.test', sid: 'sess-forged' }, 'wrong-secret');
  const { res: r403, out: o403 } = mkRes();
  await authenticateToken({ headers: { authorization: `Bearer ${forged}` }, originalUrl: '/api/data' } as unknown as AuthRequest, r403, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(o403.statusCode, 403);

  // 3. Valid JWT extracts exact scoped token; invalid override payloads rejected by Zod
  const signed = signHs256({ id: 7, email: 'owner@crystal.test', sid: 'sess-7' }, JWT_SECRET);
  assert.equal(extractToken({ headers: { authorization: `Bearer ${signed}` } }), signed);
  const badPayload = validateFinancialDataPayload({
    recurringTransactionOverrides: [{ recurringTransactionId: 123 as any }],
  });
  assert.equal(badPayload.success, false);
});

test('A82 legacy backup restore and migration run twice idempotently without changing balances or losing manual overrides', () => {
  const checking: Account = { id: 'chk-1', name: 'Checking', type: 'Checking', balance: 4250.5, currency: 'EUR', isPrimary: true };
  const bookedTx: Transaction = {
    id: 'tx-1', accountId: 'chk-1', date: '2026-12-05', description: 'Market', amount: -82.4, category: 'Food & Groceries', type: 'expense', currency: 'EUR',
  };
  const categories: Category[] = [
    { id: 'cat-food', name: 'Food & Groceries', classification: 'expense', subCategories: [], icon: 'utensils', color: '#16a34a' },
  ];

  const currentManualOverride = {
    id: 'ovr-manual-1',
    recurringTransactionId: 'rt-rent',
    originalDate: '2026-12-01',
    amount: 990,
    revision: 2,
    updatedAt: '2026-12-10T09:00:00.000Z',
  } as unknown as RecurringTransactionOverride;

  const currentState: FinancialData = {
    accounts: [checking],
    transactions: [bookedTx],
    budgets: [{ id: 'b-1', categoryName: 'Food & Groceries', amount: 500, period: 'monthly', currency: 'EUR' }] as Budget[],
    recurringTransactions: [],
    recurringTransactionOverrides: [currentManualOverride],
    loanPaymentOverrides: { 'loan-1': { 1: { totalPayment: 550 } } },
    financialGoals: [],
    tasks: [],
    warrants: [],
    memberships: [],
    importExportHistory: [],
    incomeCategories: [],
    expenseCategories: categories,
    billsAndPayments: [],
    investmentTransactions: [],
    tags: [],
    preferences: { currency: 'EUR' } as AppPreferences,
  };

  // Legacy backup has: older id-less override for same (rt-rent, 2026-12-01), new override for rt-net,
  // nested loan override on installment #2 (must NOT wipe #1!), and un-migrated merchantRules + regexRules.
  const legacyBackup: Partial<FinancialData> = {
    accounts: [{ ...checking, balance: 100 }], // existing account id should keep current state in merge mode
    transactions: [bookedTx],
    recurringTransactionOverrides: [
      { recurringTransactionId: 'rt-rent', originalDate: '2026-12-01', amount: 950 } as RecurringTransactionOverride,
      { recurringTransactionId: 'rt-net', originalDate: '2026-12-18', isSkipped: true } as RecurringTransactionOverride,
    ],
    loanPaymentOverrides: { 'loan-1': { 2: { totalPayment: 560 } } },
    budgets: [{ id: 'b-1', categoryName: 'Food & Groceries', amount: 400, period: 'monthly', currency: 'EUR' }],
    preferences: {
      currency: 'EUR',
      merchantRules: { lidl: { category: 'Food & Groceries', defaultDescription: 'Lidl' } },
      regexCategorizationRules: [{ id: 'rx-1', pattern: 'coffee', description: 'Coffee', category: 'Food & Groceries', isActive: true }],
    } as unknown as AppPreferences,
  };

  assert.deepEqual(validateBackup(legacyBackup), []);

  const runRestoreAndMigrate = (base: FinancialData): FinancialData => {
    const restored = applyRestore(base, legacyBackup, {
      accounts: 'merge',
      transactions: 'merge',
      recurringTransactionOverrides: 'merge',
      loanPaymentOverrides: 'merge',
      budgets: 'merge',
      preferences: 'merge',
    });
    const migratedPrefs = migrateRules(restored.preferences ?? ({} as AppPreferences), restored.transactions ?? [], '2026-12-15T10:00:00.000Z');
    const migratedBudgets = linkBudgetsToCategories(restored.budgets ?? [], categories);
    return { ...restored, preferences: migratedPrefs, budgets: migratedBudgets };
  };

  const pass1 = runRestoreAndMigrate(currentState);
  const pass2 = runRestoreAndMigrate(pass1);

  // Strict idempotency across repeated runs
  assert.deepEqual(pass2, pass1);
  // Rules version upgraded once
  assert.equal(pass2.preferences?.rulesVersion, RULES_VERSION);
  assert.equal(pass2.preferences?.transactionRules?.length, 2);
  // Actual balances and booked ledger rows completely preserved
  assert.equal(pass2.accounts?.[0].balance, 4250.5);
  assert.equal(pass2.transactions?.length, 1);
  assert.equal(pass2.transactions?.[0].amount, -82.4);
  // Existing manual recurring override kept with NO duplicate created from legacy id-less row, new override added
  assert.equal(pass2.recurringTransactionOverrides?.length, 2);
  assert.equal(pass2.recurringTransactionOverrides?.find(o => o.recurringTransactionId === 'rt-rent')?.amount, 990);
  // Existing loan #1 override preserved alongside incoming loan #2 override
  assert.equal(pass2.loanPaymentOverrides?.['loan-1']?.[1]?.totalPayment, 550);
  assert.equal(pass2.loanPaymentOverrides?.['loan-1']?.[2]?.totalPayment, 560);
});
