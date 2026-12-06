# Scit Scat — Task Breakdown

This is a working checklist for [plan.md](plan.md). It follows the same phases, with the scope split into tasks. A phase is done when all of its tasks **and** its exit criteria are checked off. References like "decision 14" point to §6 of the plan.

**Status:** Live at https://scit-scat.com since 2026-12-06. Phases 0–3, 5 and 6 are done. Phase 4 is done apart from one check: promoting a second Google account to admin. Phase 7 is deployed; left are a game with friends on phones, a database password change, and a review of error alerting.

---

## Phase 0: Project foundation

### Repo and workspace

- [x] `git init` on a `main` branch
- [x] pnpm workspace with `packages/engine`, `packages/protocol`, `apps/server`, `apps/web`
- [x] Workspace packages export TypeScript source; the server runs `.ts` directly with Node's type stripping
- [x] `.gitignore` (including `.env` and editor swap files), `.editorconfig`, `.nvmrc` (Node 24)
- [x] README with setup instructions, scripts, and the two local Postgres options
- [x] Initial commit

### Tooling

- [x] Shared `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`)
- [x] ESLint flat config (typescript-eslint strict, plus React Hooks rules for web)
- [x] Prettier config, with `format` and `format:check` scripts
- [x] Vitest config at the root
- [x] Root scripts: `dev`, `build`, `test`, `lint`, `typecheck`

### Local environment

- [x] `docker-compose.yml` with Postgres 17. Written, but not run locally because Docker isn't installed.
- [x] `.env.example`
- [x] Create the `scitscat` role and database in Postgres.app

### Apps

- [x] Fastify server with `/healthz`, Zod-checked environment settings, and a clean shutdown
- [x] Server tests (`/healthz`, 404, config defaults, rejecting bad config)
- [x] Shared `HealthResponse` schema in `packages/protocol`, with tests
- [x] Vite + React app that calls `/healthz` through the dev proxy and checks the response against the schema
- [x] Vite proxy for `/healthz`, `/api`, `/auth`, and `/socket.io` (WebSocket)

### CI

- [x] GitHub Actions workflow: format check, lint, typecheck, test, build
- [x] Set your git author name and email (going forward; the initial commit keeps its placeholder address)
- [x] Create the GitHub repo and push `main`

### Exit criteria

- [x] `pnpm dev` runs both apps locally (checked with the health endpoint, both direct and through the proxy)
- [x] `pnpm test` passes (7 tests)
- [x] CI is green on GitHub

---

## Phase 1: Rules engine

### Cards and scoring

- [x] `Card`, `Suit`, `Rank` types; build a 52-card deck
- [x] Seeded, injectable RNG and a Fisher–Yates shuffle
- [x] `cardValue` (Ace 11, J/Q/K 10, others face value) and `scoreHand` (best single suit)
- [x] `isScitScat` (score of 31)

### State and setup

- [x] `GameState`, `PlayerState`, `RoundState` types and the phases (`awaitingDeal`, `awaitingDraw`, `awaitingDiscard`, `roundOver`, `gameOver`)
- [x] `createGame`: 2–8 players, 3 chips each, seats shuffled to randomize play order and the first dealer (decision 19)
- [x] `apply(state, action, rng) → { state, events }`, which rejects illegal actions with typed errors

### Round flow

- [x] Deal: one card at a time clockwise from the dealer's left until each player has 3, then flip the first discard
- [x] Check for Scit Scat right after the deal (decision 2)
- [x] Several players dealt 31: they tie, and everyone else pays (decision 2)
- [x] Everyone dealt 31: the round is a do-over and the deal passes on (decision 14)
- [x] Draw from the discard pile or the stock, then discard any of the 4 cards (including the one just drawn)
- [x] Empty stock: shuffle the discard pile, except its top card, into a new stock (decision 1)
- [x] Knock: allowed on any turn (decision 5), only once per round; every other player then gets one more turn
- [x] Check for Scit Scat after every draw-and-discard turn, including the last lap after a knock (decision 3)
- [x] Turn order skips eliminated players and players who left

### Round end and scoring

- [x] Reveal all hands; every player tied for the lowest score loses
- [x] Losers with chips pay 1 chip to the pot; a player at 0 chips goes on Grace; a Grace player who loses is eliminated
- [x] Scit Scat: every other player pays, and other players on Grace are eliminated (decision 4)
- [x] Do-over when every remaining player would be eliminated
- [x] Next dealer: the next active player clockwise from the previous dealer (decision 6)
- [x] Game over when one player remains; the winner takes the pot

### Leaving, kicking, and cancelling

- [x] During play, the player's chips go to the pot and all their cards (4 if they had drawn) go to the bottom of the discard pile (decision 20)
- [x] If it was their turn, play moves on; if they were the knocker, the round ends when play reaches their seat; if they were the next dealer, the following active player deals
- [x] If only one player is left, that player wins
- [x] Cancel: the game ends immediately with no winner (decision 7)

### Views and events

- [x] Public event log (draw source, discarded card, knock, Scit Scat, round results, eliminations)
- [x] `viewFor(state, playerId)`: your own hand plus public information only
- [x] `publicView(state)` for spectators

### Tests and simulator

- [x] A named scenario test for every rule in `rules.md` and every decision in §6
- [x] fast-check property tests: all 52 cards always accounted for; 3 cards in hand between turns; chips plus pot constant; games always end
- [x] Redaction tests: no view ever contains another player's hand or the stock order
- [x] CLI simulator (`pnpm --filter @scit-scat/engine sim`) that plays random bots to completion

### Exit criteria

- [x] Every rule and every decision is covered by a named test
- [x] 10,000 simulated games finish without breaking any invariant

---

## Phase 2: Realtime server with in-memory tables (dev identity)

### Protocol

- [x] Zod schemas for every client-to-server request (`table:create`, `table:join`, `table:leave`, `table:start`, `table:cancel`, `table:kick`, `game:resign`, `game:action`), answered through acknowledgements
- [x] Typed server-to-client messages: a per-user `table:state` and public `game:events`
- [x] Game version on every move (`game:action`)

### Server

- [x] Socket.IO attached to Fastify, with a same-origin check on the handshake
- [x] Dev-only login (pick a display name, stored in a signed, httpOnly cookie); never available in production
- [x] In-memory table registry; table names unique and case-insensitive among active tables
- [x] One action at a time per table (all table logic is synchronous; a per-table queue is needed once persistence is async in Phase 4)
- [x] Actions wired up: create, join by name, leave, start, deal, draw, discard, knock, resign, kick, cancel
- [x] Send each player their own view, and broadcast the public events
- [x] Reject moves made against an old game version
- [x] 30-second auto-deal timer (decision 13)
- [x] One active table per user (decision 9) and per admin (decision 15)
- [x] Leaving the lobby before play starts simply removes the player (decision 18); if the creator leaves, the table is cancelled
- [x] Connected/disconnected status for each member; reconnecting restores your seat and view

### Tests

- [x] Integration tests that drive 2–8 real socket clients through full games
- [x] Tests that no client ever receives another player's hand

### Exit criteria

- [x] 8 clients play a full game to a winner over real sockets in an automated test
- [x] Hand privacy is asserted throughout

---

## Phase 3: Playable game UI (mobile-first)

### Screens and flow

- [x] Socket client and game-state store in React
- [x] Dev login screen
- [x] Join Table screen (type a name)
- [x] Create Table screen (no role checks yet)
- [x] Lobby: joined players, Start button for the creator, Leave button for everyone
- [x] Game Over screen with the winner and the pot

### Game screen

- [x] Your hand, the top discard, and the stock
- [x] Turn buttons: Take discard / Take unplayed / Knock
- [x] After drawing, tap one of your 4 cards, then confirm, to discard it (two taps, to avoid accidental discards)
- [x] Seats show name, chips or a Grace badge, the dealer marker, and whose turn it is
- [x] "X knocked" banner
- [x] Pot display
- [x] Action feed ("Bob took top unplayed, discarded 9♣")
- [x] Full-screen Scit Scat announcement showing the hand

### Round results

- [x] Every hand and score in seat order, losers highlighted, chip changes shown
- [x] Deal button for the next dealer; "Waiting for X to deal" for everyone else
- [x] Visible 30-second auto-deal countdown

### Quality

- [x] Tap targets at least 44px; suits shown with both colour and symbol; usable at 360px width
- [x] Playwright e2e test: 3 browser contexts play a round, on 412px and 360px-wide phones (also runs in CI)
- [x] Component and unit tests for the hand, seats, results, cards, feed and countdown

### Exit criteria

- [ ] 3–4 people play a full game on their phones over the same network (`pnpm dev:lan`)
- [ ] Play-test notes collected and UX adjustments made

---

## Phase 4: Google auth, users, roles, persistence

### Database

- [x] Drizzle setup and connection (`postgres` driver)
- [x] Migrations for `users`, `sessions`, `tables`, `table_players`, `games`, `game_events` (`pnpm --filter @scit-scat/server db:migrate`)
- [x] Test-database setup: server tests run against `scitscat_test`, wiped between tests; CI runs a Postgres service

### Auth

- [x] Google OAuth client created in Google Cloud Console and its id and secret added to `.env` (needs you; see README)
- [x] Google sign-in (authorization code flow with PKCE, state and nonce); requires `email_verified`; tested against a fake Google
- [x] Create or update the user on login; server-side session in an httpOnly, SameSite=Lax cookie (Secure over https); only a hash of the token is stored
- [x] Logout and session expiry (`SESSION_DAYS`, default 30); a new session on every login
- [x] Authenticate the socket handshake from the session cookie and check `Origin`
- [x] Dev login only when `DEV_LOGIN=true` (for local play-testing and automated tests); refused in production

### Roles

- [x] `OWNER_EMAIL` setting; owner detection (the owner is always an admin)
- [x] Only admins can create tables; promotions take effect without signing in again
- [x] Owner page: user list (name, email, role, last sign-in) with Make admin / Remove admin

### Persistence

- [x] Save tables and their members
- [x] Save a game snapshot and append events after every action, before acknowledging it
- [x] Reload tables in the lobby or playing when the server starts (with a fresh auto-deal deadline)

### Also done

- [x] Cross-site protection on state-changing HTTP requests (Origin must match Host); the Vite dev proxy now keeps the browser's Host so this behaves as in production

### Exit criteria

- [ ] Google login works; the owner promotes a second account to admin (needs the Google OAuth client)
- [x] That admin creates a table that a plain player joins (automated tests, with dev login)
- [x] Restarting the server mid-game resumes the game where it left off (automated test)

---

## Phase 5: Table management and game lifecycle polish

### Admin

- [x] "My Table" panel: status, joined players, Start, Cancel, and Kick
- [x] The creator is seated automatically (decision 15)
- [x] Block creating a second active table
- [x] Admin controls stay available after the admin is eliminated or resigns (decision 16)
- [x] Table names can be reused once the old table has finished or been cancelled (decision 17)

### Joining and leaving

- [x] Block joining once play starts, with a clear error
- [x] Enforce 2–8 players; Start needs at least 2
- [x] Clear error when a user tries to join a second active table
- [x] Leave or resign at any time, with a confirmation dialog (decision 18); the host resigns or cancels instead of leaving mid-game (decision 23)
- [x] Kick works at any point in the game

### Connection handling

- [x] Reconnecting after a refresh or a network drop puts you back in your seat
- [x] Connected/disconnected indicator on every seat
- [x] "Waiting for X (disconnected)" when it's a disconnected player's turn (decision 21)
- [x] Eliminated and resigned players stay on as spectators

### Errors and limits

- [x] Rate limits on joins and game actions (per user, across tabs: `RATE_LIMIT_TABLE`, `RATE_LIMIT_MOVES`)
- [x] Friendly errors: table not found, table full, game already started

### Exit criteria

- [x] Playwright suite covers create, join, start, play, kick, resign, reconnect, cancel, and win

---

## Phase 6: Production hardening

### Security

- [x] The server serves the built web app itself (brought forward from Phase 7, so the CSP could be tested on the real app)

- [x] `@fastify/helmet` with a strict CSP; HTTPS only, with HSTS
- [x] Check cookie settings; sessions expire and rotate on login (`__Host-` cookie over https; expired sessions pruned; sign-out closes that session's sockets)
- [x] CSRF protection on state-changing HTTP routes (SameSite plus Origin check)
- [x] Origin allow-list for sockets
- [x] Audit that every input is checked with Zod
- [x] Rate limits per user and per IP
- [x] Audit test: no view or log ever leaks hidden cards
- [x] `pnpm audit` in CI and Dependabot turned on
- [x] Secrets only in environment variables; confirm none are in the repo

### Observability and data

- [x] Structured logs (pino), with no secrets or hidden cards
- [x] Error tracking: server errors and players' browser errors go to the logs (a hosted log service with alerts is a Phase 7 task)
- [x] Separate health and readiness endpoints
- [x] Automated Postgres backups: Fly Managed Postgres, daily, kept 1 day on the Developer plan (Basic: 10 days and point-in-time restore)
- [x] Migration step in the deploy pipeline (`release_command` in `fly.toml`; a failed migration stops the deploy)

### Load

- [x] Load check: about 20 concurrent tables of 8 players (`pnpm --filter @scit-scat/server load`; on a laptop, p99 answer 10ms at human pace, 15ms at 290 moves/s)

### Exit criteria

- [x] Security checklist completed and reviewed ([security.md](security.md); reviewed 2026-12-05, accepted items agreed)
- [x] Full e2e suite green in staging: with staging deferred (decision 25), the full suite runs against the production build in CI (`pnpm e2e:built`), and a smoke check runs against production after every deploy

---

## Phase 7: Deployment

- [x] Choose a host: Fly.io Machines in `iad`, with Fly Managed Postgres on the Developer plan (decision 25)
- [x] Multi-stage Dockerfile running as a non-root user; the server serves the built web app (CI builds and smoke checks the image on every push)
- [x] Exactly one server instance per environment (decision 24): autoscaling off, and deploys stop the old instance before starting the new one (no side-by-side "zero-downtime" overlap). `fly.toml`: rolling strategy, always on; deploys use `--ha=false`
- [ ] Staging environment, with its own database and Google OAuth client: **deferred** (decision 25); production only for now. Adding it later: a second app and `fly.staging.toml`, a second OAuth client, a deploy job, and a secret-gated test login so the browser tests can run there
- [x] Deploy pipeline: a version tag or "Run workflow" deploys production after all of CI passes; migrations run first (`release_command`); a smoke check runs after (decision 25)
- [x] Custom domain and TLS: https://scit-scat.com (Porkbun DNS, Let's Encrypt via Fly); `www`, `fly.dev` and http redirect to it
- [x] Google OAuth consent screen and redirect URIs for production; app published, with a [privacy policy](../apps/web/public/privacy.html) and [terms](../apps/web/public/terms.html)
- [x] Runbook: deploy, roll back, restore from a backup, rotate secrets ([runbook.md](runbook.md))
- [ ] Change the production database password (it was shown once during setup)
- [ ] Review error tracking now that hosting exists: send logs (server errors and players' browser errors) to a log service with alerts, so problems reach us instead of waiting in the logs

### Exit criteria

- [ ] A full game played with friends on phones at the production URL

---

## Phase 8+: Future ideas (not committed)

- [ ] Short join code per table (decision 11)
- [ ] Invite links or QR codes
- [ ] Turn timers and auto-play for idle players
- [ ] Sounds, animations, haptics
- [ ] Table chat or emoji reactions
- [ ] Game history and per-player stats
- [ ] Bot players
- [ ] Installable PWA
- [ ] More than one server instance (needs design work first; see decision 24)
