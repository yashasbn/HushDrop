# HushDrop: Burn-After-Reading Secret Sharing

**One-line description:** A Vercel-hosted, browser-encrypted temporary vault for sharing passwords and API tokens through one-time links without putting the secret itself in chat.

**Portfolio pitch:** Build a security-first web application that encrypts credentials in the sender's browser, stores only ciphertext, and lets an intended recipient explicitly claim a short-lived secret once. It integrates with Teams through a share action, but reveals secrets only on HushDrop, not inside a native Teams message.

**Important usage boundary:** Develop and demonstrate with fake credentials. Do not use HushDrop for Maersk or other employer production secrets without formal organizational security review and approval. It is not a substitute for an approved secrets manager.

---

# MASTER BUILD PROMPT FOR AN AI CODING ASSISTANT

You are acting as a principal application-security engineer, cryptography-aware full-stack architect, senior TypeScript developer, and independent security reviewer. Build **HushDrop**, a polished, accessible, mobile-first, one-time encrypted secret-sharing web app. The deployment target is **Vercel**. Do not build a password manager, chatbot, or an LLM-powered system. The primary deliverable is a secure and testable product, not a mockup.

## 1. Problem and user stories

People sometimes need to transmit a credential to one recipient but should not paste plaintext into persistent Teams, email, or chat history. HushDrop creates a short-lived, encrypted link that can be shared through chat. The recipient opens the HushDrop site and deliberately reveals the secret. The backend enforces a single successful claim, after which the secret is inaccessible via the application.

**Story A: Sender** enters `password1234` as a **demo-only** value, chooses 10-minute expiration, generates a link, and opens Teams sharing with the link but no plaintext. Sender can revoke the link before it is claimed.

**Story B: Recipient** opens the link, sees an explanatory landing page, clicks **Reveal secret**, and sees the decrypted value once. Refreshing or reopening the link cannot claim it again.

**Story C: Link-preview bot** visits the URL using GET/HEAD, but does not consume the secret. Only a deliberate POST claim can consume it.

**Story D: Two claimants** race to claim the same secret. Exactly one server-side claim succeeds.

**Story E: Network failure** happens after the claim commits but before the browser receives the ciphertext. The secret is still consumed. Show an honest error; do not silently re-enable it.

## 2. Threat model and non-goals

Document assets, trust boundaries, attackers, and residual risks. Defend against database theft, guessing IDs, opportunistic link scanning, accidental chat exposure of plaintext, concurrent claims, replay, expired-link reuse, request flooding, XSS, CSRF, compromised dependencies, accidental logs, caching, and misconfigured storage.

Do **not** claim absolute zero knowledge or guaranteed deletion from all storage. A compromised deployment serving malicious JavaScript can steal plaintext or keys; a recipient can copy or screenshot a revealed secret; anyone holding a full bearer link can potentially decrypt it; database backups/WAL may retain ciphertext after application deletion. An authenticated recipient option reduces stolen-link risk but does not eliminate malicious-client risk.

Security promise, carefully worded: **In the intended honest-client design, plaintext and the encryption key never reach HushDrop's backend. The backend stores only ciphertext and non-secret metadata. A successful claim consumes the stored secret once.** Validate these properties with tests and review.

## 3. MVP product requirements

### Sender page
- Textarea for secret, optional label stored **only locally or encrypted with the secret**; never store a descriptive secret name in cleartext metadata by default.
- Character/byte counter; max plaintext size 10 KiB; trim nothing automatically.
- Expiry selector: 5, 10, 30, 60 minutes, or 24 hours; default 10 minutes.
- MVP maximum claims fixed to **one**; do not expose a misleading multi-view option.
- Create button with loading/error state, accessible labels and keyboard support.
- Browser generates a random 256-bit key and unique 96-bit IV per secret; encrypt using Web Crypto AES-256-GCM.
- Upload ciphertext, IV, protocol version, and TTL only. Do not send the key, plaintext, or entire sharing URL to server.
- Display generated link and copy/share buttons; a sender-side random revocation capability must be generated and stored separately from the decryption key.
- Provide a **Share to Teams** action using a supported Teams share/deep-link mechanism after checking current Microsoft documentation. Do not claim automatic sending or native Teams chat overlay. Include copy-link fallback for WhatsApp/Slack/email.
- Warn that the entire URL is sensitive; a Teams link is not automatically private or recipient-bound.

### Recipient page
- GET `/s/[id]` only renders a landing page, never claims or decrypts.
- No secret content in HTML source, server-rendered props, Open Graph metadata, logs, or analytics.
- User clicks **Reveal secret**. Browser POSTs a claim request using only the identifier and any required access proof, never the fragment key.
- Server atomically claims and returns ciphertext once. Browser uses the URL fragment key to decrypt locally.
- Display secret with copy control and visible warning that copying or screenshots cannot be prevented.
- If missing fragment key, expired, revoked, or consumed: show a generic, safe, accessible message.
- Strip sensitive fragment from visible browser history where feasible after loading it into ephemeral memory, without persisting the key.
- Do not automatically store plaintext in localStorage, sessionStorage, IndexedDB, cookies, telemetry, or clipboard.

### Sender revocation
- Generate a separate cryptographically random revocation token, not derived from the decryption key.
- Store only a keyed digest or securely hashed verifier server-side, and expose revocation capability to sender via a separate URL/control.
- Atomic revoke only while active; revocation makes subsequent claims fail.
- If sender loses revocation capability, no account recovery in MVP.

### Lifecycle
- Server checks TTL on every claim. Expired/claimed/revoked content must be inaccessible immediately through the API.
- Delete ciphertext in the claim transaction for strict burn-once behavior; retain minimal non-sensitive status metadata if necessary.
- Schedule deletion of expired ciphertext and define retention of metadata. Explain backup and WAL limitations.
- Enforce short TTL and size limits on the server regardless of UI values.

## 4. Recommended architecture

- **Frontend and API:** Next.js App Router, TypeScript, React, Tailwind CSS, hosted on Vercel.
- **Cryptography:** browser `crypto.getRandomValues` and `crypto.subtle` AES-GCM; no homegrown cipher. Use authenticated encryption and unique IVs.
- **Database:** managed PostgreSQL (e.g. Neon) with Drizzle ORM and SQL migrations. Keep database credentials only in Vercel server-side environment variables.
- **Rate limiting:** Upstash Redis or equivalent distributed rate limiter, with careful privacy-aware IP handling.
- **Testing:** Vitest, Playwright, PostgreSQL integration tests, k6 for concurrency/load, OWASP ZAP, Semgrep, dependency/secret scanning.
- **Monitoring:** privacy-preserving counts of created/claimed/expired/revoked secrets, errors and latency; no raw request bodies, URL fragments, tokens, ciphertext or full URLs in logs.
- **CI/CD:** GitHub Actions for typecheck, lint, tests, SAST, dependency audit, build, migrations verification, and controlled production deploy.

### Data flow
1. Browser creates random key and IV, encrypts plaintext with AES-GCM.
2. Browser POSTs ciphertext and metadata to `/api/secrets`; server validates size/TTL and inserts an active record.
3. Server returns opaque random ID; browser assembles `https://<host>/s/<id>#k=<base64url-key>` entirely client-side.
4. Teams share action sends only the link and optional non-sensitive message.
5. Recipient GETs landing page. No claim occurs.
6. Recipient clicks Reveal. Browser POSTs `/api/secrets/<id>/claim`.
7. PostgreSQL transaction conditionally changes active -> consumed, checks expiry, returns ciphertext to **one** claimant, and removes ciphertext from active storage atomically.
8. Browser decrypts locally with fragment key; never sends key back to backend.

**Do not implement claim as SELECT then UPDATE.** Use a single conditional SQL UPDATE ... RETURNING, or an equivalent properly locked transaction with tested concurrency semantics. If ciphertext must be returned and nulled in the same operation, design the SQL carefully (e.g. CTE with row locking/RETURNING), verify it on the chosen PostgreSQL version, and test 100 concurrent claims.

## 5. Data model

Design and migrate a `secrets` table with:
- `id` opaque random primary key (at least 128 bits of entropy)
- `ciphertext` binary nullable after claim
- `iv` binary nullable after claim
- `crypto_version` integer
- `created_at`, `expires_at`, `claimed_at`, `revoked_at`
- `status` enum active/consumed/revoked/expired (or derive expiry safely)
- `revoke_verifier` stored hashed/keyed
- optional non-sensitive operational fields with documented retention

Add indexes for `expires_at` and active status; define migration and cleanup scripts. Never store plaintext, encryption keys, passphrases, full URLs, or recipient chat identifiers by default. If adding recipient verification later, minimize and protect identity metadata.

## 6. API contracts

- `POST /api/secrets`: accepts versioned encrypted payload, IV and TTL; returns opaque ID and safe expiry. Strict body size/schema validation; CSRF/origin controls as appropriate.
- `GET /api/secrets/:id/status`: returns minimal generic state, without ciphertext or secret-specific metadata leakage. Avoid revealing existence unnecessarily.
- `POST /api/secrets/:id/claim`: atomically consumes eligible secret and returns ciphertext/IV/version exactly once; rate-limited; `Cache-Control: no-store`.
- `POST /api/secrets/:id/revoke`: validates separate revocation capability and atomically invalidates active secret.
- Scheduled cleanup endpoint/job: authenticated scheduler-only execution; deletes expired ciphertext and stale metadata.

Use uniform safe error messages, consistent HTTP status codes, input validation, request-size limits, and security headers. Never accept or echo fragment keys in server APIs.

## 7. Browser and deployment security

- Enforce HTTPS/HSTS, restrictive CSP with no untrusted third-party scripts, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, appropriate frame restrictions, and `Cache-Control: no-store` on sensitive pages and API responses.
- Do not use third-party analytics, session replay, chat widgets, or error capture that could read DOM content on sensitive pages.
- Avoid browser extensions assumptions: explicitly document that malicious extensions or compromised endpoints are out of scope.
- Review Next.js prefetching, server rendering, metadata generation, service workers, CDN caching, and client error boundaries for leakage.
- Ensure Vercel preview deployments and logs cannot leak secrets. Protect deployment permissions with MFA, branch protection and review.
- No client secret or database URL exposed through `NEXT_PUBLIC_*` variables.
- Do not claim security solely because data is encrypted at rest. The ciphertext storage, key transport, and frontend delivery are separate security boundaries.
- Add a documented content-security review and a small, independently auditable cryptographic module.

## 8. Optional V2 features (not MVP)

- Verified recipient using Microsoft Entra ID / OIDC before ciphertext release. Specify tenant restriction, intended-recipient binding, session protection and privacy implications.
- Separate passphrase communicated out-of-band. Use a reviewed password-based key derivation/key-wrapping design (Argon2id with vetted browser library or carefully parameterized Web Crypto PBKDF2) and do not treat a UI password gate as cryptographic protection.
- Sender accounts, secret status receipts, organization-specific policies, optional audit events, secure accessibility improvements.
- Teams app integration only after evaluating Teams platform capabilities and organizational permissions. Never imply a native Teams overlay can be implemented by an ordinary website.
- Do not add AI or automatic secret classification that sends plaintext to third-party services.

## 9. Acceptance criteria and tests

**Cryptography**
- Encryption/decryption round-trip succeeds for Unicode, empty, 10 KiB, and multiline test fixtures.
- Fresh key and IV for each created secret; tampered ciphertext, IV, or wrong key fails authenticated decryption.
- Backend receives no plaintext or key, verified by request instrumentation in test mode.

**One-time semantics**
- 100 concurrent claim requests yield exactly one success and 99 safe failures.
- GET/HEAD requests and Teams-style preview crawlers do not consume a secret.
- Replay, expired, and revoked claims fail.
- Simulated network loss after successful claim does not permit retry; UI explains limitation.

**Security**
- No secret in HTML source, metadata, analytics, server logs, database dump, or browser persistent storage.
- Rate limits and maximum body sizes enforced; malformed IDs, oversized payloads, invalid IVs, and invalid TTLs rejected.
- CSP/XSS tests, CSRF/origin review, dependency scanning, secret scanning and privacy review pass.
- A database backup may retain encrypted records; documentation never claims immediate erasure from backups.

**Product**
- Responsive at 320 px width, accessible keyboard and screen-reader flow, helpful error states.
- Copy link and Teams share action work with documented browser/platform fallbacks.
- A new developer can run locally with documented commands, dummy secrets, and no paid service.

## 10. Milestones and delivery sequence

**Week 1: Foundation and threat model**
- Architecture decision records, security assumptions, repo scaffold, Compose/local PostgreSQL, schema, CI, design system.

**Week 2: Cryptographic flow**
- Browser encryption/decryption module, key/IV generation, creation API, link assembly, and tests proving server never receives plaintext/key.

**Week 3: Burn-once protocol**
- Landing page, explicit reveal, atomic PostgreSQL claim, concurrency tests, expiration, revocation, failure semantics.

**Week 4: Sharing and hardening**
- Teams sharing/copy fallback, rate limits, cleanup, CSP/security headers, accessibility, integration and E2E tests.

**Week 5: Security review and launch readiness**
- Threat-model review, adversarial test cases, privacy audit, deployment validation, runbook, demo video, README, known limitations. Release only as demo/beta until independent review.

## 11. Deliverables required from the coding assistant

Before coding, produce:
1. Full PRD with user journeys, functional and non-functional requirements, explicit exclusions and acceptance criteria.
2. Threat model using STRIDE, trust boundaries, attack tree, residual risks, and mitigation matrix.
3. Architecture diagram and request/claim/revoke sequence diagrams in Mermaid.
4. PostgreSQL schema, migrations, API contract, frontend page map, and security headers/CSP proposal.
5. Cryptographic protocol specification with versioning, key handling, IV generation, payload encoding, and exact assumptions.
6. CI/test matrix including 100-way concurrent claim tests, simulated previews, and no-plaintext-on-server assertions.
7. Five-week backlog with milestone dependencies and definition of done.

Then implement milestone 1 with complete runnable files, tests, and README instructions. At each milestone, run tests and report actual pass/fail results. Never claim a security property that has not been validated. Do not stop after producing an outline.

## 12. Final demo and README pitch

Demonstrate: create a demo secret `password1234` -> generate one-time link -> open Teams sharing interface (do not send automatically) -> recipient opens landing page -> reveal -> refresh -> consumed message -> concurrent-claim test -> expired/revoked examples -> browser/network inspection proving plaintext and key were not sent to server.

README must include screenshots, architecture, threat model, security limitations, reproducible setup, automated test results, and a clear **not approved for enterprise credentials** warning.

**Resume bullet template (only after measured and reviewed):** "Built HushDrop, a Vercel-hosted, browser-encrypted one-time secret-sharing app using Next.js, Web Crypto AES-GCM, and PostgreSQL atomic claims; validated [N] concurrent requests, [N] security test cases, and [measured latency] under [test conditions]."
