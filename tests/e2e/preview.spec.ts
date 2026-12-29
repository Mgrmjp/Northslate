/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test('three featured previews, filters, evidence, sharing and return', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await context.grantPermissions(['clipboard-write', 'clipboard-read']);
  await page.goto('/');
  await expect(page.locator('.zone option[value="America/Chicago"]')).toBeAttached();
  await expect(page.locator('.card')).toHaveCount(3);
  await expect(page.locator('.nba.card')).toContainText('01:30');
  await expect(page.locator('.nfl.card')).toContainText('50%');
  await expect(page.getByText('No other games in this period.')).toBeVisible();
  await expect(page.locator('.nhl.card')).toContainText('60%');
  await expect(page.locator('.nhl.card time')).toContainText('27.12.2026');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Wild' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page).toHaveURL(/team=wild&date=tomorrow/);
  await page.locator('.card').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Alex North')).toBeVisible();
  expect(await page.locator('.detail').innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  await expect(page.locator('.numbers')).toContainText('1.60');
  await expect(page.locator('.numbers')).toContainText('0.90');
  const meetings = page.locator('details').filter({ hasText: 'Show 5 meetings' });
  await meetings.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(meetings.locator('li')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('status')).toContainText('Link copied');
  await page.goBack();
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Tomorrow' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Time zone').selectOption('America/Chicago');
  await expect(page.locator('.card')).toContainText('19:00');
  await expect(page.locator('.nhl.card time')).toContainText('Sat, Dec 26');
  await page.reload();
  await expect(page.locator('.card')).toContainText('19:00');
  expect(errors).toEqual([]);
});

test('one failed next-game request leaves the other teams usable', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.zone option[value="America/Chicago"]')).toBeAttached();
  const { teams } = await (await page.request.get('/api/v1/teams')).json();
  await page.route(`**/teams/${teams[1].id}/next`, route => route.fulfill({ status: 503, body: '{}' }));
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByText('Schedule unavailable')).toBeVisible();
  await expect(page.locator('.card')).toHaveCount(2);
  await expect(page.locator('.card.nfl')).toContainText('Vikings');
});

test('focus refreshes the schedule and narrow screens stay within the viewport', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.zone option[value="America/Chicago"]')).toBeAttached();
  const requested = page.waitForRequest('**/api/v1/teams');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await requested;
  for (const width of [320,375,768,1024,1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('refreshes at puck drop and removes a started game from the schedule', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T00:59:00Z') });
  await page.goto('/');
  await expect(page.locator('.zone option[value="America/Chicago"]')).toBeAttached();
  await expect(page.locator('.card.nhl')).toBeVisible();
  const { teams } = await (await page.request.get('/api/v1/teams')).json();
  await page.route(`**/teams/${teams[0].id}/next`, async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), game: null, status: 'Next game not yet listed' } });
  });
  await page.route('**/api/v1/games?*', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ json: { ...data, games: data.games.filter((g: {league: string}) => g.league !== 'nhl') } });
  });
  await page.clock.fastForward(61000);
  await expect(page.getByText('Next game not yet listed')).toBeVisible();
  await expect(page.locator('.card.nhl')).toHaveCount(0);
});

test('public scope and evidence revisions', async ({ request }) => {
  const api = '/api/v1';
  const { games } = await (await request.get(`${api}/games?from=2026-12-26&to=2027-01-08`)).json();
  expect(games.map((g: {league: string}) => g.league)).toEqual(['nhl', 'nba', 'nfl', 'pwhl']);
  const g = games[0];
  const url = `${api}/games/${g.id}`;
  const detail = await (await request.get(url)).json();
  const key = detail.players[0].factId;
  expect((await request.get(`${url}/evidence/${key}?revision=${g.revision + 1}`)).status()).toBe(409);
  const evidence = `${url}/evidence/${key}?revision=${g.revision}`;
  const first = await (await request.get(evidence)).json();
  expect(first.rows.length).toBe(50);
  expect((await (await request.get(`${evidence}&cursor=${first.nextCursor}`)).json()).rows.length).toBe(15);
  expect((await request.get(`${api}/games?teamId=${g.away.id}`)).status()).toBe(404);
  expect((await request.get(`${api}/games?tz=bad`)).status()).toBe(400);
  expect((await request.get(`${api}/games?from=2026-12-01&to=2026-12-31`)).status()).toBe(400);
  expect((await request.get(`${api}/games/${detail.meetings[0].gameId}`)).status()).toBe(404);
});
