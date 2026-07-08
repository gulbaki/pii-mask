# Security

pii-mask is a **data-minimization masking adapter**, not a compliance
certification and not a general-purpose secrets manager. This document
describes what it guarantees, what it does not, and how to run it safely.

## Guarantees (design decisions, enforced in code and tests)

1. **Raw input and real PII values are never logged** — not in application
   logs, not in thrown errors, not in warnings. Errors and warnings carry
   counts, paths, and token/session identifiers only.
2. **Masking reports contain counts and paths only.** `report.maskedFields`
   and `report.warnings` never include a real value.
3. **Real values are persisted only as `encrypted_value` (AES-256-GCM).**
   Encryption happens before a value reaches any `StorageAdapter` — no
   storage backend (including custom ones you write) ever sees plaintext.
4. **Hashes are always `HMAC-SHA256(secret, value)`**, never an unsalted or
   plain hash, so stored hashes cannot be brute-forced without the secret.
5. **Secrets come from the environment (`MASKING_SECRET`) or explicit
   options — never hardcoded, never committed.** `*.enc` and `.env` are
   gitignored by default.
6. **The vault fails closed.** A wrong secret produces a typed
   `VaultAuthError` (from an AES-GCM authentication-tag failure), never a
   garbage decrypt or a silent fallback to plaintext.
7. **Sessions have a TTL and are tenant-scoped.** Expired sessions and
   cross-tenant reads fail closed with typed errors
   (`SessionExpiredError`, `TenantMismatchError`) rather than returning
   partial or wrong data.
8. **`irreversible` mode persists nothing.** No session, no mappings, no
   encrypted values are written to the configured storage adapter.
9. **Example and test data are always synthetic.** TCKN/VKN/IBAN values in
   `examples/` and `test/` pass their real checksum algorithms but do not
   belong to any real person or account.

## Threat model

**In scope — what this adapter protects against:**

- An LLM provider (or anything downstream of `mask()`) seeing raw PII in the
  JSON you send it, as long as the relevant fields/text are covered by your
  `MaskConfig`.
- Reading a stolen or leaked vault file (`vault.enc`) without the
  `MASKING_SECRET`: the file is wholly AES-256-GCM encrypted, and integrity
  is checked via the GCM authentication tag.
- A storage backend implementation (yours or a future built-in one) casually
  logging or indexing what it receives: it only ever receives ciphertext and
  HMAC hashes, never plaintext.
- One tenant reading another tenant's masked data through the same storage
  backend.

**Out of scope — what this adapter does *not* protect against:**

- **PII that isn't covered by your config.** `fields` only masks configured
  paths; `scanTextFields` only scans configured paths with the detectors you
  listed. Nothing scans your whole document automatically. In particular,
  `NAME` and `ADDRESS` have no built-in free-text detector in the MVP (see
  README) — an address written into an unconfigured free-text field will not
  be masked.
- **Compromise of the process itself.** If an attacker has code execution in
  the process holding `MASKING_SECRET`, or can read `MASKING_SECRET` from the
  environment, the guarantees above do not hold — this is a secret-handling
  problem the same as any encryption key.
- **What the LLM provider does with masked data**, or PII that leaks through
  side channels outside this library (e.g. logging middleware you added
  around it).
- **Legal/regulatory compliance.** Masking reduces the PII surface exposed to
  a third party; it does not by itself satisfy KVKK, GDPR, or any other
  framework. You are responsible for the rest of your system (legal basis,
  retention, subject access, breach notification, etc.).
- **Multi-writer concurrency on `FileVaultStorage`** — see below.

## Operational notes

### `MASKING_SECRET`

- Required for any reversible masking and for any use of `FileVaultStorage`
  (which encrypts its file at rest regardless of mode). Provide it via the
  `MASKING_SECRET` environment variable, or explicitly via
  `createMasker({ secret })` / `new FileVaultStorage({ secret })`.
- Never commit it, never log it, never pass it as a CLI flag (the CLI only
  reads it from the environment, so it doesn't show up in shell history or
  `ps` output).
- Rotate by re-encrypting: decrypt existing vault contents with the old
  secret and re-persist under the new one. There is no in-place key
  rotation in the MVP.
- Losing the secret means losing the ability to unmask any existing
  reversible session — this is by design (the vault fails closed).

### `FileVaultStorage` is single-process

The vault is a single encrypted file with no file locking or multi-writer
coordination. If two processes write to the same `vault.enc` concurrently,
the last writer wins and the other writer's changes are lost. **Run one
process per vault file** (e.g. one CLI invocation at a time, or one server
process owning the file). For concurrent/multi-process use, wait for a
database-backed `StorageAdapter` (see the README roadmap) or write your own
adapter with proper locking.

### TTL and purging

- Set `ttlSeconds` on `mask()` for any session that should expire.
- Expired sessions fail closed on read (`SessionExpiredError`) but are not
  removed automatically — call `storage.purgeExpired()` periodically (e.g.
  on a schedule, or opportunistically before each `mask()` call) to reclaim
  space and stop carrying encrypted values you no longer need.

## Responsible disclosure

If you find a security issue in pii-mask, please **do not** open a public
GitHub issue. Instead, report it privately so it can be fixed before
disclosure. If a `SECURITY` contact/email is configured for this repository,
use that; otherwise, open a private security advisory on the repository's
GitHub "Security" tab. Please include:

- A description of the issue and its impact.
- Steps to reproduce (a minimal repro is ideal).
- The version/commit you tested against.

We'll acknowledge reports as quickly as we can and credit reporters (unless
you prefer to stay anonymous) once a fix ships.
