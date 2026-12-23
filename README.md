# HushDrop

A browser-encrypted, one-time secret-sharing app in development. **Use fake
credentials only. HushDrop is not approved for enterprise credentials.**

The local demo supports browser encryption, expiring links, one-time reveal
and sender revocation. Sharing is **off by default**, including in production.
See the [architecture diagrams](./docs/architecture/README.md) and
[product and security design](./docs/design.md) for details and what comes next.

## Run locally

Use Node.js 22 (22.12 or later) and npm. The landing page does not need a database.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). To verify the schema, use the
local PostgreSQL 17 service with its disposable development-only credentials:

```sh
docker compose up -d --wait postgres
export DATABASE_URL='postgresql://hushdrop:local-development-only@127.0.0.1:54329/hushdrop'
npm run db:migrate
npm run test:db
docker compose stop postgres
```

An existing **disposable** PostgreSQL 17 database also works. Do not point the
integration tests at a deployed database. For other checks:

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm audit --omit=dev
```

## Try the local demo

To try sending and revealing a fake message on **one device**,
start and migrate a disposable database, then set:

```sh
docker compose up -d --wait postgres
export DATABASE_URL='postgresql://hushdrop:local-development-only@127.0.0.1:54329/hushdrop'
npm run db:migrate
export HUSHDROP_DEMO_CREATE=true
export HUSHDROP_PUBLIC_ORIGIN=http://127.0.0.1:3000
npm run dev -- --hostname 127.0.0.1
```

1. Open [127.0.0.1:3000](http://127.0.0.1:3000), enter a test message, choose
   an expiry (default: 10 minutes), and select **Create link**.
2. Select **Copy link** and open it in another tab on the same device. Keep
   the sender tab open: closing, reloading or starting over loses the ability
   to revoke. To cancel a link before reveal, use **Revoke link** there.
3. Opening the link does not claim it. The recipient page removes the fragment
   key from the address bar after loading. If you refresh before revealing,
   reopen the original full link. Select **Reveal** to claim and decrypt once.
4. If copying is unavailable, choose **Select message** and use your usual
   keyboard copy shortcut. **Clear message** removes the displayed text, not
   copies or screenshots.
   Even if the connection drops after a claim, the message cannot be recovered.

After creating, revealing, clearing, or revoking a link, keyboard focus moves
to the new result or back to the message field when it remains in the sharing
card. Loading and error states also provide status messages. Copy feedback uses
a persistent status region that updates on each attempt; the message-size
warning uses a persistent alert. A full accessibility review, including
screen-reader testing, is still pending.

The configured origin must exactly match the browser's local origin. Binding the development
server to loopback is essential: the origin check alone does not authenticate
non-browser clients. The [sender](./src/app/sender.tsx) encrypts locally and
submits only ciphertext and metadata. Creation is
limited globally to 30 requests per minute using PostgreSQL; claim and revoke
each have a shared limit of 200 requests per minute. One user can exhaust
these shared limits. Only fake data should be used. Expired ciphertext remains
in the database until the authenticated cleanup endpoint is invoked; no
automatic schedule is enabled. The `test:db` integration suite exercises these
paths without requiring the flag.

To run the Chromium tests, stop any running dev server for this checkout.
Keep `DATABASE_URL` pointing to the migrated disposable database. Playwright
starts its own loopback demo on port 3315 and uses fake messages.

```sh
npx playwright install --only-shell chromium
npm run test:e2e
```

## Check the production build locally

With Chromium installed, run:

```sh
npm run build
npm run test:production
```

Playwright starts the built app on `127.0.0.1:3316` without a working database.
It checks page headers and fresh CSP nonces, fragment removal without a claim,
and that the local demo flag cannot enable sharing in production. CI runs these
checks after the build. They do not verify HTTPS enforcement or Vercel's CDN;
[run them against the deployment](#first-deployment-landing-page-only) for that.

## Vercel

### First deployment: landing page only

Use [Vercel Hobby](https://vercel.com/docs/plans/hobby) only for a personal,
non-commercial demo within its usage limits. **The first deployment of a new
project [uses Production settings](https://vercel.com/docs/deployments/environments#first-deployment),
even from a feature branch.**

1. After CI passes and the PR is merged, [import the GitHub repository](https://vercel.com/new)
   from `main`. Use the repository root, the Next.js preset and the default
   install, build and output settings. The [Node.js version](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
   in `package.json` selects Node 22, matching CI.
2. Leave all HushDrop settings unset in Production and Preview. Check for
   inherited variables too. Do not connect a database, add a cron job, or run
   migrations. CI builds the app without `DATABASE_URL`.
3. With sharing still off, run the production smoke tests against the HTTPS
   origin, without a trailing slash:

   ```sh
   HUSHDROP_SMOKE_URL=https://<project>.vercel.app npm run test:production
   ```

   They check both pages for `no-store`, no CDN cache hit, HSTS,
   `Referrer-Policy: no-referrer` and a fresh CSP nonce on every request. They
   confirm the home page says **Sharing disabled** with no message field, that
   `/s/AAAAAAAAAAAAAAAAAAAAAA#k=…` loses its fragment with no **Reveal** button
   or claim request, and that the sharing APIs return `503`. Use them only
   while sharing is off. If a check fails, stop and review the deployment
   settings.

The landing page is live at <https://hushdrop-flame.vercel.app> with sharing
off. On 23 December 2026 these checks passed there for commit `6dfd47e`, and
HTTP redirected to HTTPS. Vercel request logging has not been reviewed.

[Git integration](https://vercel.com/docs/git/vercel-for-github) normally deploys
later merges to `main` to Production and creates previews for other branches.
Keep sharing off until the deployment and outstanding security requirements
are reviewed.

### Production database (Neon)

The production database will be [Neon Free](https://neon.com/docs/introduction/plans)
PostgreSQL in AWS Asia Pacific (Singapore). [`vercel.json`](./vercel.json) runs
Vercel Functions in `sin1` (Singapore) next to it, because each claim makes
several database round trips. Connecting the database does not enable sharing.

Connections to any host other than `localhost`, `127.0.0.1` or `[::1]` always
verify the server certificate and hostname, whatever the URL's `sslmode` says;
migrations do the same. The app connects as `hushdrop_app`, which can only
read and write rows in `secrets` and `rate_limits`. Only the owner role runs
migrations.

1. Create the project at [console.neon.tech](https://console.neon.tech), not
   through the Vercel Marketplace, which also adds database URLs to Preview
   deployments. Choose Postgres 17 and **AWS Asia Pacific (Singapore)**. The
   region cannot be changed later.
2. Under **Settings → Postgres**, set the
   [history window](https://neon.com/docs/postgres/backup-restore/history-window)
   to 0. Otherwise Neon keeps up to 6 hours of change history, including
   ciphertext that claims and cleanup removed. A zero window also disables
   instant restore: lost drops cannot be recovered, only recreated.
3. From a trusted checkout, migrate using the **direct** (not pooled) URL
   for `neondb_owner`. Keep `channel_binding=require`. In Bash or Zsh, paste
   the URL at the hidden prompt. Do not save it in Vercel or run tests with it.

   ```sh
   (
     printf 'Direct owner URL: '
     IFS= read -rs OWNER_URL || exit 1
     printf '\n'
     DATABASE_URL="$OWNER_URL" npm run db:migrate
   )
   ```

   After migration succeeds, run [`scripts/app-role.sql`](./scripts/app-role.sql)
   with `psql` 16 or later. Replace `<direct-host>` with only the hostname
   from the same URL. Enter the owner password at the prompt, not on the
   command line. Adjust the default database and owner names if needed.

   ```sh
   psql -X -W -v ON_ERROR_STOP=1 -1 -f scripts/app-role.sql \
     'postgresql://neondb_owner@<direct-host>/neondb?sslmode=verify-full&sslrootcert=system&channel_binding=require'
   ```

   Run both commands again after schema changes. Grant access to new tables
   explicitly only if needed. The script does not reset an existing login.
4. On first setup, the script creates `hushdrop_app` with login disabled.
   Do not create it in the Console: that grants `neon_superuser`. Follow
   [Neon's restricted role procedure](https://neon.com/docs/manage/roles#create-a-restricted-role-without-exposing-its-password):
   under **Postgres database → Roles**, **Reset password** for `hushdrop_app`
   and save the generated password securely. After the reset completes, run
   `ALTER ROLE hushdrop_app LOGIN;` as the owner in the Neon SQL Editor.
   Copy the **pooled** URL for `hushdrop_app` (host contains `-pooler`),
   change `sslmode=require` to `sslmode=verify-full` and keep
   `channel_binding=require`.
5. In Vercel, under **Settings → Environment Variables**, add these for
   **Production only**, marked **Sensitive**:
   - `DATABASE_URL`: the pooled `hushdrop_app` URL from step 4.
   - `CRON_SECRET`: the output of `openssl rand -hex 32`.

   Leave `HUSHDROP_PRODUCTION_SHARING` and the other sharing settings unset,
   then redeploy Production.
6. Check that the deployment reaches the database, pasting the same secret at
   the hidden prompt. Expect `204`:

   ```sh
   (
     printf 'Cleanup secret: '
     IFS= read -rs CRON_SECRET || exit 1
     printf '\n'
     printf 'Authorization: Bearer %s\n' "$CRON_SECRET" |
       curl -sS -o /dev/null -w '%{http_code}\n' -H @- https://hushdrop-flame.vercel.app/api/internal/cleanup
   )
   ```

   Then rerun the deployed smoke tests: sharing must still be off.

### Database cleanup

Hobby [runs cron jobs no more than once a day](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing);
claims enforce expiration independently of cleanup. No cron schedule is enabled.

The authenticated `GET /api/internal/cleanup` endpoint clears expired ciphertext
and deletes metadata for records claimed, revoked or expired at least seven days ago.
Set a unique, randomly generated `CRON_SECRET` of 32-256 printable non-space
ASCII characters as a server-only environment variable; requests must send it
as `Authorization: Bearer <CRON_SECRET>`. Do not log or commit this value.
The endpoint also requires `DATABASE_URL` and works independently of the
local-demo sharing flag. It returns `204` on success and `503` on configuration
or database failure. Until a scheduler is configured, cleanup must be invoked
manually. Cleanup also removes per-client rate-limit buckets whose last minute
window started at least one day ago. Database backups and WAL may retain
encrypted data and bucket metadata beyond cleanup.

### Experimental production sharing

The sharing APIs use a PostgreSQL per-client limiter in production; the local
demo still uses its shared limits. Production sharing requires the explicit
server-only setting `HUSHDROP_PRODUCTION_SHARING=true`, a canonical HTTPS
`HUSHDROP_PUBLIC_ORIGIN`, and `DATABASE_URL`, in addition to the limiter
configuration below. Requests require the exact configured Origin. Missing
configuration, client identity, or database access causes mutations to fail
closed. The browser must use the configured origin: deployment aliases will
not pass the origin check. This path is experimental and has **not** been
verified on Vercel. Do not enable it for real credentials.

The limiter is designed only for requests directly served by Vercel production,
using its [`x-vercel-forwarded-for` header](https://vercel.com/docs/headers/request-headers).
It requires `NODE_ENV=production`, `VERCEL=1`, `VERCEL_ENV=production`, and
`VERCEL_TARGET_ENV=production`; preview, development, custom, and missing
environment values are rejected. Enable access to
[Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)
for a future deployment. This check does not replace separate databases and
credentials for each environment.
It requires a separate server-only `RATE_LIMIT_SECRET`: 32 random bytes encoded
as unpadded base64url, unique per environment. It stores a keyed pseudonym
instead of the IP address. Key rotation resets existing limits; old buckets
remain until cleanup runs. These pseudonyms are still potentially personal
data, and backups can retain them. Shared public IPs share a bucket, while
changing IP addresses can evade a per-IP limit. The current proposed per-minute
limits are 30 creates and 200 each for claims and revocations per IP; they
require production load and abuse testing. An additional edge-level defense
and database quota monitoring are needed because the limiter itself uses
database resources. Invalid requests rejected before the limiter do not count
toward its limits. No automatic cleanup schedule is enabled.

## Links and passphrases

The creation API stores a unique random identifier with ciphertext, not the
full URL, fragment key, or any plaintext fingerprint for deduplication. Creating
two shares for the same text creates two independent links. The database primary
key rejects a duplicate ID; creation will retry with a fresh ID rather than
overwriting an existing drop.

A complete, active link is a bearer credential. A separate recipient passphrase
is deferred; the MVP will not prompt for one or offer a password-style UI gate.
