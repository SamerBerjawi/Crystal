import test from 'node:test';
import assert from 'node:assert/strict';
import { apyOn, withRateChange } from '../../utils/accountDetailModel';

test('A47 a month earns at the rate it had; changing the rate keeps the old one for earlier days', () => {
  const history = withRateChange({ apy: 2 }, 3, '2026-07-01');
  assert.deepEqual(history, [{ from: '0000-01-01', apy: 2 }, { from: '2026-07-01', apy: 3 }]);
  const account = { apy: 3, rateHistory: history };
  assert.deepEqual([apyOn(account, '2026-03-01'), apyOn(account, '2026-07-01'), apyOn(account, '2026-12-01')], [2, 3, 3]);
  assert.equal(apyOn({ apy: 1.5 }, '2026-01-01'), 1.5, 'no history: today\'s rate');
  assert.equal(withRateChange({ apy: 3, rateHistory: history }, 3, '2026-12-09'), history, 'unchanged rate adds nothing');
  assert.equal(withRateChange(undefined, 3, '2026-12-09'), undefined, 'a new account starts without history');
});

test('A57 plan interest: a monthly income draft at the estimate, never when there is no rate or one is already planned', async () => {
  const { plannedInterestDraft } = await import('../../utils/accountDetailModel');
  const account = { id: 's', name: 'S', type: 'Savings', balance: 1000, currency: 'EUR', apy: 2 } as never;
  const today = new Date(2026, 11, 10);
  const draft = plannedInterestDraft(account, 1.653, [], today);
  assert.deepEqual([draft?.type, draft?.amount, draft?.frequency, draft?.startDate, draft?.accountId], ['income', 1.65, 'monthly', '2027-01-01', 's']);
  assert.equal(plannedInterestDraft({ ...(account as object), apy: 0 } as never, 1.65, [], today), null);
  assert.equal(plannedInterestDraft(account, 1.65, [{ id: 'r', type: 'income', accountId: 's', description: 'Bank interest' } as never], today), null);
  assert.ok(plannedInterestDraft(account, 1.65, [{ id: 'r', type: 'income', accountId: 'other', description: 'Interest' } as never], today), 'another account’s interest does not count');
});
