# Scit Scat — Runbook

How production runs, and how to deploy, roll back, restore and rotate secrets. Production is one Fly.io app, `scit-scat`, in region `iad` (Ashburn, Virginia), at **https://scit-scat.com**, with a Fly Managed Postgres database, `scit-scat-db` (cluster `nvwq9oz37gqr3kl1`, Postgres 17), on the Developer plan. It went live on 2026-12-06.

> **Decision 24 (see [plan.md §7](plan.md)):** production is exactly **one** server instance. Running games live in its memory. Never scale above one Machine, never turn on autoscaling, and never deploy with the `bluegreen` or `canary` strategies.

Commands use the Fly CLI (`fly`, installed with `brew install flyctl`). Run them from the repo root, where `fly.toml` lives, so they apply to the `scit-scat` app.

## Day to day

### Deploy

Deploys happen only when you choose, and only after all of CI passes:

- **Tag a release:** `git tag v1.2.3 && git push origin v1.2.3`, or
- **Press the button:** GitHub → Actions → Deploy → Run workflow.

The Deploy workflow runs all of CI (tests, browser tests, the dependency audit, the Docker image check), then `fly deploy`, then a smoke check against https://scit-scat.com. Behind `fly deploy`:

1. Fly builds the image on its remote builder.
2. **Migrations run first**, in a temporary Machine with the app's secrets. If they fail, the deploy stops and the running version is untouched.
3. The single Machine is stopped, then started on the new version (Fly's log shows `stopped` before `started`: never two at once). Everyone is disconnected for a few seconds; clients reconnect on their own and games resume from the database where they were.

Each deploy interrupts anyone mid-game for those few seconds, so prefer quiet times.

A manual deploy from your laptop does the same steps 1–3 (no Docker needed locally): `fly deploy --ha=false`.

### Watch it

- `fly status`: the Machine, its state and health checks.
- `fly logs`: live logs (JSON). Errors from players' browsers appear as `"msg":"client error"`.
- `curl https://scit-scat.com/readyz`: `{"status":"ready","database":true,...}` when healthy.
- `node apps/server/src/smoke/smoke-cli.ts https://scit-scat.com`: the full smoke check.

### If Google sign-in fails

Players see "Google sign-in didn't work". The server logs Google's reason: `fly logs | grep "Google sign-in failed"`.

- **`redirect_uri_mismatch`** (shown by Google, before returning to the site): the client in `GOOGLE_CLIENT_ID` doesn't list `https://scit-scat.com/auth/google/callback` as a redirect URI, or it's the wrong client (e.g. the development one).
- **`invalid_client (The provided client secret is invalid.)`**: `GOOGLE_CLIENT_SECRET` isn't a current secret of that same client. Google shows a secret only once, when it's created; add a new secret on that client (or create a new client) and set it again.
- To see which client the site is using: `curl -s -o /dev/null -w "%{redirect_url}" https://scit-scat.com/auth/google`, and look at `client_id`.

### Roll back

To go back to an earlier version without rebuilding:

1. `fly releases --image` lists recent releases and their images.
2. `fly deploy --image <image from the list> --ha=false` deploys that image.

If the bad release included a database migration, check whether the old code can run against the new schema first. Our migrations so far only add things, which old code ignores (`0002_single_player` also relaxes the unique-name index, which is harmless). One side effect: versions before v1.5.0 don't know about bots, so single-player games in progress would stop, waiting for a bot. Players can cancel them from the Menu. If not, restore the database (below) or fix forward with a new release.

### Restore the database from a backup

The Developer plan keeps **one daily backup, for one day**, and restores from that backup only (no point-in-time restore). Data changed since that backup is lost.

1. Find the cluster: `fly mpg list`.
2. Restore from the Fly dashboard: the cluster's Backups page. (Check `fly mpg --help` for a CLI equivalent; the dashboard is the documented path.)
3. If the restore creates a new cluster, point the app at it: `fly mpg attach <new cluster id> -a scit-scat` (which sets `DATABASE_URL` and restarts the app), then detach the old one.
4. Run the smoke check.

For better protection (10 days of backups, point-in-time restore), upgrade the cluster to the Basic plan (about $38/month).

### Rotate secrets

Secrets live only in Fly: `fly secrets list` shows their names (never their values). Setting a secret restarts the app, which briefly disconnects players.

| Secret                                      | How to rotate                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COOKIE_SECRET`                             | `fly secrets set COOKIE_SECRET="$(openssl rand -base64 48)"`. Only signs the short-lived Google sign-in handshake, so the only effect is that anyone mid-sign-in starts again.                                                                                                                                                                                                                                                                  |
| `GOOGLE_CLIENT_SECRET`                      | Google Cloud Console → Credentials → the production client → add a new secret. `fly secrets set GOOGLE_CLIENT_SECRET=…`, check sign-in works, then delete the old one in Google.                                                                                                                                                                                                                                                                |
| `DATABASE_URL`                              | `fly mpg users rotate-password nvwq9oz37gqr3kl1 --username fly-user --yes --json` prints a new password: build `postgres://fly-user:<password, URL-encoded>@direct.nvwq9oz37gqr3kl1.flympg.net:5432/fly-db` and set it with `fly secrets import -a scit-scat` (reads `DATABASE_URL=…` from stdin, so it never lands in your shell history). The old password stops working at once; the app restarts with the new one. Last rotated 2026-12-06. |
| `FLY_API_TOKEN` (GitHub secret for deploys) | **Current token expires 2027-12-06** (named `github-actions-deploy`). `fly tokens create deploy -x 8760h -a scit-scat -n github-actions-deploy \| gh secret set FLY_API_TOKEN` creates a new one and stores it without displaying it; then revoke the old one (`fly tokens list -a scit-scat`, `fly tokens revoke <id>`).                                                                                                                       |

To sign **everyone** out (for example after a suspected session leak), delete all sessions: `fly mpg connect`, then `delete from sessions;`.

## One-time setup (done once, in this order)

Kept as the record of how production was built, and to rebuild it if ever needed.

### 1. Fly CLI

```sh
brew install flyctl
fly auth login
```

### 2. The app, its addresses and certificates

```sh
fly apps create scit-scat
fly ips allocate-v6                # IPv6 address
fly ips allocate-v4 --shared       # shared IPv4 (free; a dedicated one isn't needed)
fly ips list                       # note both addresses for DNS
fly certs add scit-scat.com
fly certs add www.scit-scat.com
```

### 3. DNS at Porkbun

| Type | Host   | Answer                                                 |
| ---- | ------ | ------------------------------------------------------ |
| A    | (apex) | `66.241.124.104` (the shared IPv4 from `fly ips list`) |
| AAAA | (apex) | `2a09:8280:1::240:87fd:0` (the IPv6)                   |
| A    | www    | `66.241.124.104`                                       |
| AAAA | www    | `2a09:8280:1::240:87fd:0`                              |

Delete any parking records Porkbun added for the apex and `www`. Then `fly certs check scit-scat.com` (and `www.…`) until both certificates are issued. `www` redirects to the apex: the server sends every page load to `PUBLIC_URL`.

### 4. Database

```sh
fly mpg create --name scit-scat-db --plan dev-256 -r iad --pg-major-version 17
fly mpg attach <cluster id> -a scit-scat    # sets the DATABASE_URL secret
```

The Developer plan gets the direct connection URL (no pooler), which suits us: one server with a small connection pool.

### 5. Google sign-in for production

In Google Cloud Console (APIs & Services):

1. **Credentials → Create credentials → OAuth client ID → Web application**, named e.g. "Scit Scat production":
   - Authorized JavaScript origin: `https://scit-scat.com`
   - Authorized redirect URI: `https://scit-scat.com/auth/google/callback`

   Copy the client ID **and secret** from the dialog that appears on creation: Google won't show the secret again.

2. **OAuth consent screen:** add `scit-scat.com` as an authorized domain. While the app is in "Testing", only listed test users can sign in; publish it ("In production") so anyone with a Google account can. The app asks only for basic profile and email, which doesn't need Google's review.

### 6. Secrets

```sh
fly secrets set --stage \
  COOKIE_SECRET="$(openssl rand -base64 48)" \
  OWNER_EMAIL="<your Google email>" \
  GOOGLE_CLIENT_ID="<from step 5>" \
  GOOGLE_CLIENT_SECRET="<from step 5>"
```

`--stage` stores them without restarting (the app isn't deployed yet). Type these yourself rather than pasting them anywhere else.

### 7. First deploy

```sh
fly deploy --ha=false     # --ha=false: one Machine, never the default two
fly status                # one Machine, checks passing
node apps/server/src/smoke/smoke-cli.ts https://scit-scat.com
```

Then sign in at https://scit-scat.com with the `OWNER_EMAIL` account.

### 8. Deploys from GitHub

```sh
fly tokens create deploy -x 8760h    # a token that can deploy only this app, for a year
```

In GitHub → Settings → Secrets and variables → Actions, add it as the secret `FLY_API_TOKEN` (the whole output, starting `FlyV1`). From then on, tagged releases deploy (see Deploy, above).
