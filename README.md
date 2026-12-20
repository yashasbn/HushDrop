# HushDrop

A browser-encrypted, one-time secret-sharing app in development. **Use fake
credentials only. HushDrop is not approved for enterprise credentials.**

Milestone 1 includes a landing page, PostgreSQL schema and migration, and CI.
There is no secret input, sharing API, or reveal flow yet. See the
[product and security design](./docs/design.md) for what comes next.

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

Milestone 1 local verification: lint, type checking, the landing-page unit
test, a production build, and all four PostgreSQL 17 integration tests passed.
The production landing page also returned all four configured baseline
security headers. This does not verify the future secret-sharing flow.

## Vercel

The current landing page can be deployed as a Next.js project on Vercel Hobby
for a personal, non-commercial demo. It needs no environment variables. No
Vercel deployment has been verified yet.

For the future vault, configure server-only, environment-specific PostgreSQL
and rate-limiter credentials. Run migrations separately, not on every build or
request. Isolate preview deployments from production data. Hobby
[runs cron jobs no more than once a day](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing);
claims must enforce expiration independently of cleanup. No cron endpoint or
schedule is enabled yet.

## Links and passphrases

The planned design stores a unique random identifier with ciphertext, not the
full URL, fragment key, or any plaintext fingerprint for deduplication. Creating
two shares for the same text creates two independent links. The database primary
key rejects a duplicate ID; creation will retry with a fresh ID rather than
overwriting an existing drop.

A complete, active link is a bearer credential. A separate recipient passphrase
is deferred; the MVP will not prompt for one or offer a password-style UI gate.
