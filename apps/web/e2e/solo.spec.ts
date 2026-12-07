import { expect, type Page, test } from '@playwright/test';
import {
  finish,
  fromMenu,
  hand,
  isYourTurn,
  newPlayer,
  snap,
  takeUnplayed,
  unique,
} from './helpers.ts';

test.afterEach(finish);

const results = (page: Page) => page.getByRole('region', { name: 'Round results' });
const seats = (page: Page) => page.getByRole('list', { name: 'Players' }).getByRole('listitem');
const dealButton = (page: Page) => page.getByRole('button', { name: 'Deal', exact: true });
const playAgain = (page: Page) => page.getByRole('button', { name: 'Play again' });

async function startSolo(page: Page, opponents: number): Promise<void> {
  await page.getByLabel('Opponents (bots)').selectOption(String(opponents));
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(seats(page)).toHaveCount(opponents + 1);
}

/** Wait for your turn, dealing if it's your deal. False if the game ended first. */
async function yourTurn(page: Page): Promise<boolean> {
  let ended = false;
  await expect
    .poll(
      async () => {
        ended = await playAgain(page).isVisible();
        if (ended || (await isYourTurn(page))) return true;
        // A Scit Scat announcement covers the screen until it's dismissed.
        const overlay = page.getByRole('alertdialog').getByRole('button', { name: 'OK' });
        if (await overlay.isVisible()) await overlay.click({ timeout: 500 }).catch(() => {});
        else if (await dealButton(page).isVisible()) {
          await dealButton(page)
            .click({ timeout: 500 })
            .catch(() => {});
        }
        return false;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return !ended;
}

test('someone who is not an admin plays four bots, refreshes part-way, and quits', async ({
  browser,
}) => {
  const page = await newPlayer(browser, unique('Solo'));
  await snap(page, '11-solo-start');
  await startSolo(page, 4);
  await expect(page.getByText(`${unique('Solo')} // single player`)).toBeVisible();
  await expect(page.getByRole('img', { name: 'bot' })).toHaveCount(4);
  await expect(page.getByLabel('Chat message')).toHaveCount(0);

  expect(await yourTurn(page)).toBe(true);
  await snap(page, '11-solo-turn');
  await takeUnplayed(page).click();
  const cards = hand(page).getByRole('button', { name: / of (spades|hearts|diamonds|clubs)/ });
  await expect(cards).toHaveCount(4);

  // The game waits for us through a refresh, then carries on.
  await page.reload();
  await expect(cards).toHaveCount(4);
  await cards.first().click();
  await page.getByRole('button', { name: /^Throw away/ }).click();
  await yourTurn(page);

  await fromMenu(page, 'Quit game', 'Quit');
  await expect(page.getByRole('heading', { name: 'Play on your own' })).toBeVisible();
});

test('a game against one bot plays to the end, and then another', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await newPlayer(browser, unique('Duo'));
  await startSolo(page, 1);
  let sawResults = false;
  // Knock every time we can: it's quick, and mostly loses.
  while (await yourTurn(page)) {
    const knock = page.getByRole('button', { name: 'Knock', exact: true });
    if (await knock.isVisible()) {
      await knock.click();
    } else {
      await takeUnplayed(page).click();
      const throwable = hand(page).getByRole('button', { name: / of / });
      const ended = results(page).or(playAgain(page));
      await expect(throwable.first().or(ended).first()).toBeVisible();
      if (await throwable.first().isVisible()) {
        await throwable.first().click();
        await page.getByRole('button', { name: /^Throw away/ }).click();
      }
    }
    if (!sawResults) {
      await expect(results(page)).toBeVisible();
      await snap(page, '12-solo-results');
      sawResults = true;
    }
  }
  await expect(
    page.getByRole('heading', { name: /^(You were knocked out|You win! 🏆)$/ }),
  ).toBeVisible();
  await snap(page, '12-solo-over');

  await playAgain(page).click();
  await expect(seats(page)).toHaveCount(2);
  await expect(page.getByText(/Starting|Round 1/)).toBeVisible();
  await fromMenu(page, 'Quit game', 'Quit');
  await expect(page.getByRole('heading', { name: 'Play on your own' })).toBeVisible();
});
