import { type Browser, expect, type Page, test } from '@playwright/test';

/** Set SCREENSHOT_DIR to save screenshots of each stage (handy for reviewing the UI). */
async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function newPlayer(browser: Browser, name: string, admin = false): Promise<Page> {
  const context = await browser.newContext(test.info().project.use);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByLabel('Your name')).toBeVisible();
  if (name.startsWith('Pat')) await snap(page, '0-login');
  await page.getByLabel('Your name').fill(name);
  if (admin) await page.getByLabel('Admin (can host tables)').check();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('heading', { name: 'Join a table' })).toBeVisible();
  return page;
}

const results = (page: Page) => page.getByRole('region', { name: 'Round results' });
const takeUnplayed = (page: Page) => page.getByRole('button', { name: 'Take unplayed' });
const CARD_NAME = / of (spades|hearts|diamonds|clubs)$/;
const hand = (page: Page) => page.getByRole('region', { name: 'Your hand' });

/** Wait until it's somebody's turn (or the round is over) and return whose. */
async function nextTurn(pages: Page[]): Promise<Page | 'roundOver'> {
  let found: Page | 'roundOver' | null = null;
  await expect
    .poll(async () => {
      for (const page of pages) {
        if (await results(page).isVisible()) found = 'roundOver';
        else if ((await takeUnplayed(page).isVisible()) && (await takeUnplayed(page).isEnabled())) {
          found = page;
        }
        if (found) return true;
      }
      return false;
    })
    .toBe(true);
  return found as unknown as Page | 'roundOver';
}

test('three players on phones create a table, deal, and play a round', async ({ browser }) => {
  // Unique names per run, since each phone size runs this test against the same database.
  const suffix = test.info().project.name === 'phone' ? '' : ' S';
  const names = ['Ann', 'Bob', 'Cy'].map((n) => n + suffix);
  const [host, ...guests] = await Promise.all(names.map((n, i) => newPlayer(browser, n, i === 0)));
  const pages = [host!, ...guests];
  const tableName = `Game ${Date.now()}`;

  // The host creates a table and is seated automatically.
  await host!.getByLabel('New table name').fill(tableName);
  await host!.getByRole('button', { name: 'Create table' }).click();
  await expect(host!.getByRole('heading', { name: tableName })).toBeVisible();

  // The others join by typing the name.
  for (const guest of guests) {
    await guest.getByLabel('Table name', { exact: true }).fill(tableName.toUpperCase());
    await guest.getByRole('button', { name: 'Join' }).click();
    await expect(guest.getByRole('heading', { name: tableName })).toBeVisible();
  }
  const players = host!.getByRole('region', { name: 'Players' });
  for (const name of names) {
    await expect(players.locator('.members__name', { hasText: name })).toBeVisible();
  }
  await snap(host!, '1-lobby');

  // Start: everyone sees the table and who deals.
  await host!.getByRole('button', { name: 'Start game' }).click();
  for (const page of pages) await expect(page.getByRole('region', { name: 'Table' })).toBeVisible();
  let dealer: Page | undefined;
  await expect
    .poll(async () => {
      for (const page of pages) {
        if (await page.getByRole('button', { name: 'Deal' }).isVisible()) dealer = page;
      }
      return dealer !== undefined;
    })
    .toBe(true);
  for (const page of pages.filter((p) => p !== dealer)) {
    await expect(page.getByText(/Waiting for .+ to deal/)).toBeVisible();
    await expect(page.getByText(/auto-deal in \d+s/)).toBeVisible();
  }
  await snap(dealer!, '2-deal');
  await dealer!.getByRole('button', { name: 'Deal' }).click();

  // Play a round: the first player knocks, everyone else takes an unplayed card and discards.
  let knocked = false;
  for (let turn = 0; turn < 10; turn++) {
    const page = await nextTurn(pages);
    if (page === 'roundOver') break;
    await expect(hand(page).getByRole('img', { name: CARD_NAME })).toHaveCount(3);
    if (!knocked) {
      await snap(page, '3-your-turn');
      await page.getByRole('button', { name: 'Knock' }).click();
      knocked = true;
      const other = pages.find((p) => p !== page)!;
      await expect(other.getByText(/knocked — last turn for everyone else/)).toBeVisible();
      await snap(other, '4-knocked');
      continue;
    }
    await takeUnplayed(page).click();
    const cards = hand(page).getByRole('button', { name: CARD_NAME });
    await expect(cards).toHaveCount(4);
    await cards.first().click();
    await expect(cards.first()).toHaveAttribute('aria-pressed', 'true');
    await snap(page, '5-discard');
    await page.getByRole('button', { name: /^Throw away/ }).click();
  }

  // Everyone sees every hand and score, and the next dealer gets the Deal button.
  for (const page of pages) {
    await expect(results(page)).toBeVisible();
    await expect(results(page).getByRole('listitem')).toHaveCount(3);
  }
  await snap(host!, '6-results');
  let nextDealers = 0;
  for (const page of pages) {
    if (await page.getByRole('button', { name: 'Deal' }).isVisible()) nextDealers += 1;
  }
  expect(nextDealers).toBe(1);
});

test('players without admin rights can only join tables', async ({ browser }) => {
  const page = await newPlayer(browser, `Pat ${test.info().project.name}`);
  await expect(page.getByRole('heading', { name: 'Host a new table' })).toHaveCount(0);
  await expect(page.getByText('Ask an admin for the name of a table to join.')).toBeVisible();
  await snap(page, '0-player-home');
});

test('joining a table that does not exist shows a clear error', async ({ browser }) => {
  const page = await newPlayer(browser, `Dee ${test.info().project.name}`);
  await page.getByLabel('Table name', { exact: true }).fill('No Such Table');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('alert').first()).toContainText('No table called "No Such Table"');
});
