import { test, expect, goTo, serverData } from '../fixtures/test';

for (const route of ['debt-payoff', 'fire', 'tasks']) {
  test('phase06 ' + route, async ({ authedPage: page, user }) => {
    await page.clock.setFixedTime(new Date('2026-03-04T12:00:00Z'));
    const seed = await serverData(user);
    const accounts = [
      { id: 'cash', type: 'Checking', balance: 112345, currency: 'EUR', name: 'Cash' },
      { id: 'debt', type: 'Other Liabilities', balance: -1000, currency: 'EUR', name: 'Deferred' },
    ];
    const tasks = ['2026-03-11','2026-03-03'].map((dueDate,i) => ({ id: 't'+i, title: i ? 'Past deadline' : 'Week deadline', linkedEntityType: 'goal', linkedEntityId: 'removed', linkedEntityName: 'Former goal', priority: 'High', status: 'To Do', dueDate }));
    const result = await user.api.post('/api/data', { data: { partial: true, data: { accounts, transactions: [], tasks, preferences: { ...seed.preferences, debtPlan: { extra: 100 } } } } });
    expect(result.status(), await result.text()).toBe(200);
    const before = await serverData(user);
    await goTo(page, '/'+route);
    const main = page.locator('main');
    if (route === 'debt-payoff') {
      await expect(main).toContainText('10 months');
      await page.getByLabel('Exact monthly extra').fill('300');
      await expect.poll(async () => (await serverData(user)).preferences.debtPlan.extra).toBe(300);
      await page.reload();
      await expect(main).toContainText('4 months');
    }
    if (route === 'fire') {
      await expect(main).toContainText(/112[, .]?345/);
      const slider = page.getByRole('slider', { name: /yearly return after inflation/i });
      await slider.press('ArrowRight');
      await expect.poll(async () => (await serverData(user)).preferences.fire?.expectedReturn).toBeCloseTo(0.055, 4);
      await page.reload();
      await expect(main).toContainText(/112[, .]?345/);
    }
    if (route === 'tasks') {
      await expect(main).toContainText('Past deadline');
      await page.getByText('Due in 7d', { exact: true }).click();
      await expect(main).toContainText('In 7 days');
      await expect(main).not.toContainText('Past deadline');
      const tick = page.getByRole('checkbox', { name: 'Week deadline done' });
      const status = async () => (await serverData(user)).tasks.find((t: {id:string}) => t.id === 't0').status;
      await tick.press('Space');
      await expect.poll(status).toBe('Done');
      await page.reload();
      await expect(tick).toBeChecked();
      await tick.press('Space');
      await expect.poll(status).toBe('To Do');
      await main.getByText('Week deadline',{exact:true}).click();
      await page.getByRole('textbox',{name:'Title'}).fill('Updated deadline');
      await page.getByRole('button',{name:'Save changes'}).click();
      const titles = async () => (await serverData(user)).tasks.map((task:{title:string}) => task.title);
      await expect.poll(titles).toContain('Updated deadline');
      await page.getByRole('button',{name:'Actions for Updated deadline'}).click();
      await page.getByRole('menuitem',{name:'Delete'}).click();
      await page.getByRole('button',{name:'Delete task'}).click();
      await expect.poll(titles).toEqual(['Past deadline']);
      await page.reload();
      await expect(main).toContainText('Past deadline');
      await expect(main).not.toContainText('Updated deadline');
    }
    expect((await serverData(user)).accounts).toEqual(before.accounts);
  });
}

test.describe('local calendar', () => {
  test.use({ timezoneId: 'Europe/Brussels' });
  test('phase06 open tasks roll over at midnight before DST', async ({authedPage: page, user}) => {
    await page.clock.install({time:new Date('2026-03-28T22:58:00Z')});
    const tasks = [{id:'midnight',title:'Midnight deadline',status:'To Do',priority:'High',dueDate:'2026-03-29'}];
    const r = await user.api.post('/api/data',{data:{partial:true,data:{tasks}}});
    expect(r.status()).toBe(200);
    await goTo(page,'/tasks');
    const main = page.locator('main');
    await expect(main.getByText('Tomorrow',{exact:true})).toBeVisible();
    await page.clock.fastForward(130000);
    await expect(main.getByText('Today',{exact:true})).toBeVisible();
  });
});
