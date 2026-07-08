# CLAUDE.md — pii-mask

## What this is

**pii-mask** is an open-source Node.js/TypeScript masking adapter: it masks PII in
structured JSON before the JSON is sent to an LLM, and restores real values in the LLM
response. It is a *data-minimization adapter*, **not** a KVKK/GDPR compliance guarantee,
and **not** a PDF/document parser.

```
Raw JSON → mask() → Masked JSON → LLM → Masked Response → unmask() → Final Response
```

## Roles

**Code is written by Codex. Claude steers and reviews.** Claude's job: hand Codex one
milestone from `PLAN.md` at a time, then verify the delivered code against that
milestone's review checklist (run typecheck + tests, walk the checklist). Claude does not
write product code unless the user explicitly asks.

## Stack & commands

- Node ≥ 20, TypeScript strict, ESM (`NodeNext`). Single package `pii-mask`.
- **Zero runtime dependencies** — `node:crypto` and `node:util` `parseArgs` only.
  Dev deps: `typescript`, `vitest`, `@types/node`.
- `npm run build` (tsc) · `npm test` (vitest) · `npm run typecheck`

## Layout

```
src/core/       mask, unmask, token, config, traversal, types
src/storage/    storage.interface, memory.storage, file-vault.storage
src/detectors/  detector.interface, tckn, vkn, iban, phone, plate, index (registry)
src/cli/        cli.ts   (bin: pii-mask)
examples/       insurance-claim.json, mask-config.json  (synthetic data only)
test/
```

## Hard security rules (never relax these)

1. Never log raw input or real PII values — not in logs, errors, warnings, or reports.
2. Masking reports contain counts and paths only.
3. Real values are persisted only as AES-256-GCM `encrypted_value`; encryption happens
   **before** data reaches any `StorageAdapter`.
4. Hashes are always `HMAC-SHA256(secret, value)` — never unsalted/plain hashes.
5. Secrets come from env (`MASKING_SECRET`) or explicit options — never hardcoded,
   never committed. `*.enc` and `.env` stay gitignored.
6. Vault fails closed: wrong secret ⇒ typed, explicit error.
7. Sessions have TTL and tenant scoping; expired or foreign-tenant reads fail closed.
8. `irreversible` mode persists nothing.
9. Example/test data is always synthetic.

## Conventions

- Token format is fixed: `{{PII:<TYPE>:<ID>}}`, ID = 12-char random Crockford Base32.
  Same (type, value) in a session ⇒ same token. Never sequential IDs.
- Public API/result shapes are contracts (see "Core contracts" in `PLAN.md`) — reject
  deviations instead of adapting to them.
- Hot path: config compiled once, single JSON traversal, no regex for direct fields,
  no `console.log`.
- Input JSON is never mutated.
- Detectors are plug-ins behind the `Detector` interface; invalid checksums must not match.

## Where things are decided

`PLAN.md` = milestones M1–M7 with requirements, acceptance criteria, and per-milestone
review checklists, plus the "How to drive Codex" workflow.
