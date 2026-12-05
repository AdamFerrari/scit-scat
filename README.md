# Scit Scat

A web-based multiplayer version of the card game Scit Scat.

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
- Postgres, needed from Phase 4 onward. Use either:
  - Docker: `docker compose up -d`
  - Postgres.app on macOS: create the user and database once, to match `.env.example`:
    ```sh
    psql -d postgres -c "CREATE ROLE scitscat LOGIN PASSWORD 'scitscat';"
    psql -d postgres -c "CREATE DATABASE scitscat OWNER scitscat;"
    ```

## Getting started

```sh
pnpm install
cp .env.example .env
pnpm dev
```

- Web app: http://localhost:5173. It proxies `/healthz`, `/api`, `/auth` and `/socket.io` to the server.
- Server: http://127.0.0.1:3000/healthz

### Playing on phones on your network

```sh
pnpm dev:lan
```

Vite prints a `Network:` address such as `http://192.168.1.20:5173`. Open it on each phone (they must be on the same Wi-Fi). Everyone picks a name, one person creates a table, and the others join it by typing its name. Your computer's firewall may ask to allow incoming connections for Node.

## Scripts

| Command                               | What it does                                                                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                            | Run the server (watch mode) and the Vite dev server                                                                              |
| `pnpm test`                           | Run all Vitest tests (`pnpm test:watch` for watch mode)                                                                          |
| `pnpm lint`                           | ESLint across the repo                                                                                                           |
| `pnpm typecheck`                      | `tsc --noEmit` in every package                                                                                                  |
| `pnpm e2e`                            | Playwright end-to-end tests on phone-sized browsers (first run: `pnpm --filter @scit-scat/web exec playwright install chromium`) |
| `pnpm build`                          | Production build (currently the web app)                                                                                         |
| `pnpm format`                         | Format with Prettier (`format:check` to verify)                                                                                  |
| `pnpm --filter @scit-scat/engine sim` | Play bot games and check the engine's invariants (`--help`-style options in `packages/engine/src/sim/cli.ts`)                    |

CI (`.github/workflows/ci.yml`) runs format check, lint, typecheck, test and build on every push to `main` and on every pull request.
