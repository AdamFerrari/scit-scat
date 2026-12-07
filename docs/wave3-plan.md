# Scit Scat — Wave 3 Plan: Single Player

The plan for [wave3-goals.md](wave3-goals.md): play on your own against 1–4 bots. You pick the number of opponents on the start screen and the game begins at once, with no table name and no lobby. From there it looks and plays like a multiplayer game.

| Step | What             | Size   | Why this order                                                                                     |
| ---- | ---------------- | ------ | -------------------------------------------------------------------------------------------------- |
| S1   | The bot's brain  | Medium | Pure game logic in the engine. Can be tuned over thousands of simulated games before anyone plays. |
| S2   | Bots at a table  | Medium | The server runs the bots' turns, saves the games and brings them back after a restart.             |
| S3   | Start and play   | Small  | The start screen option, and the few places where a single-player game looks different.            |
| S4   | Docs and release | Small  | Instructions page, decisions, and one release with everything in it.                               |

The game rules don't change, and neither does decision 24 (one server). Bots run inside the server and make ordinary moves through the same rules engine as people. There's no AI service involved, so no extra running cost.

## S1: The bot's brain

**Goal:** a bot that plays a sensible, varied game using only what a person in its seat could know.

### No cheating, by construction

The bot's function is never given the full game. It gets exactly two things:

1. **Its own view of the table,** built by `viewFor`, the same function that decides what your browser is sent: its own hand, the top discard, chips, and whose turn it is.
2. **This round's public events,** the ones in everyone's activity box: who took which discard, what was thrown away, who knocked.

From those it works out which cards are still unseen. Like an attentive person, it remembers every discard in the round. When the discards are reshuffled into a new pile, it treats them as unseen again.

The simple bots already in the engine (`greedyBot`, `randomBot`) take the full game state, so they stay for testing only.

### Taking a card

- **The discard:** the bot knows the card, so it works out the best three cards it could keep.
- **The unplayed pile:** it works out the same thing for every unseen card and takes the average.
- It takes whichever is worth more. "Worth" is mostly the score, plus a little for promise: an Ace with a ten of its suit is worth more than its 21 points if the other tens are still unseen.

### Throwing one away

It keeps the three cards worth the most. If it's a tie, it avoids throwing a suit that the next player has been collecting.

### Knocking

The bot has a score it wants before knocking, its **target**. Well above the target it almost always knocks, well below it almost never does, and near it there's some chance either way, so it isn't predictable. Each goal moves the target:

| From the goals                                     | Effect on the target                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Higher score, earlier in the round: more likely    | Starts low and rises with each turn the bot has had this round                                    |
| Others are taking high cards                       | Up, for each ten-point card an opponent has taken from the discards and not thrown back           |
| Someone took an Ace, and its tens haven't gone by  | Slightly down: they're probably chasing 31. The effect shrinks as tens of that suit are discarded |
| The bot has an Ace, more so with a ten of its suit | Up: it's hoping for 31. The effect shrinks as tens of that suit are discarded                     |
| Personality                                        | Up or down by a fixed amount for the whole game (see below)                                       |

Two of these can clash, since an Ace is also a high card. An opponent's Ace counts as "chasing 31" while most of its tens are unseen, and otherwise as a high card. Someone who has taken an Ace **and** a ten of its suit already has 21, so that counts as a strong hand.

I'd add one thing that isn't in the goals: **the number of opponents**. Only the lowest hand loses, so a middling score is safer against four players than against one, and the target comes down a little as the table grows.

### Personality

Each bot gets a random **boldness** when the game starts, and keeps it all game. Bold bots knock early; patient ones build. With several bots, the values are spread out so that a table doesn't end up with four of a kind.

### Tuning and tests

The sizes of these effects are guesses until they've been tried, so the simulator gains the new bot and reports win rates, round lengths and scores when knocking. What I'll check:

- **No cheating:** shuffle the cards the bot can't see, and its decision must stay the same. Run over many random positions.
- **Each row of the knocking table,** tested on its own: change only that one thing, and the target moves the right way.
- **Strength:** clearly beats `randomBot`, and holds its own against `greedyBot`.
- **Personality:** bold bots knock earlier than patient ones, and neither extreme is hopeless.
- **Rounds end:** no endless rounds at a table of patient bots.

## S2: Bots at a table

**Starting:** a new request, `solo:start { opponents: 1–4 }`. It creates the table, seats you and the bots, and starts the game in one step. One game at a time still applies (decision 9).

**The table name** is "Ann // single player". Two things follow from that:

- Nobody can join it by name: joining needs a table in the lobby, and table names can't contain "/".
- Two people called Ann can both play at once. Today active table names must be unique, so single-player tables are left out of that rule, in memory and in the database.

**The bots' turns:**

- After each change, if it's a bot's turn (or its deal), the server sets a short timer, then makes the bot's move the normal way: rules engine, save, broadcast.
- Taking a card and throwing one away are separate moves with a pause between them, so you can follow what happened (Q3).
- **The game pauses while you're disconnected** and carries on when you're back. A locked phone or lost signal never costs you anything, and bots don't play to an empty room.

**Saving and restarts:**

- A new `bots` column on `tables` holds each bot's id and boldness. It's empty for multiplayer tables, so it also marks which tables are single player. Boldness is never sent to the browser.
- Bots aren't users: they get no account and no `table_players` row. `games.winner_user_id` must be a real user, so it stays empty when a bot wins. The saved game still records the winner.
- After a restart or a deploy, the game comes back where it was. This round's events are reloaded from `game_events`, so the bots remember the discards.

**Getting knocked out** (Q2): the game ends there and then, even with several bots left. It's saved as finished, with no winner, and the activity box doesn't call it "cancelled". If only one bot is left, that bot has won, as in any game.

**Leaving:** the host of a multiplayer game can't walk out (decision 23), because the others would be stuck. Here there are no others, so leaving ends the game and takes you back to the start screen.

**Forgotten games:** a single-player game not touched for 7 days is cancelled by the hourly cleanup, so they don't pile up in memory.

**Tests:**

- a full game against 1 and against 4 bots, to a winner, including one a bot wins;
- being knocked out with several bots left ends the game at once, and no bot moves after that;
- bad numbers of opponents are refused, and so is starting while you're at another table;
- two people with the same name can both play;
- bots stop while you're away and carry on when you return;
- a restart in the middle of a bot's turn;
- quitting while a bot is "thinking";
- bots' hands and boldness never reach the browser or the logs;
- multiplayer is unchanged.

## S3: Start and play

- **Start screen:** for everyone who's signed in (Q1), a new "Play on your own" panel with an "Opponents" dropdown (1–4) and a Start button, below "Join a table".
- **In the game,** everything is the same except:
  - bots have a small 🤖 by their names, and never show as "disconnected";
  - the Menu has a single **Quit game**, in place of Resign, Leave, Cancel and Remove;
  - the chat box is hidden (Q5);
  - if you lose, the game-over screen says "You were knocked out", above the last round's results (and the winner, if one bot was left);
  - the game-over screen has **Play again** (Q6) beside "Back to start".

**Tests:** component tests for the new panel, the Menu and the game-over screen. A browser test that starts a game, plays a round against bots, refreshes part-way through and quits. Screenshots reviewed at 412px and 360px, with 4 bots.

## S4: Docs and release

- Instructions page: a short "Playing on your own" section, and a FAQ entry: "Do the bots cheat?" (No.)
- [plan.md](plan.md): new decisions, and "Bot players" comes off the later list, there and in [tasks.md](tasks.md).
- [security.md](security.md): the new request, and bots' hidden information.
- Released as v1.5.1 (v1.5.0 failed its checks and was never deployed). It includes a database migration, which runs automatically as part of the deploy.

## Decisions

| #   | Question                                                                    | Answer                                                                                                                                               |
| --- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Who can play single player?                                                 | **Everyone who's signed in**, not just admins.                                                                                                       |
| Q2  | When you're knocked out but two or more bots remain, what happens?          | **The game ends immediately**, saying "You were knocked out". The bots don't play on.                                                                |
| Q3  | How fast should bots play?                                                  | **About 2 seconds a turn on average**, slightly varied. A starting point: see how it feels.                                                          |
| Q4  | When a bot is the dealer, how long do you get to look at the round results? | **10 seconds, with the usual countdown.** When you're the dealer, it's as now: tap Deal, or it deals after 30 seconds.                               |
| Q5  | Hide the chat box?                                                          | **Yes.** The activity box stays.                                                                                                                     |
| Q6  | Add a Play again button, for single player only?                            | **Yes**, with the same number of opponents and new personalities. Multiplayer stays without one (decision 17).                                       |
| Q7  | What are the bots called, and can you see their personality?                | **Short Italian-American names picked at random** (such as Paulie, Carmela, Vinnie and Stella), with a 🤖 beside them. **Personality stays hidden.** |

## Checklist

### S1: The bot's brain

- [x] Bot function that takes only its own view and the round's public events
- [x] Taking, throwing away and knocking, as described above
- [x] Boldness, spread out across a table's bots
- [x] Simulator: new bot, win rates, round lengths and scores when knocking; effects tuned
- [x] Tests: no cheating, each knocking effect, strength, personality, rounds end

### S2: Bots at a table

- [x] Protocol: `solo:start`, and marking single-player tables and bots
- [x] Database: `bots` column, and single-player tables left out of the unique-name rule (migration)
- [x] Server: bots' turns and deals on timers, paused while you're disconnected
- [x] Restart: games, personalities and the round's events come back
- [x] Being knocked out or leaving ends the game; forgotten games cancelled after 7 days
- [x] Server tests

### S3: Start and play

- [x] "Play on your own" panel on the start screen
- [x] Bot names and marker, Quit game, no chat box, "You were knocked out", Play again
- [x] Component and browser tests; screenshots reviewed at 412px and 360px

### S4: Docs and release

- [x] Instructions page, plan.md decisions, tasks.md, security.md
- [x] You've tried it on localhost
- [x] Released and deployed (v1.5.1)
