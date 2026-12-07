# Scit Scat — Security Checklist

The Phase 6 review of how the app protects players, their accounts, and the fairness of the game. Each item says what's in place and where it's tested. Items marked **Phase 7** depend on choosing a host.

Last reviewed: 2026-12-05, at the end of Phase 6 (reviewed and agreed, including the accepted items below).

## Fair play: nobody sees hidden cards

| Check                                                                                                                      | Status | Where                                                           |
| -------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------- |
| The server is the only authority: clients send intentions ("draw from stock"), never state                                 | ✅     | `TableService.move`, engine `apply`                             |
| Each player gets a redacted view: their own hand only; others' card counts; the stock as a count                           | ✅     | engine `viewFor`; `packages/engine/src/views.test.ts`           |
| Over real sockets, no message to any player ever contains another player's hand                                            | ✅     | `game.test.ts` "nobody sees another hand" (full 8-player games) |
| Public game events never include a hidden card (stock draws hide the card; hands only shown at round end, as in the rules) | ✅     | engine `describe`/events; `game.test.ts`                        |
| Logs never contain cards, hands, the stock, or chat messages, even when a database save fails                              | ✅     | `log.ts`; `security.test.ts`, `chat.test.ts`                    |
| Bots decide from the same redacted view and public events as a person in their seat, never the full game state             | ✅     | engine `chooseMove`; `solo-bot.test.ts` "no cheating"           |
| Bots' hands and personalities are never sent to the browser or logged                                                      | ✅     | `TableService.stateFor`; `solo.test.ts`                         |
| Shuffles use a cryptographic RNG                                                                                           | ✅     | engine `cryptoRng`                                              |
| Moves against an old game version are rejected (no double taps or replayed moves)                                          | ✅     | `STALE_STATE`; `game.test.ts`                                   |

## Accounts and sessions

| Check                                                                                                                                | Status | Where                              |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------ | ---------------------------------- |
| Google sign-in uses the authorization code flow with PKCE, state and nonce; ID token iss, aud, exp, nonce and email_verified checked | ✅     | `auth/google.ts`; `google.test.ts` |
| Session tokens are 256 random bits; only their SHA-256 hash is stored                                                                | ✅     | `auth/sessions.ts`; `auth.test.ts` |
| Session cookie is httpOnly, SameSite=Lax, and over https Secure with the `__Host-` prefix                                            | ✅     | `security.test.ts`                 |
| Sessions expire (`SESSION_DAYS`, default 30); expired ones are pruned at startup and hourly                                          | ✅     | `security.test.ts`                 |
| Signing in replaces the browser's previous session; signing out deletes it and closes its sockets                                    | ✅     | `security.test.ts`                 |
| Roles are checked on the server: only admins create tables, only the owner manages users, only the creator runs a table              | ✅     | `auth.test.ts`, `tables.test.ts`   |
| A promotion or demotion takes effect without signing in again                                                                        | ✅     | `auth.test.ts`                     |
| The owner is set by `OWNER_EMAIL` (matched against Google's verified email), never stored in code                                    | ✅     | `config.ts`                        |
| Dev login exists only when `DEV_LOGIN=true`, which production refuses                                                                | ✅     | `config.ts`; `app.test.ts`         |

## Requests

| Check                                                                                                                                                                                | Status | Where                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------- |
| Every input is validated with Zod: all socket requests, HTTP bodies, route params and OAuth callback queries                                                                         | ✅     | `protocol/src/requests.ts`, `auth/routes.ts`, `auth/google.ts`, `app.ts`  |
| Request size limits: 16 KB HTTP bodies, 16 KB socket messages                                                                                                                        | ✅     | `app.ts`, `socket-server.ts`                                              |
| CSRF: SameSite=Lax cookies, plus state-changing requests with a foreign Origin are refused                                                                                           | ✅     | `auth/routes.ts`; `auth.test.ts`, `security.test.ts`                      |
| Socket handshake Origin allow-list (in production, exactly `PUBLIC_URL`)                                                                                                             | ✅     | `http/security.ts`; `security.test.ts`                                    |
| Rate limits per user: game moves, table requests, and chat                                                                                                                           | ✅     | `realtime/rate-limit.ts`; `tables.test.ts`, `chat.test.ts`                |
| Single player is open to every signed-in user, so it's bounded: one game each, 1–4 bots, the table rate limit, paused while the player is away, and cancelled after 7 days untouched | ✅     | `TableService.startSolo`; `solo.test.ts`                                  |
| Chat reaches only the people at that table, is shown as plain text, and is deleted 30 days after the table ends                                                                      | ✅     | `TableService.chat`, `ActionFeed.tsx`; `chat.test.ts`, `ChatBox.test.tsx` |
| Rate limits per IP: all HTTP, sign-in attempts, and new socket connections                                                                                                           | ✅     | `http/security.ts`; `security.test.ts`                                    |
| Client IPs come from X-Forwarded-For only up to `TRUST_PROXY` hops, so they can't be forged past the host's proxy                                                                    | ✅     | `http/security.ts`, `app.ts`                                              |

## Browser hardening

| Check                                                                                                                             | Status | Where                                   |
| --------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------- |
| Strict Content Security Policy: scripts, styles and connections only from our origin; no inline code, `eval`, plugins, or framing | ✅     | `http/security.ts`; `security.test.ts`  |
| The real app runs under that CSP with no violations                                                                               | ✅     | `pnpm e2e:built` fails on any violation |
| HSTS (1 year, subdomains) and an http → https redirect in production; health probes exempt                                        | ✅     | `security.test.ts`                      |
| nosniff, frame and referrer headers (helmet)                                                                                      | ✅     | `security.test.ts`                      |
| React escapes all text; no `dangerouslySetInnerHTML` anywhere                                                                     | ✅     | `apps/web/src`                          |

## Operations

| Check                                                                                                              | Status      | Where                                      |
| ------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------------------ |
| Production refuses to start without a real cookie secret, https `PUBLIC_URL`, Google credentials and `OWNER_EMAIL` | ✅          | `config.ts`; `app.test.ts`                 |
| Secrets only in environment variables; `.env` is git-ignored; none in the repo or its history (checked 2026-12-05) | ✅          | `.gitignore`                               |
| Structured JSON logs (pino); no cookies, tokens, OAuth codes (query strings are never logged) or cards             | ✅          | `app.ts`; `security.test.ts`               |
| Errors on players' devices are reported to the server log                                                          | ✅          | `/api/client-errors`; `web/src/errors.ts`  |
| `pnpm audit` in CI: high-severity advisories in shipped dependencies fail the build                                | ✅          | `.github/workflows/ci.yml`                 |
| Dependabot: weekly dependency and GitHub Actions updates                                                           | ✅          | `.github/dependabot.yml`                   |
| Liveness (`/healthz`) and readiness (`/readyz`: database reachable, not shutting down)                             | ✅          | `security.test.ts`                         |
| Graceful shutdown: stops taking traffic, saves pending changes, then exits                                         | ✅          | `index.ts`, `TableService.close`           |
| Automated database backups                                                                                         | **Phase 7** | the host's managed Postgres                |
| Migrations run as a deploy step                                                                                    | **Phase 7** | the deploy pipeline                        |
| Full e2e suite green on staging                                                                                    | **Phase 7** | locally green against the production build |

## Known, accepted

- **drizzle-kit's bundled esbuild** has a moderate advisory about its development server. It's a dev tool, we never run esbuild's server, and it never ships. Reported by CI, not blocking.
- **`ws` override**: socket.io-client pins a `ws` with a high-severity advisory, so `pnpm-workspace.yaml` overrides it to a patched version. Remove the override when socket.io-client updates.
- **Error tracking** goes to the server logs for now. Once hosting is set up (Phase 7), the logs go to a log service with alerts, so errors reach us without anyone watching the logs.
