/**
 * Accounts & Transactions 3.0 Phase 8 on a real backend, synthetic data only.
 * - AT-802: Data checks on All accounts list structural problems, never a bank-balance difference; dismiss and reopen
 *   are saved.
 * - AT-804: the main account and transaction pages do not overflow sideways at 320 and 414 px, with reduced motion.
 */
import { test, expect, goTo, serverData, waitForSave } from '../fixtures/test';

type User = Parameters<typeof serverData>[0];

const ACCOUNTS = [
  { id: 'qa-loan8', name: 'QA Loan Without Terms', type: 'Loan', balance: -5000, currency: 'EUR', principalAmount: 8000 },
  { id: 'qa-flat8', name: 'QA Old Valuation Flat', type: 'Property', balance: 180000, currency: 'EUR', purchaseDate: '2019-04-01' },
];

async function seed(user: User) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await serverData(user);
    const res = await user.api.post('/api/data', { data: { partial: true, data: { accounts: [...data.accounts, ...ACCOUNTS] }, previousUpdatedAt: data.lastUpdatedAt } });
    if (res.status() === 200) return;
    expect(res.status(), await res.text()).toBe(409);
  }
  throw new Error('could not seed');
}

test('AT-802 Data checks list structural problems only, and dismissals are saved', async ({ authedPage: page, user }) => {
  await seed(user);
  await goTo(page, '/accounts');
  const checks = page.getByRole('region', { name: 'Data checks' });
  await checks.scrollIntoViewIfNeeded();
  await expect(checks.getByText('QA Loan Without Terms has no full schedule')).toBeVisible();
  await expect(checks.getByText('QA Old Valuation Flat has not been valued in over a year')).toBeVisible();
  await expect(checks).not.toContainText(/reconcil|discrepanc|bank balance/i);

  const row = checks.getByRole('listitem').filter({ hasText: 'QA Loan Without Terms' });
  let saved = waitForSave(page);
  await row.getByRole('button', { name: 'Dismiss' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).preferences.dismissedDataIssues ?? []).toEqual([expect.stringMatching(/^loan:qa-loan8:/)]);
  await expect(checks.getByText('QA Loan Without Terms has no full schedule')).toHaveCount(0);

  await page.reload();
  await checks.scrollIntoViewIfNeeded();
  await expect(checks.getByText('QA Loan Without Terms has no full schedule')).toHaveCount(0);
  await checks.getByRole('button', { name: /Show dismissed \(1\)/ }).click();
  saved = waitForSave(page);
  await checks.getByRole('listitem').filter({ hasText: 'QA Loan Without Terms' }).getByRole('button', { name: 'Reopen' }).click();
  expect((await saved).status()).toBe(200);
  await expect.poll(async () => (await serverData(user)).preferences.dismissedDataIssues ?? []).toEqual([]);

  await checks.getByRole('listitem').filter({ hasText: 'QA Old Valuation Flat' }).getByRole('button', { name: 'Open account' }).click();
  await expect(page).toHaveURL(/\/accounts\/qa-flat8/);
});

test('AT-804 account and transaction pages do not overflow at 320 and 414 px', async ({ authedPage: page, user }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 768, 'phone widths only');
  await seed(user);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const overflowing: string[] = [];
  for (const width of [320, 414]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/accounts', '/accounts/qa-flat8', '/accounts/qa-loan8', '/transactions', '/rules', '/merchants']) {
      await goTo(page, path);
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (extra > 1) overflowing.push(`${path} at ${width}px: ${extra}px`);
    }
  }
  expect(overflowing).toEqual([]);
});

test('AT-8xx Phase 8 screenshots', async ({ authedPage: page, user }) => {
  const dir = process.env.AT3_SHOTS;
  test.skip(!dir || (page.viewportSize()?.width ?? 0) < 1024, 'set AT3_SHOTS to a folder to capture screenshots');
  test.setTimeout(Number(process.env.AT3_SHOTS_TIMEOUT ?? 600_000));
  await seed(user);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
      await goTo(page, '/accounts');
      await page.getByRole('region', { name: 'Data checks' }).evaluate(el => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${dir}/data-checks-${width}-${scheme}.png` });
    }
  }
});
