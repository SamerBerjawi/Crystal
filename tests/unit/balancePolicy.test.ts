import test from 'node:test';
import assert from 'node:assert/strict';
import type { Account, Transaction } from '../../types';
import { applyBankBalance } from '../../utils/balancePolicy';
import { buildAccount, draftFromAccount } from '../../utils/accountForm';

const acc = (over: Partial<Account> = {}): Account => ({ id: 'chk', name: 'Checking', type: 'Checking', balance: 1005.35, currency: 'EUR', ...over });
const report = { amount: 1000, currency: 'EUR' as const, type: 'CLBD', observedAt: '2026-12-09T08:00:00' };
const tx = (over: Partial<Transaction>) => ({ id: 'f', accountId: 'chk', date: '2027-01-05', description: 'rent', amount: -800, category: 'Rent', type: 'expense', currency: 'EUR', ...over } as Transaction);
const opts = { todayIso: '2026-12-09', updateBalance: true };

test('A01/A03 default policy: bank report sets the balance, keeps confirmed future rows, creates nothing', () => {
  const { account, outcome } = applyBankBalance(acc(), report, [tx({})], opts);
  assert.equal(outcome, 'updated');
  assert.equal(account.balance, 200);
  assert.deepEqual(account.bankObservation, report);
});

test('A02 "Keep my balance": report recorded, effective balance (with the user\'s 5.35 edit) untouched', () => {
  const { account, outcome } = applyBankBalance(acc({ balancePolicy: 'manual' }), report, [], opts);
  assert.equal(outcome, 'kept-by-policy');
  assert.equal(account.balance, 1005.35);
  assert.equal(account.bankObservation?.amount, 1000);
});

test('A04 transaction-only sync: observation refreshes, balance not reset', () => {
  const { account, outcome } = applyBankBalance(acc(), report, [], { ...opts, updateBalance: false });
  assert.equal(outcome, 'not-requested');
  assert.equal(account.balance, 1005.35);
});

test('A30 / ACC-06 bank reports another currency: neither currency nor balance reinterpreted', () => {
  const { account, outcome } = applyBankBalance(acc(), { ...report, currency: 'USD' }, [], opts);
  assert.equal(outcome, 'currency-differs');
  assert.equal(account.currency, 'EUR');
  assert.equal(account.balance, 1005.35);
});

test('A07 no discrepancy field, flag or penalty is produced', () => {
  const { account } = applyBankBalance(acc({ balancePolicy: 'manual' }), report, [], opts);
  assert.deepEqual(Object.keys(account).filter(k => /discrep|mismatch|reconcil|differ/i.test(k)), []);
});

test('D-AT-10 the form round-trips the policy and never sets one on accounts that had none', () => {
  const manual = acc({ balancePolicy: 'manual' });
  assert.equal(buildAccount(draftFromAccount(manual), { base: manual }).balancePolicy, 'manual');
  assert.equal(buildAccount({ ...draftFromAccount(manual), keepMyBalance: false }, { base: manual }).balancePolicy, 'bank');
  const plain = acc();
  assert.equal(buildAccount(draftFromAccount(plain), { base: plain }).balancePolicy, undefined);
});

test('non-booked balance reports (e.g. ITAV/XPCD) update drifted linked accounts to match the bank report', () => {
  const drifted = acc({ balance: 40.55 });
  const revolutReport = { amount: 5.79, currency: 'EUR' as const, type: 'ITAV', observedAt: '2026-12-28T10:00:00' };
  const { account, outcome } = applyBankBalance(drifted, revolutReport, [], { todayIso: '2026-12-28', updateBalance: true });
  assert.equal(outcome, 'updated');
  assert.equal(account.balance, 5.79);
  assert.deepEqual(account.bankObservation, revolutReport);
});

test('future-dated offsets use safe decimal math', () => {
  const futureA = tx({ id: 'f1', amount: -0.1 });
  const futureB = tx({ id: 'f2', amount: -0.2 });
  const { account, outcome } = applyBankBalance(acc({ balance: 5372.56 }), { amount: 5372.49, currency: 'EUR', type: 'CLBD', observedAt: '2026-12-28T10:00:00' }, [futureA, futureB], { todayIso: '2026-12-28', updateBalance: true });
  assert.equal(outcome, 'updated');
  assert.equal(account.balance, 5372.19);
});
