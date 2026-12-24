# HushDrop architecture

This describes the implemented **local demo**, not a verified production
deployment. Production sharing is off by default; an experimental opt-in is
implemented. Use fake credentials only; HushDrop is not approved for enterprise
credentials.

## Components and trust boundaries

```mermaid
flowchart LR
    subgraph sender["Sender browser"]
        UI["Sender UI"]
        Encrypt["Web Crypto encryption"]
        UI --> Encrypt
    end

    subgraph server["Local Next.js server"]
        Pages["Pages and security headers"]
        API["Create, claim and revoke APIs"]
        Gate["Demo gate, origin checks and rate limits"]
        Cleanup["Authenticated cleanup API"]
        API --> Gate
    end

    subgraph storage["PostgreSQL"]
        Secrets[("Encrypted secrets and metadata")]
        Limits[("Rate-limit buckets")]
    end

    Channel["User-selected sharing channel"]
    Recipient["Recipient browser"]

    UI -->|"Request page"| Pages
    Encrypt -->|"Ciphertext, IV, expiry and revoke verifier"| API
    Gate --> Secrets
    Gate --> Limits
    Cleanup -->|"Clear expired payloads; delete old metadata"| Secrets
    Cleanup -->|"Delete stale client buckets"| Limits
    UI -->|"Share link with fragment key"| Channel
    Channel --> Recipient
    Recipient -->|"Request page; fragment stays in browser"| Pages
    Recipient -->|"Explicit claim; no key"| API
    API -->|"Ciphertext and IV after claim"| Recipient
```

- The sender generates a separate encryption key and revocation token.
  PostgreSQL stores ciphertext and a revocation verifier, not the plaintext,
  encryption key or complete share URL. The original revocation token is sent
  to the server only when the sender requests revocation.
- The complete link is a bearer credential: anyone with it can try to claim
  the message first. The key is in the URL fragment and is not included in
  the HTTP request. The recipient page removes it from the address bar after
  loading, where feasible.
- Demo mutations require an explicit opt-in and a matching local origin.
  Their PostgreSQL rate-limit buckets are shared across clients, not
  production-grade per-client limits.
- The production mutation APIs use a separate per-client limiter, gated by an
  explicit opt-in and HTTPS origin. It rejects preview, development and custom
  environments but is not verified on Vercel. Separate databases and
  credentials are still needed for environment isolation.

## Create and reveal

```mermaid
sequenceDiagram
    participant S as Sender browser
    participant A as Next.js API
    participant D as PostgreSQL
    participant R as Recipient browser

    S->>S: Encrypt message and generate revoke capability
    S->>A: POST ciphertext, IV, TTL and revoke verifier
    A->>D: Store encrypted payload under a random ID
    D-->>A: ID and expiry
    A-->>S: ID and expiry
    S->>S: Build link with key in fragment
    S-->>R: Share complete link
    R->>A: GET recipient page without fragment
    A-->>R: Page; no claim
    R->>R: Read and remove fragment
    R->>A: POST claim after explicit Reveal
    A->>D: Lock row, check eligibility, clear payload and commit
    D-->>A: Claim transaction completes
    A-->>R: Ciphertext, IV and version
    R->>R: Decrypt and display in memory
```

Only one claim can succeed. If its response is lost after the database commits,
the message remains consumed and cannot be recovered. An incorrect but
well-formed key can also consume the message without decrypting it.

## Revocation and expiry

```mermaid
stateDiagram-v2
    [*] --> Active: Create
    Active --> Consumed: Successful claim
    Active --> Revoked: Valid revoke token
    Active --> Expired: Authenticated cleanup
```

Claim and revoke compete for the same database row. Both reject an expired
drop even if cleanup has not run. The authenticated cleanup endpoint clears
expired ciphertext and deletes terminal metadata seven days after claim,
revocation or expiry. No automatic schedule is enabled, so expired rows can
remain active with ciphertext until cleanup is invoked. Backups and WAL may
retain encrypted data beyond cleanup. Cleanup also removes per-client limiter
buckets whose last minute window started at least one day ago, but does not
run automatically.

## Code map

| Area | Implementation |
|---|---|
| Sender and recipient UI | [sender](../../src/app/sender.tsx), [recipient](../../src/app/s/%5Bid%5D/recipient.tsx) |
| Browser encryption and link creation | [crypto](../../src/lib/crypto.ts), [create-secret](../../src/lib/create-secret.ts) |
| API and rate-limit safeguards | [create](../../src/app/api/secrets/route.ts), [claim](../../src/app/api/secrets/%5Bid%5D/claim/route.ts), [revoke](../../src/app/api/secrets/%5Bid%5D/revoke/route.ts), [cleanup](../../src/app/api/internal/cleanup/route.ts), [demo-api](../../src/lib/demo-api.ts), [rate-limit foundation](../../src/lib/rate-limit.ts) |
| Storage and page headers | [database schema](../../src/db/schema.ts), [database connection](../../src/db/connection.ts), [app role](../../scripts/app-role.sql), [proxy](../../src/proxy.ts) |

## Planned, not deployed

The landing page is deployed on Vercel with sharing off. The Neon production
database is prepared, with verified TLS, a least-privilege app role and
functions in the same region, but not yet connected. A cleanup schedule and
verification of production sharing remain to be implemented or verified. See the
[product and security design](../design.md) for requirements and trust limits.
