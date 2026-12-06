import { expect, type Page, test } from '@playwright/test';
import {
  CARD_NAME,
  expectNoPageErrors,
  findPage,
  fromMenu,
  hand,
  isYourTurn,
  newPlayer,
  setUpTable,
  snap,
  startGame,
  unique,
} from './helpers.ts';

test.afterEach(expectNoPageErrors);

// Each test uses its own player names: a user can only be at one active table at a time.

const cardsIn = (page: Page) =>
  hand(page)
    .getByRole('img', { name: CARD_NAME })
    .evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label')));

test('in the lobby, a player leaves and the host closes the table', async ({ browser }) => {
  const { pages } = await setUpTable(browser, ['Pia', 'Quin', 'Ray']);
  const [host, quin, ray] = pages;

  // Leaving asks first.
  await ray!.getByRole('button', { name: 'Leave table' }).click();
  await ray!.getByRole('dialog').getByRole('button', { name: 'Never mind' }).click();
  await expect(ray!.getByRole('region', { name: 'Players' })).toBeVisible();
  await ray!.getByRole('button', { name: 'Leave table' }).click();
  await ray!.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await expect(ray!.getByRole('heading', { name: 'Join a table' })).toBeVisible();
  await expect(host!.locator('.members__item')).toHaveCount(2);

  await host!.getByRole('button', { name: 'Close table' }).click();
  await host!.getByRole('dialog').getByRole('button', { name: 'Close table' }).click();
  await expect(quin!.getByRole('heading', { name: 'The host closed this table' })).toBeVisible();
});

test('the host removes one player, another resigns, and the host wins', async ({ browser }) => {
  const { pages, tableName } = await setUpTable(browser, ['Hana', 'Kit', 'Rex']);
  const [host, kit, rex] = pages;
  await startGame(pages);

  // Nobody else can join once the game has started.
  const late = await newPlayer(browser, unique('Late'));
  await late.getByLabel('Table name', { exact: true }).fill(tableName);
  await late.getByRole('button', { name: 'Join' }).click();
  await expect(late.getByRole('alert').first()).toContainText('already started');

  // Kick.
  await fromMenu(host!, `Remove ${unique('Kit')}`, 'Remove');
  await expect(kit!.getByText('You were removed from the table.')).toBeVisible();
  const seats = host!.getByRole('list', { name: 'Players' });
  await expect(seats.getByText('Removed')).toBeVisible();

  // Resign: Rex stays on to watch, and Hana is the last player left.
  await fromMenu(rex!, 'Resign', 'Resign');
  await expect(host!.getByRole('heading', { name: 'You win! 🏆' })).toBeVisible();
  await expect(rex!.getByRole('heading', { name: `${unique('Hana')} wins! 🏆` })).toBeVisible();
  await snap(host!, '7-win');

  // Afterwards the host can go back and host again under the same name.
  await host!.getByRole('button', { name: 'Back to start' }).click();
  await host!.getByLabel('New table name').fill(tableName);
  await host!.getByRole('button', { name: 'Create table' }).click();
  await expect(host!.getByRole('heading', { name: tableName })).toBeVisible();
});

test('a player who drops out gets their seat back; meanwhile others see who play waits for', async ({
  browser,
}) => {
  const names = ['Lou', 'Max'];
  const { pages } = await setUpTable(browser, names);
  const dealer = await startGame(pages);
  await dealer.getByRole('button', { name: 'Deal' }).click();

  const current = await findPage(pages, isYourTurn);
  const other = pages.find((p) => p !== current)!;
  const name = unique(names[pages.indexOf(current)]!);
  const before = await cardsIn(current);
  expect(before).toHaveLength(3);

  // Their phone loses the page (tab closed, browser killed…).
  const context = current.context();
  await current.close();
  await expect(other.getByText(`Waiting for ${name} (disconnected)`)).toBeVisible();
  await expect(
    other.getByRole('list', { name: 'Players' }).getByLabel('disconnected'),
  ).toBeVisible();
  await snap(other, '8-waiting');

  // They come back: same seat, same cards, still their turn.
  const again = await context.newPage();
  await again.goto('/');
  await expect.poll(() => cardsIn(again)).toEqual(before);
  await expect(other.getByText(`Waiting for ${name} (disconnected)`)).toHaveCount(0);
  await expect.poll(() => isYourTurn(again)).toBe(true);

  // A refresh works the same way.
  await again.reload();
  await expect.poll(() => cardsIn(again)).toEqual(before);
});

test('the host can cancel the game for everyone', async ({ browser }) => {
  const { pages } = await setUpTable(browser, ['Nia', 'Oz']);
  const [host, guest] = pages;
  const dealer = await startGame(pages);
  await dealer.getByRole('button', { name: 'Deal' }).click();

  // The host can't just leave mid-game; the menu offers resign and cancel instead.
  await host!.getByText('Menu', { exact: true }).click();
  await expect(host!.getByRole('button', { name: 'Leave table' })).toHaveCount(0);
  await host!.getByText('Menu', { exact: true }).click();

  await fromMenu(host!, 'Cancel game', 'Cancel game');
  for (const page of pages) {
    await expect(page.getByRole('heading', { name: 'The game was cancelled' })).toBeVisible();
  }
  await guest!.getByRole('button', { name: 'Back to start' }).click();
  await expect(guest!.getByRole('heading', { name: 'Join a table' })).toBeVisible();
});

test('signing out in one tab signs that browser out everywhere', async ({ browser }) => {
  const first = await newPlayer(browser, unique('Sam'));
  const second = await first.context().newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Join a table' })).toBeVisible();

  await first.getByRole('button', { name: 'Sign out' }).click();
  await expect(first.getByLabel('Your name')).toBeVisible();
  await expect(second.getByLabel('Your name')).toBeVisible();
});

test('every screen links to the instructions, in a new tab', async ({ browser }) => {
  const help = (page: Page) => page.getByRole('link', { name: 'How to play' });
  const expectHelp = async (page: Page) => {
    await expect(help(page)).toBeVisible();
    await expect(help(page)).toHaveAttribute('target', '_blank');
  };

  // Signed out, and the plain pages.
  const visitor = await (await browser.newContext(test.info().project.use)).newPage();
  for (const path of ['/', '/privacy.html', '/terms.html']) {
    await visitor.goto(path);
    await expectHelp(visitor);
  }

  // Start page, lobby, game and game over.
  const home = await newPlayer(browser, unique('Hal'));
  await expectHelp(home);
  const { pages } = await setUpTable(browser, ['Ida', 'Jo']);
  const host = pages[0]!;
  await expectHelp(host);
  await snap(host, '9-lobby');
  await startGame(pages);
  await expectHelp(host);
  await snap(host, '9-game');

  // It opens beside the game, which stays where it was.
  const opened = host.context().waitForEvent('page');
  await help(host).click();
  const instructions = await opened;
  await expect(instructions.getByRole('heading', { name: 'How to play Scit Scat' })).toBeVisible();
  await instructions.getByText('What if the unplayed pile runs out?').click();
  await expect(instructions.getByText('The discards are shuffled')).toBeVisible();
  await snap(instructions, '9-instructions');
  await expect(host.getByRole('region', { name: 'Table' })).toBeVisible();

  await fromMenu(host, 'Cancel game', 'Cancel game');
  await expect(host.getByRole('heading', { name: 'The game was cancelled' })).toBeVisible();
  await expectHelp(host);
});

test('players chat in the lobby and the game, and a refresh keeps the conversation', async ({
  browser,
}) => {
  const { pages } = await setUpTable(browser, ['Uma', 'Vic']);
  const [uma, vic] = pages as [Page, Page];
  const log = (page: Page) => page.getByRole('log').getByRole('listitem');
  const say = async (page: Page, text: string) => {
    await page.getByLabel('Chat message').fill(text);
    await page.getByLabel('Chat message').press('Enter');
    await expect(log(page).first()).toHaveText(`You: ${text}`);
    await expect(page.getByLabel('Chat message')).toHaveValue('');
  };

  await say(uma, 'ready?');
  await expect(log(vic).first()).toHaveText(`${unique('Uma')}: ready?`);
  await snap(vic, '10-chat-lobby');

  const dealer = await startGame(pages);
  // A half-typed message survives the game moving on around it.
  await vic.getByLabel('Chat message').fill('good l');
  await dealer.getByRole('button', { name: 'Deal' }).click();
  await findPage(pages, isYourTurn);
  await expect(vic.getByLabel('Chat message')).toHaveValue('good l');
  await say(vic, 'good luck 🍀');
  await expect(log(uma).first()).toHaveText(`${unique('Vic')}: good luck 🍀`);
  await snap(uma, '10-chat-game');

  await uma.reload();
  await expect(log(uma)).toHaveText([`${unique('Vic')}: good luck 🍀`, 'You: ready?']);
  await say(uma, 'still here');
  await expect(log(vic).first()).toHaveText(`${unique('Uma')}: still here`);
});
