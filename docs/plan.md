# Scit Scat — Implementation Plan

This plan turns `docs/rules.md` and `docs/initial-goals.md` into a phased build. Each phase ends with something runnable and testable, and later phases build on earlier ones without rework.

---

## 1. Guiding principles

1. **Rules engine first, as pure code.** All game logic lives in one shared TypeScript package with no I/O. It is deterministic (the shuffle takes a seeded RNG) and heavily unit-tested. The server and UI never re-implement rules.
2. **The server is authoritative.** Clients send _intents_ ("draw from discard", "discard card X", "knock"). The server validates them against the engine and broadcasts the result. Clients never see another player's cards or the order of the deck.
3. **Each player gets a redacted view.** The server sends each player only what they are allowed to see: their own hand, the top discard, counts of opponents' cards, chips, pot, whose turn it is, knock status, and the public action log.
4. **Playable early, hardened later.** A rough multiplayer game works on a dev machine by Phase 3. Real auth, persistence, and production security come in later phases.
5. **Secure by default anyway.** Inputs are validated at every boundary, secrets never go in the repo, and cookies are httpOnly from day one, even before production.

---

## 2. Tech stack

| Concern     | Choice                                                                                                                                         | Notes                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Language    | TypeScript everywhere                                                                                                                          | `strict` mode                                                                                                                           |
| Repo layout | pnpm workspaces monorepo                                                                                                                       | `packages/engine`, `packages/protocol`, `apps/server`, `apps/web`                                                                       |
| Backend     | Node.js (LTS) + **Fastify**                                                                                                                    | Fast, good TypeScript support, first-class plugins for cookies, rate limits, and helmet                                                 |
| Realtime    | **Socket.IO** (on the Fastify server)                                                                                                          | Rooms map naturally to tables; built-in reconnection; auth via the session cookie on handshake                                          |
| Database    | **Postgres**                                                                                                                                   |                                                                                                                                         |
| DB access   | **Drizzle ORM** + drizzle-kit migrations                                                                                                       | Typed SQL, lightweight, explicit migrations                                                                                             |
| Validation  | **Zod**                                                                                                                                        | Shared schemas for every socket message and HTTP body                                                                                   |
| Auth        | Google OpenID Connect (server-side auth-code flow with PKCE) via `openid-client` or `arctic`                                                   | Server-managed sessions in Postgres, httpOnly + Secure + SameSite=Lax cookie                                                            |
| Frontend    | **React** + **Vite**                                                                                                                           | Mobile-first responsive CSS; screens follow the server's table state (no router); a small socket store read with `useSyncExternalStore` |
| Testing     | Vitest (unit), fast-check (property tests for engine), Testcontainers or docker-compose Postgres (integration), Playwright (multi-browser e2e) |                                                                                                                                         |
| Local dev   | docker-compose for Postgres                                                                                                                    |                                                                                                                                         |
| CI          | GitHub Actions: lint, typecheck, test, build                                                                                                   |                                                                                                                                         |
| Deploy      | Single container (server also serves the built React app) + managed Postgres. Candidates: Fly.io, Render, or Railway. Decided in Phase 7.      | One origin means simpler CORS and cookies                                                                                               |

### Proposed repository layout

```
scit-scat/
  apps/
    server/        Fastify + Socket.IO, auth, DB, table/game services
    web/           React + Vite client
  packages/
    engine/        Pure rules engine (cards, scoring, state machine, redaction)
    protocol/      Zod schemas + TS types for client<->server messages
  docs/
  docker-compose.yml
  .github/workflows/ci.yml
```

---

## 3. Core design

### 3.1 Game engine (`packages/engine`)

- **Types:** `Card { rank, suit }`, `PlayerState { id, name, chips, status: active|eliminated|resigned|kicked, hand }` (seat = index in `players`; on Grace = active with 0 chips), `RoundState`, `GameState`, `RoundResult`.
- **Scoring:** `scoreHand(cards)` returns the max over suits of the sum of card values in that suit (Ace = 11, J/Q/K = 10, others face value). 31 is Scit Scat.
- **State machine phases:**
  - `awaitingDeal`: the dealer must start the round. After a round, `lastRound` holds the revealed hands, losers, payments and eliminations until the next deal, so there is no separate "round over" phase.
  - `awaitingDraw`: the current player draws from discard or stock, or knocks
  - `awaitingDiscard`: the current player holds 4 cards and must discard 1
  - `gameOver`: one player remains, or the game was cancelled
- **API:** `apply(state, action, rng) → { state, events }`. Pure: the input state is never changed, and illegal actions return a typed error instead. Actions: `deal`, `drawDiscard`, `drawStock`, `discard(card)`, `knock`, `removePlayer(player, 'resigned' | 'kicked')`, `cancel`. Every event is public. Events form the public log ("Bob took the top discard", "Bob discarded 7♥", "Carol knocked", "Dave: SCIT SCAT!").
- **Redaction:** `viewFor(state, playerId)` returns only what that player may see. `publicView(state)` is used for spectators and eliminated players.
- **Rules to encode explicitly (each gets tests):**
  - When play starts, the seating order is shuffled. This randomizes both the play order and the first dealer.
  - Deal one card at a time, clockwise, starting left of the dealer, until each player has 3. Then flip 1 card to start the discard pile.
  - Play starts left of the dealer. The dealer rotates clockwise each round, skipping eliminated players.
  - Only one knock per round. After a knock, each other active player gets exactly one more turn, and the round ends when play returns to the knocker.
  - Scit Scat (31) is checked **immediately after the deal** and **as soon as a player takes a card, including during the final lap after a knock** (decision 26). The extra card is thrown away automatically. If it hits, the round ends immediately, every other player pays a chip, and other players on Grace are eliminated. If a Scit Scat player eliminates every other player this way, they win.
  - Multiple dealt Scit Scats: if more than one player is dealt 31, those players tie. None of them pays, and every other player pays.
  - Knocking is allowed on any turn, including a player's first.
  - The lowest score loses at round end, and all players tied for lowest lose. A player with chips pays 1 chip to the pot. A player at 0 chips goes on Grace. A Grace player who loses is eliminated.
  - All-eliminated case: if every remaining player would be eliminated, the round is a do-over and no one is eliminated. The deal still passes to the next player (decision 22).
  - Everyone dealt 31: if every remaining player is dealt Scit Scat, the round doesn't count, and the deal passes to the next player.
  - The game ends when one player remains. That player wins the pot.
  - Leave, resign, or kick: before play starts, the player is simply removed from the lobby (handled by the server, since the engine only exists once play starts). During play, their chips go to the pot and their cards go to the bottom of the discard pile; if they were mid-turn holding 4 cards, all 4 go. If it was their turn, the turn advances. If they were the knocker, the round ends when play would have reached their seat. If they were the dealer, the next round's dealer is the next active player. If only one player remains, that player wins.
  - Deck exhaustion: when the stock is empty, the discard pile except its top card is shuffled into a new face-down stock.
  - Cancel: the game ends immediately with no winner, and the pot is discarded.
  - Deal timeout: if the dealer hasn't pressed Deal within 30 seconds, the server deals automatically. The server owns this timer; the engine just receives a normal `deal` action.

### 3.2 Server (`apps/server`)

- **HTTP routes:** `/auth/google` and `/auth/google/callback` (Google sign-in), `/auth/logout`, `/api/me`, `/api/auth/options` (which sign-in methods are on), `/api/dev/login` (only with `DEV_LOGIN=true`), `/api/admin/users` and `/api/admin/users/:id/role` (owner only), `/healthz`. Table management happens over the socket rather than HTTP.
- **Sessions:** a random token in an httpOnly, SameSite=Lax cookie (Secure over https). Postgres stores only its SHA-256 hash.
- **Socket events** (types in `packages/protocol`): client-to-server requests are `table:create`, `table:join`, `table:leave`, `table:start`, `table:cancel`, `table:kick`, `game:resign` and `game:action` (deal, draw from discard or stock, discard, knock). Each is Zod-validated and answered through a Socket.IO acknowledgement, `{ ok: true }` or `{ ok: false, error: { code, message } }`. The server pushes `table:state` (that user's own view of their table, or `null` when they're not at one) and `game:events` (public events for the action feed). Every move carries the game version the client last saw, and the server rejects stale moves so double-taps don't cause problems.
- **Concurrency:** all table logic lives in `TableService` and is synchronous, so each request runs to completion before the next. Once persistence makes this async (Phase 4), a per-table queue goes in front of it. After each applied action the server persists the new state snapshot and events (Phase 4), then sends each member their own view.
- **Recovery:** on startup, active tables are reloaded from their latest snapshot.
- **Scale assumption:** a single server instance is plenty for this use case. Horizontal scaling (with a Redis adapter and table affinity) is explicitly out of scope unless needed.

### 3.3 Data model (initial)

```
users          id, google_sub (unique), email (unique), display_name, avatar_url,
               role ('player' | 'admin'), created_at, last_login_at
sessions       id (random 256-bit), user_id, created_at, expires_at, user_agent
tables         id, name (citext, unique among non-finished tables), created_by,
               status ('lobby' | 'in_progress' | 'finished' | 'cancelled'),
               created_at, started_at, ended_at
table_players  table_id, user_id, seat, joined_at, left_at, final_status
games          id, table_id, state_version, state (jsonb snapshot), winner_user_id,
               pot, created_at, updated_at
game_events    game_id, seq, type, payload (jsonb, public info only), created_at
```

- The **owner** (you) is not stored as a role or hardcoded. It comes from an `OWNER_EMAIL` env var set at deploy time and is checked against the verified Google email. The owner implicitly has admin rights too.
- Hidden information (hands, deck order) is stored only in the `games.state` snapshot, which is never sent to clients raw.

### 3.4 Roles and permissions

| Capability                                                                                              | Player | Admin | Owner |
| ------------------------------------------------------------------------------------------------------- | ------ | ----- | ----- |
| Log in, join a table by name, play, leave or resign at any time                                         | ✓      | ✓     | ✓     |
| Create a table (one active table at a time; the creator is seated automatically) and see who has joined |        | ✓     | ✓     |
| Start, cancel, or kick on tables they created                                                           |        | ✓     | ✓     |
| View the user list and promote/demote admins                                                            |        |       | ✓     |

---

## 4. Phased plan

Each phase lists its **goal**, **scope**, and **exit criteria**. Don't start the next phase until the exit criteria are met.

### Phase 0: Project foundation

**Goal:** an empty but well-wired repo.

- Run `git init` and set up the pnpm workspace with `engine`, `protocol`, `server`, and `web` packages.
- Add shared tsconfig, ESLint and Prettier, Vitest, and the root scripts `dev`, `build`, `test`, `lint`, and `typecheck`.
- Add docker-compose with Postgres, plus `.env.example`. Add `.env` to `.gitignore`.
- Add a Fastify "hello" server with `/healthz` and a Vite React app that calls it through the dev proxy.
- Add a GitHub Actions CI workflow running lint, typecheck, test, and build.

**Exit criteria:** `pnpm dev` runs both apps locally, `pnpm test` passes, and CI is green.

### Phase 1: Rules engine

**Goal:** a complete, heavily tested implementation of `docs/rules.md` with no networking.

- Cards, deck, and a seeded shuffle; `scoreHand`.
- The full state machine (§3.1), including knock, Scit Scat, Grace, elimination, the do-over, resign and kick, and dealer rotation.
- `viewFor` redaction.
- Tests:
  - Scenario tests for every rule bullet and edge case.
  - Property tests: a 52-card deck is always conserved across hand, stock, and discard. Hand size is 3 between turns. Chips plus pot stay constant. A game always terminates under random legal play.
- A tiny CLI simulator (`pnpm --filter engine sim`) that plays random bots to completion, useful for fuzzing and for eyeballing logs.

**Exit criteria:** 100% of rule bullets are covered by named tests, 10k simulated games finish without invariant violations, and every decision in §6 is encoded and tested.

### Phase 2: Realtime server with in-memory tables (dev identity)

**Goal:** multiple clients can play a full game against the server.

- `packages/protocol`: Zod schemas and types for all socket messages.
- Socket.IO server with a `TableActor` per table. The actions are create table, join by name, start, deal, draw, discard, knock, resign, kick, and cancel.
- **Temporary dev login:** a "pick a display name" cookie, enabled only when `NODE_ENV=development`. There is no DB yet; everything is in memory.
- Per-player view broadcasting, public event log, and stale-version rejection.
- Integration tests that drive 2–8 socket clients through full games.

**Exit criteria:** an automated test plays 8 clients through a full game to a winner over real sockets, and no client ever receives another player's hand (asserted in the tests).

### Phase 3: Playable game UI (mobile-first)

**Goal:** humans can play end-to-end in browsers on a phone and on a desktop.

- **Screens:** Login (dev), Join Table (type a name), Create Table (no role gating yet), Lobby (players joined, Start button for the creator, Leave button for everyone), Game, Round Results, Game Over.
- **Game screen:**
  - Your hand, the discard top, and the stock.
  - When it's your turn, three big buttons: **Take discard / Take unplayed / Knock**. After drawing, tap one of your 4 cards to discard it.
  - Seats show each player's name, chips or a Grace badge, the dealer marker, and the current-turn highlight.
  - A clear "**X knocked**" banner, a pot display, and an action feed ("Bob took top unplayed, discarded 9♣").
- **Round results:** every hand and score in seat order, the losers highlighted, and chip changes. The next dealer (the next active player clockwise from the previous dealer) gets a **Deal** button; everyone else sees "Waiting for X to deal". A visible 30-second countdown runs, and the server deals automatically when it reaches zero.
- **Scit Scat:** a full-screen announcement to everyone, showing the winning hand.
- Accessibility basics: tap targets of at least 44px, colour plus a symbol for suits, and readable at 360px width.
- Playwright e2e test with 3 browser contexts playing a round.

**Exit criteria:** 3–4 people on the same network can play a full game on their phones. **This is the first "fun" milestone; play-test it and adjust the UX before moving on.**

### Phase 4: Google auth, users, roles, persistence

**Goal:** real identity and durable data.

- Drizzle schema and migrations for §3.3.
- Google OIDC login: verify `email_verified`, create or update the user, and store a server-side session in a secure cookie. Remove the dev login (keep it only behind a dev-only flag for e2e tests).
- Authenticate the socket handshake from the session cookie and check the `Origin` header.
- Role enforcement for table creation and admin actions, and owner detection via `OWNER_EMAIL`.
- **Owner admin page:** user list (name, email, role, last login) with promote and demote controls.
- Persist tables, players, game snapshots, and events. Reload active games on server restart.

**Exit criteria:** you can log in with Google, promote a second account to admin, and that admin creates a table that a plain player joins. Restarting the server mid-game resumes the game where it left off.

### Phase 5: Table management and game lifecycle polish

**Goal:** all the admin and player flows from `initial-goals.md` work robustly.

- **Admin "My Table" panel:** an admin has at most one active table, so this is a single panel rather than a list. It shows the table's status and joined players, with Start, Cancel, and Kick controls. The creator is seated automatically when the table is created. These controls stay available for the whole game, even after the admin is eliminated or resigns. Creating a new table is blocked while the admin's current table is still active. There is no "Play again" button: to play again, the admin creates a new table, and can reuse the name once the old table has finished or been cancelled. The data model still allows several tables per admin, so this restriction can be lifted later.
- Joining is blocked once play starts, with a clear error. Table names are unique, case-insensitive, among active tables. The table size limit is 2–8 players, and starting requires at least 2.
- A user can be seated at only one active table at a time. Trying to join a second table gives a clear error.
- Leave or resign at any time (with a confirmation dialog) and kick, following the engine rules. The aim is to remove the player cleanly with as little disruption to play as possible, like someone stepping away from a real table for an emergency.
- **Reconnection:** refreshing or briefly losing network drops you back into your seat with the current view.
- **Idle or disconnected player:** there is no turn timer. Every seat shows a connected/disconnected indicator. When the current player is disconnected, everyone sees "Waiting for X (disconnected)", and the admin can kick them if needed.
- Players who are eliminated or resigned stay on as spectators with the public view.
- **Dealer absent:** handled by the 30-second auto-deal.
- Rate limits on joins and actions. Friendly error states (table not found, table full, game already started).

**Exit criteria:** a Playwright suite covers create, join, start, play, kick, resign, reconnect, cancel, and win.

### Phase 6: Production hardening

**Goal:** ready for the public internet.

- **Security review:**
  - `@fastify/helmet` with a strict CSP; HTTPS only, with HSTS.
  - Secure, httpOnly, SameSite=Lax cookies. Sessions expire and rotate on login.
  - CSRF protection on state-changing HTTP routes (SameSite plus Origin check). Socket origin allow-list.
  - Zod validation on every input; per-user and per-IP rate limiting.
  - No hidden state in logs or client payloads; an audit test asserts that views never leak cards.
  - Dependency audit (`pnpm audit`, Dependabot) and secrets only in environment variables.
- **Observability:** structured logs (pino), error tracking (e.g. Sentry), and health and readiness endpoints.
- **Data:** automated Postgres backups, and a migration step in the deploy pipeline.
- A basic load sanity check: about 20 concurrent tables of 8 players.

**Exit criteria:** the security checklist is completed and reviewed, and a staging environment runs the full e2e suite green.

### Phase 7: Deployment

**Goal:** live on a public URL.

- Choose a host. The recommendation is **Fly.io or Render**: single-container deploys, WebSocket support, managed Postgres, and automatic TLS. **Chosen: Fly.io** (decision 25); see [runbook.md](runbook.md) for how production is set up and run.
- Multi-stage Dockerfile running as a non-root user. The server serves the built web app as static files.
- **Exactly one server instance per environment** (decision 24). Running games, and the check that table names are unique, live in that one server's memory. A second instance would split tables between servers and could let two tables claim the same name. So:
  - Autoscaling stays off, with the instance count fixed at 1.
  - Deploys must stop the old instance before starting the new one. Many hosts' "zero-downtime" deploys run old and new side by side for a while, which would briefly mean two instances, so check the host's deploy strategy and turn that overlap off.
  - A deploy therefore briefly disconnects everyone. That's accepted: clients reconnect on their own, and games resume from the database exactly where they were (Phase 4).
  - The load check (Phase 6) shows one instance has plenty of headroom: 20 full tables answered in about 10ms at the 99th percentile on a laptop.
- Environments: `staging` and `prod`, with separate Google OAuth clients and databases.
- **CD:** merging to `main` deploys to staging; a tagged release deploys to prod. Migrations run before the app starts.
- Custom domain with TLS. Configure the Google OAuth consent screen and redirect URIs.
- Runbook: deploying, rolling back, restoring from a backup, and rotating secrets.

**Exit criteria:** you and some friends play a full game on the production URL from your phones.

### Phase 8+: Future ideas (not committed)

- Turn timers and auto-play or auto-skip for idle players (deliberately left out for now; see decision 21)
- Sounds, animations, and haptics; table chat or emoji reactions
- Game history and per-player stats
- Short join code per table (planned, per decision 11), and optionally invite links or QR codes
- Installable PWA
- More than one server instance, if ever needed (see decision 24). This needs real design work: each table owned by one server with players routed to it, and the database's unique index becoming the deciding check on table names, with a failed save rejecting the request instead of only being logged.

---

## 5. Testing strategy summary

| Layer             | Tooling                                              | What it proves                                         |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------------ |
| Engine            | Vitest scenarios + fast-check properties + simulator | The rules are correct and invariants hold              |
| Protocol / server | Vitest + real Socket.IO clients + Postgres in Docker | Authorization, redaction, concurrency, persistence     |
| UI                | Component tests for key widgets                      | Rendering of hands, turn controls, results             |
| End-to-end        | Playwright with multiple browser contexts            | Real multiplayer flows on mobile and desktop viewports |

---

## 6. Resolved decisions

These were open questions in the first draft. They are now settled and are reflected in §3 and §4.

| #   | Topic                                      | Decision                                                                                                                                                                                                                                                                                                                                                                 |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Stock runs out                             | Shuffle the discard pile, except its top card, into a new face-down stock.                                                                                                                                                                                                                                                                                               |
| 2   | Dealt a 31                                 | Check for Scit Scat immediately after the deal. If several players are dealt 31, they tie: none of them pays, and everyone else pays.                                                                                                                                                                                                                                    |
| 3   | Scit Scat after a knock                    | Still applies, and the round ends immediately.                                                                                                                                                                                                                                                                                                                           |
| 4   | Scit Scat when the others are all on Grace | The Scit Scat player eliminates everyone else and wins.                                                                                                                                                                                                                                                                                                                  |
| 5   | Knock timing                               | Allowed on any turn, including a player's first.                                                                                                                                                                                                                                                                                                                         |
| 6   | Who deals                                  | Dealing is the dealer's only special action. For each new round, the next active player clockwise from the previous dealer becomes dealer and presses **Deal**.                                                                                                                                                                                                          |
| 7   | Cancel mid-game                            | The game ends immediately with no winner.                                                                                                                                                                                                                                                                                                                                |
| 8   | Admins playing                             | Admins normally play at the table they created. An admin may have only one active table at a time.                                                                                                                                                                                                                                                                       |
| 9   | Concurrent tables                          | Each user can be in only one game at a time.                                                                                                                                                                                                                                                                                                                             |
| 10  | Minimum players                            | 2 players are needed to start a game.                                                                                                                                                                                                                                                                                                                                    |
| 11  | Table names                                | Joining by name is fine for now. A short join code will be added later (see Phase 8+).                                                                                                                                                                                                                                                                                   |
| 12  | Unfinished "Let's make" line               | Not relevant; it is being removed from `initial-goals.md`.                                                                                                                                                                                                                                                                                                               |
| 13  | Absent dealer                              | Automatic deal after a 30-second timeout.                                                                                                                                                                                                                                                                                                                                |
| 14  | Everyone dealt 31                          | The round doesn't count, and the deal passes to the next player (updated; originally the same dealer redealt).                                                                                                                                                                                                                                                           |
| 15  | Creator seating                            | The table creator is seated automatically. An admin may have only one active table at a time.                                                                                                                                                                                                                                                                            |
| 16  | Admin out of the game                      | The admin keeps watching and can cancel or kick for the whole game.                                                                                                                                                                                                                                                                                                      |
| 17  | After a game ends                          | There is no "Play again" button. Players create a new table, and can reuse the name.                                                                                                                                                                                                                                                                                     |
| 18  | Leaving                                    | Players can leave at any time. Before play starts they are just removed; during play, leaving works like resigning, causing as little disruption as possible.                                                                                                                                                                                                            |
| 19  | Seating order                              | Seats are shuffled when play starts, which randomizes the play order and the first dealer.                                                                                                                                                                                                                                                                               |
| 20  | Kicked or resigning mid-turn               | All of the player's cards (4, if they had drawn) go to the bottom of the discard pile, and play moves to the next player.                                                                                                                                                                                                                                                |
| 21  | Idle or disconnected player on their turn  | No turn timer. The table shows "Waiting for X (disconnected)", and the admin can kick them.                                                                                                                                                                                                                                                                              |
| 22  | Dealer after a Grace-tie do-over           | The deal passes to the next player as usual.                                                                                                                                                                                                                                                                                                                             |
| 23  | The host leaving mid-game                  | Not allowed: nobody else could cancel or remove players. The host resigns (keeping control, decision 16) or cancels instead. Chosen in Phase 5.                                                                                                                                                                                                                          |
| 24  | How many server instances                  | Exactly one per environment: games and the table-name check live in its memory. No autoscaling, and deploys stop the old instance before starting the new one. Chosen in Phase 6. See §7.                                                                                                                                                                                |
| 25  | Hosting and deploys                        | Fly.io Machines in iad, one always-on 512MB Machine, Fly Managed Postgres (Developer plan), at https://scit-scat.com. Production only for now; staging can be added later. Deploys happen when chosen (a version tag or "Run workflow"), after CI passes. Chosen in Phase 7.                                                                                             |
| 26  | Scit Scat on the draw                      | Taking a card that makes 31 is a Scit Scat at once: the game throws away the extra card and ends the round. With an Ace and three ten-point cards of one suit, the lowest (10, J, Q, K) is thrown away. Chosen in wave 2; before that, it counted only after the player's own discard.                                                                                   |
| 27  | Single player                              | Anyone signed in can play against 1–4 bots, at a table nobody else can join, called, say, "Ann // single player". Its name isn't reserved. It pauses while the player is away, and is cancelled after 7 days untouched. Chosen in wave 3, with 28–30; see [wave3-plan.md](wave3-plan.md).                                                                                |
| 28  | What bots can see                          | Only what a person in that seat could: their own view of the table and the public events. They never get the full game state. Each has a hidden, random boldness for the whole game, remembers only the last 1 to 3 laps of the table, and is more or less careless: it sometimes misjudges which card to take or throw away, and when to knock (all random and hidden). |
| 29  | Knocked out in single player               | The game ends at once, even with several bots left, as finished with no winner. Quitting cancels it, so decision 23 (the host can't leave) doesn't apply.                                                                                                                                                                                                                |
| 30  | Single-player pace and replay              | Bots take about 2 seconds a turn, and deal 10 seconds after a round. There's no chat. There is a Play again button, unlike in multiplayer (decision 17).                                                                                                                                                                                                                 |

There are no open questions. Any new ones that come up during implementation will be added here.

## 7. Detailed discussion of decision 24

Decision 24 says the server runs as exactly one instance per environment. It wasn't a goal set at the start: it follows from how the server was built in Phases 2–4, and was written down in Phase 6 so it wouldn't be broken by accident during deployment. It constrains hosting (no autoscaling, no overlapping deploys), but it greatly simplifies the backend. Three benefits:

1. **Moves are decided without touching the database, and each costs a single save.** Every running game lives in the server's memory, so deciding a move needs no database reads: nothing to load, decode or check. Each change is then saved to Postgres before the player gets an answer and before the table hears about it. That is deliberate, so a move a player has seen confirmed survives a restart. So the UX does wait once per move, for one small write, which took a few milliseconds in the Phase 6 load check.
2. **Every player's socket goes to the process that holds their game.** A change is pushed straight to the affected sockets, with no message broker (such as Redis via Socket.IO's adapter) and no routing of players to the right server. Presence, the connected/disconnected dots, is simply whether a user has an open socket in this process.
3. **Requests are handled one at a time, so there are no race conditions.** Node runs JavaScript on one thread, and each request's decision runs with no `await` in the middle, so two requests can never interleave. That makes the hard cases trivial: two players acting at once, a move arriving with a kick or a cancel, the auto-deal timer firing as the dealer taps Deal, and two people creating tables with the same name at the same instant. With several servers, each of these would need database transactions with row locks or version checks, and timers would need a single owner so the auto-deal doesn't fire twice. This is the biggest simplification.

**The costs, accepted for now:**

- The server is a single point of failure.
- Each deploy briefly disconnects everyone. Clients reconnect on their own, and games resume from the database where they were.
- The only way to grow is a bigger machine. The Phase 6 load check (20 full tables, about 10ms at the 99th percentile on a laptop) suggests that's a long way off for this app.

**If it ever has to change:** see the Phase 8+ item on running more than one instance. Each table would need to be owned by one server with its players routed there, updates would need a broker, and the database would become the deciding check: for example, table names enforced by the unique index, with a failed save rejecting the request rather than only being logged.
