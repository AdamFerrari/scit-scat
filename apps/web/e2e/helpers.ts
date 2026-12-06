import { type Browser, expect, type Page, test } from '@playwright/test';

/** Set SCREENSHOT_DIR to save screenshots of each stage (handy for reviewing the UI). */
export async function snap(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** Names must be unique per project, since every project runs against the same database. */
export const unique = (name: string) => (test.info().project.name === 'phone' ? name : `${name} S`);

/** Open a fresh browser (its own cookies) and sign in with the dev login. */
export async function newPlayer(browser: Browser, name: string, admin = false): Promise<Page> {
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

/**
 * Sign everyone in, have the first (an admin) create a table and the rest join it. Returns the
 * pages (host first) and the table's name.
 */
export async function setUpTable(
  browser: Browser,
  names: string[],
): Promise<{ pages: Page[]; tableName: string }> {
  const pages = await Promise.all(names.map((n, i) => newPlayer(browser, unique(n), i === 0)));
  const [host, ...guests] = pages;
  const tableName = `Game ${Date.now()}`;
  await host!.getByLabel('New table name').fill(tableName);
  await host!.getByRole('button', { name: 'Create table' }).click();
  await expect(host!.getByRole('heading', { name: tableName })).toBeVisible();
  for (const guest of guests) {
    await guest.getByLabel('Table name', { exact: true }).fill(tableName.toUpperCase());
    await guest.getByRole('button', { name: 'Join' }).click();
    await expect(guest.getByRole('heading', { name: tableName })).toBeVisible();
  }
  await expect(host!.locator('.members__item')).toHaveCount(names.length);
  return { pages, tableName };
}

/** The host starts the game; resolves with the page of whoever deals first. */
export async function startGame(pages: Page[]): Promise<Page> {
  await pages[0]!.getByRole('button', { name: 'Start game' }).click();
  for (const page of pages) await expect(page.getByRole('region', { name: 'Table' })).toBeVisible();
  return findPage(pages, (page) => page.getByRole('button', { name: 'Deal' }).isVisible());
}

/** Wait until one of the pages satisfies `check`, and return it. */
export async function findPage(
  pages: Page[],
  check: (page: Page) => Promise<boolean>,
): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(async () => {
      for (const page of pages) {
        if (await check(page)) {
          found = page;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  return found!;
}

export const takeUnplayed = (page: Page) => page.getByRole('button', { name: 'Take unplayed' });
export const hand = (page: Page) => page.getByRole('region', { name: 'Your hand' });
export const CARD_NAME = / of (spades|hearts|diamonds|clubs)$/;

/** Whoever's turn it is: the page whose Take unplayed button is enabled. */
export const isYourTurn = async (page: Page) =>
  (await takeUnplayed(page).isVisible()) && (await takeUnplayed(page).isEnabled());

/** Open the table menu and confirm one of its actions (Resign, Cancel game, Remove X…). */
export async function fromMenu(page: Page, item: string, confirm: string): Promise<void> {
  const menu = page.locator('details.menu');
  if ((await menu.getAttribute('open')) === null) await menu.locator('summary').click();
  await page.getByRole('button', { name: item, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: confirm }).click();
}
