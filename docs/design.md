# HushDrop product and security design

This is the intended design. The static landing page, schema, tests, browser
encryption module and locally gated creation, claim and revoke APIs are
implemented. There is no secret-entry or recipient UI or cleanup yet. All demo
APIs are disabled in production and demo links cannot be opened in a browser.

## Product requirements

- **Sender:** Enter up to 10 KiB of UTF-8 text without trimming it, with an
  optional encrypted label inside the same byte budget. Choose 5, 10 (default),
  30 or 60 minutes, or 24 hours. Create one link, copy it or explicitly open
  Teams sharing, and keep a separate revocation capability. A second creation
  is independent, even when the plaintext is identical.
- **Recipient:** See a generic landing page, deliberately click Reveal, then
  read or explicitly copy the text. Do not persist the key or plaintext during
  normal application operation. Warn that copies and screenshots cannot be
  prevented. A failed reveal is not evidence that someone intercepted the link.
- **Previews and races:** GET and HEAD never consume. Of 100 simultaneous valid
  claims for one active drop, exactly one receives ciphertext. If the response
  is lost after commit, the drop stays consumed; the UI explains that a retry
  cannot recover it.
- **Non-functional:** Support 320 px layouts, keyboard and screen-reader access,
  explicit loading/error states, bounded requests, and local setup without paid
  services. No plaintext, key, full URL or capability in app logs or telemetry.
- **Excluded:** Accounts, recipient verification, separate passphrases,
  multi-view links, automatic Teams sending, recovery, native chat overlays,
  production credential use and guaranteed deletion from all storage.

## Architecture and trust boundaries

```mermaid
flowchart LR
    S["Sender browser"] -->|"TLS: ciphertext and metadata"| A["Vercel Next.js API"]
    S -->|"Bearer link: ID and fragment key"| T["Chat / sharing channel"]
    T --> R["Recipient browser"]
    R -->|"TLS: ID; explicit claim"| A
    A -->|"Transactional storage"| P["Managed PostgreSQL"]
    A -->|"Atomic global creation limit"| P
    C["Authenticated daily scheduler"] --> A
```

The endpoints and browsers are separate trust boundaries. Trust the serving
deployment and endpoint software; do not trust the sharing channel with
plaintext, logs with capability URLs, or storage with encryption keys.

```mermaid
sequenceDiagram
    participant S as Sender browser
    participant R as Recipient browser
    participant A as API
    participant D as PostgreSQL
    S->>S: Generate key, IV and independent revoke capability; encrypt
    S->>A: POST ciphertext, IV, version, TTL, revocation verifier
    A->>D: Insert under new random ID
    A-->>S: ID and expiry
    S-->>R: Share URL with fragment key
    R->>A: GET landing page (no fragment, no claim)
    alt Recipient clicks Reveal
        R->>A: POST claim for ID
        A->>D: Lock eligible row; burn payload; commit
        D-->>A: Winning claim's ciphertext and IV
        A-->>R: Encrypted response
        R->>R: Authenticated decryption in memory
    else Sender revokes first
        S->>A: POST revoke with separate capability
        A->>D: Conditionally revoke and clear payload
        A-->>S: Generic result
    end
```

### Protocol and schema

Version 1 uses Web Crypto AES-256-GCM with a fresh random 32-byte key and
12-byte IV for each message and a 128-bit tag. Use UTF-8 for text and unpadded,
canonical base64url for wire values; ciphertext includes the authentication
tag. Maximum encoded plaintext before encryption is 10,240 bytes. Reject
unknown versions and malformed encodings. Generate a separate random 32-byte
revocation capability in the browser; send its SHA-256 verifier on creation,
then send the original capability only on an explicit revoke request over TLS.
Do not treat the verifier as authorization to revoke.

Generate IDs from 16 random bytes, with a unique primary key and bounded
collision retries. Assemble `/s/<id>#k=<key>` in the browser. The landing page
reads and removes the fragment from the address bar where feasible, retaining
the key only in memory. GET and HEAD do not decrypt or claim. Do not log full
URLs; chat and extensions may retain them even when the app does not.

The [Drizzle schema](../src/db/schema.ts) and [migration](../drizzle/) constrain
IDs, IV/ciphertext sizes, verifiers and state consistency. Claim must acquire
the row lock and check active status and expiry before releasing old payload
bytes; clear ciphertext and IV in the same transaction and return the response
only after commit. Never use an unlocked read-then-update. Revoke competes for
the same row; expiry is enforced even if cleanup has not run. Proposed cleanup:
clear expired payloads daily and delete terminal metadata after seven days.
WAL and backups may retain encrypted records beyond SQL cleanup.

### Page map and proposed API

| Route | Behavior |
|---|---|
| `/` | Sender UI; currently a static introduction |
| `GET/HEAD /s/:id` | Generic landing page; no claim or persistence |
| `POST /api/secrets` | Local demo only: strict JSON `ciphertext`, `iv`, `version`, `ttlSeconds`, `revokeVerifier`; `201` with `id`, `expiresAt` |
| `POST /api/secrets/:id/claim` | Local demo only: no key or plaintext; `200` with `ciphertext`, `iv`, `version` only once |
| `POST /api/secrets/:id/revoke` | Local demo only: JSON `revokeToken`; `204` on success |
| `GET /api/internal/cleanup` | Vercel scheduler only, authenticated with server-side `CRON_SECRET` |

Omit a public status endpoint until there is a concrete need; it can leak
existence. Use generic `404` for unavailable claims and failed revocations,
`400`/`413` for invalid/oversized requests, `403` for disallowed origins, and
`429` for throttling. Bound streaming body reads, validate same-origin browser
mutations, and fail closed on rate-limiter failures.
The demo APIs use atomic PostgreSQL buckets shared across all clients: 30 valid
creation attempts and 200 claim or revoke attempts per endpoint per minute.
They store no IP addresses; a shared bucket allows one user to prevent others
using that endpoint. These are not a substitute for the distributed,
abuse-resistant production limits planned for later milestones.

## STRIDE review

| Risk | Mitigation or residual risk |
|---|---|
| Spoofing: stolen link or revocation capability | Random separate capabilities, short expiry, explicit revoke; no recipient binding in MVP |
| Tampering: modified payload or database state | Authenticated encryption; database constraints; restricted deployment and database roles |
| Repudiation: ambiguous claim outcome | No claim receipts or identity logging; aggregate telemetry; operation failures are not proof of interception |
| Information disclosure: SQL dumps, caches, logs, malicious scripts | Browser-only keys, ciphertext storage, no-store, no third-party scripts, minimized logs and strict CSP |
| Denial of service: flood, oversized bodies, early claims | Distributed limits, quotas and body caps; a full-link holder can still consume a drop |
| Elevation of privilege: cross-origin requests, scheduler or deploy compromise | Same-origin checks, isolated environments, authenticated cron, least privilege and MFA |

Attack tree: **Read a secret** by getting the complete link before claim →
claim first; by compromising an endpoint or deployed JavaScript → read
plaintext or key; or by getting stored ciphertext **and** the matching key →
decrypt offline. A database dump alone should not suffice in the honest-client
design. Malicious extensions, recipient screenshots, copied values and
compromised deployments remain out of scope for that assurance.

Foundation headers deny framing, MIME sniffing and referrer disclosure. Before
adding secret entry or reveal, verify HSTS on the deployed HTTPS origin,
`Cache-Control: no-store` on sensitive HTML/API responses, and a Next.js-compatible
nonce-based CSP (`default-src 'none'`, same-origin connections, nonce-authorized
scripts, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'self'`).
Verify necessary asset/style directives in a production build; do not enable
third-party scripts to work around CSP. Avoid prefetch and browser persistence
of secret material. Check hosting request logging and CDN behavior separately.

## Delivery and test matrix

| Milestone | Dependency and definition of done |
|---|---|
| 1. Foundation | Build, lint, typecheck, unit test, apply the migration to PostgreSQL 17, and test lifecycle and uniqueness constraints in CI |
| 2. Create | Browser protocol, client link assembly and local-only endpoint implemented; round-trip empty, multiline, Unicode and 10 KiB; check fresh key/IV, authenticated rejection, and no plaintext/key in captured requests. Sender UI and production controls remain pending |
| 3. Claim/revoke | Local demo APIs and PostgreSQL tests for concurrent claims, replay, expiry and revoke races; recipient UI, preview and browser network-loss tests remain pending |
| 4. Sharing/hardening | After 3: verify Teams support against current Microsoft docs; check 320 px and accessibility, origin rules, response headers, rate limits, cleanup, and absence of persisted secret data |
| 5. Release review | After 4: dependency and secret scanning, security and privacy review, load tests and deployed smoke tests; fake-credential demo only until reviewed |

CI checks runtime dependency advisories. The full audit also covers development
tools and currently flags the esbuild dependency chain from `drizzle-kit`; do
not expose development tooling to the network. A passing build is not a
security review.
