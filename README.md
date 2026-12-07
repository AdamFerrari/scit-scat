# Scit Scat

A web-based multiplayer version of the card game Scit Scat, with a single-player mode against bots.

- Rules: [docs/rules.md](docs/rules.md)
- Goals: [docs/initial-goals.md](docs/initial-goals.md)
- Implementation plan: [docs/plan.md](docs/plan.md)

## Repository layout

```
apps/
  server/      Fastify API (later: Socket.IO, auth, Postgres)
  web/         React + Vite client
packages/
  engine/      Pure rules engine, no I/O
  protocol/    Zod schemas + types shared by server and web
```

Workspace packages export their TypeScript source directly. The server runs `.ts` files with Node's built-in type stripping, so there is no server build step. Vite builds the web app.

## Prerequisites

- Node.js 24 or newer (see `.nvmrc`)
- pnpm (`npm install -g pnpm`)
- Postgres. Use either:
  - Docker: `docker compose up -d`
  - Postgres.app on macOS: create the role and the two databases once, to match `.env.example`:
    ```sh
    psql -d postgres -c "CREATE ROLE scitscat LOGIN PASSWORD 'scitscat';"
    psql -d postgres -c "CREATE DATABASE scitscat OWNER scitscat;"
    psql -d postgres -c "CREATE DATABASE scitscat_test OWNER scitscat;"
    ```
    (`scitscat_test` is used by the automated tests, which wipe it.)

## Getting started

```sh
pnpm install
cp .env.example .env
pnpm --filter @scit-scat/server db:migrate
pnpm dev
```

- Web app: http://localhost:5173. It proxies `/healthz`, `/api`, `/auth` and `/socket.io` to the server.
- Server: http://127.0.0.1:3000/healthz

### Playing on phones on your network

```sh
pnpm dev:lan
```

Vite prints a `Network:` address such as `http://192.168.1.20:5173`. Open it on each phone (they must be on the same Wi-Fi). Everyone picks a name, one person creates a table, and the others join it by typing its name. Your computer's firewall may ask to allow incoming connections for Node.

## Setting up Google sign-in

Sign-in uses Google. Until it's set up, `DEV_LOGIN=true` in `.env` lets you sign in with just a name.

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project (e.g. "Scit Scat").
2. Open **Google Auth Platform** (APIs & Services → OAuth consent screen) and fill in:
   - **Branding:** app name and your support email.
   - **Audience:** External. While the app is in _Testing_, only the Google accounts you list as test users can sign in, which suits a game among friends.
   - **Data access:** the `openid`, `email` and `profile` scopes. They need no verification.
3. Under **Clients**, create an **OAuth client ID** of type **Web application**, with this authorized redirect URI:
   - `http://localhost:5173/auth/google/callback`

   Add your production address (`https://<your domain>/auth/google/callback`) when you deploy.

4. Copy the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, set `OWNER_EMAIL` to your Google email, and restart `pnpm dev`.

Sign in as the owner, then use **Manage users** to make other people admins (admins can host tables).

Google only redirects to `localhost` or a public https address, so phones on your Wi-Fi (`pnpm dev:lan`) can't use Google sign-in. Use the dev login for play-testing on phones.

## Scripts

| Command                                        | What it does                                                                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                     | Run the server (watch mode) and the Vite dev server                                                                                                      |
| `pnpm test`                                    | Run all Vitest tests (`pnpm test:watch` for watch mode)                                                                                                  |
| `pnpm lint`                                    | ESLint across the repo                                                                                                                                   |
| `pnpm typecheck`                               | `tsc --noEmit` in every package                                                                                                                          |
| `pnpm e2e`                                     | Playwright end-to-end tests on phone-sized browsers (first run: `pnpm --filter @scit-scat/web exec playwright install chromium`)                         |
| `pnpm e2e:built`                               | The same tests against the production build, served by the server with its real security headers and CSP                                                 |
| `pnpm --filter @scit-scat/server db:migrate`   | Apply database migrations (`db:generate` creates a new one after a schema change)                                                                        |
| `pnpm --filter @scit-scat/server db:reset-dev` | Empty your local dev database (stop the dev server first). Add `--keep-users` to clear only tables and games, keeping accounts, admin roles and sign-ins |
| `pnpm --filter @scit-scat/server load`         | Load check: 20 tables of 8 bots against a running server (see the top of `apps/server/src/load/load-cli.ts`; never production)                           |
| `pnpm build`                                   | Production build (currently the web app)                                                                                                                 |
| `pnpm format`                                  | Format with Prettier (`format:check` to verify)                                                                                                          |
| `pnpm --filter @scit-scat/engine sim`          | Play bot games and check the engine's invariants (`--help`-style options in `packages/engine/src/sim/cli.ts`)                                            |

CI (`.github/workflows/ci.yml`) runs format check, lint, typecheck, test and build on every push to `main` and on every pull request.
