# HushDrop

A browser-encrypted, one-time secret-sharing app in development. **Use fake
credentials only. HushDrop is not approved for enterprise credentials.**

The landing page and experimental creation, claim and revocation APIs are
implemented. There is **no secret input, reveal, or revocation UI yet**, and
generated demo links cannot be opened in a browser. The demo APIs are disabled
in production.
See the [product and security design](./docs/design.md) for what comes next.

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

To exercise the incomplete APIs in a **local development server only**,
start and migrate a disposable database, then set:

```sh
docker compose up -d --wait postgres
export DATABASE_URL='postgresql://hushdrop:local-development-only@127.0.0.1:54329/hushdrop'
npm run db:migrate
export HUSHDROP_DEMO_CREATE=true
export HUSHDROP_PUBLIC_ORIGIN=http://127.0.0.1:3000
npm run dev -- --hostname 127.0.0.1
```

The origin must exactly match the browser's local origin. Binding the development
server to loopback is essential: the origin check alone does not authenticate
non-browser clients. The client
[`createSecret`](./src/lib/create-secret.ts) function encrypts locally and
submits only ciphertext and metadata. No UI invokes it yet. Creation is
limited globally to 30 requests per minute using PostgreSQL; claim and revoke
each have a shared limit of 200 requests per minute. One user can exhaust
these shared limits. The APIs can claim a drop once or revoke it using its
separate capability. If a claim response is lost, the drop remains consumed and
cannot be recovered. Only fake data should be used; automated cleanup is not
implemented and expired ciphertext remains in the database. The `test:db`
integration suite exercises these paths without requiring the flag.

## Vercel

The current landing page can be deployed as a Next.js project on Vercel Hobby
for a personal, non-commercial demo. It needs no environment variables. Demo
creation, claiming, and revocation are forcibly disabled in production,
including Vercel builds. No Vercel
deployment has been verified yet.

For the future vault, configure server-only, environment-specific PostgreSQL
and rate-limiter credentials. Run migrations separately, not on every build or
request. Isolate preview deployments from production data. Hobby
[runs cron jobs no more than once a day](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing);
claims must enforce expiration independently of cleanup. No cron endpoint or
schedule is enabled yet.

## Links and passphrases

The creation API stores a unique random identifier with ciphertext, not the
full URL, fragment key, or any plaintext fingerprint for deduplication. Creating
two shares for the same text creates two independent links. The database primary
key rejects a duplicate ID; creation will retry with a fresh ID rather than
overwriting an existing drop.

A complete, active link is a bearer credential. A separate recipient passphrase
is deferred; the MVP will not prompt for one or offer a password-style UI gate.
