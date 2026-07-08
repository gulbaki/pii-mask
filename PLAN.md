# pii-mask — Build Plan

A fast, config-driven Node.js/TypeScript masking adapter that masks PII in structured
JSON before it is sent to an LLM, and restores it in the LLM response.

```
Raw JSON → Masking Adapter → Masked JSON → LLM → Masked Response → Unmask Adapter → Final Response
```

**Positioning:** an *LLM pre-processing data-minimization / masking adapter* — **not** a
KVKK/GDPR compliance guarantee, and **not** a PDF parser.

**Workflow:** this file is the contract. Codex implements one milestone at a time, in
order (M1 → M7). Each milestone ships with its tests. After each milestone, Claude
reviews the output against that milestone's **Review checklist** before the next one starts.

---

## Non-goals (MVP)

- No ML/NLP models — detectors are deterministic (regex + checksum).
- No PDF/document parsing — input is structured JSON only.
- No compliance certification claims.
- No streaming JSON support yet (noted as future work).
- No Postgres/Redis/Mongo/KMS/Vault storage yet (interface must allow them later).

## Architecture summary

- **Single npm package** `pii-mask`, Node ≥ 20, TypeScript strict, ESM.
- **Zero runtime dependencies.** Use `node:crypto` (randomness, AES-256-GCM, scrypt,
  HMAC) and `node:util` `parseArgs` (CLI). Dev deps only: `typescript`, `vitest`, `@types/node`.
- Build with `tsc`, test with `vitest`.

### Target layout

```
pii-mask/
  src/
    core/
      mask.ts          # maskJson + createMasker
      unmask.ts        # unmaskJson
      token.ts         # token generate/parse
      config.ts        # config validation + path compilation
      traversal.ts     # single-pass JSON traversal
      types.ts         # all public/internal types
    storage/
      storage.interface.ts
      memory.storage.ts
      file-vault.storage.ts
    detectors/
      detector.interface.ts
      tckn.ts  vkn.ts  iban.ts  phone.ts  plate.ts
      index.ts         # registry (plug-in style)
    cli/
      cli.ts
    index.ts           # public exports
  examples/
    insurance-claim.json
    mask-config.json
  test/
  package.json  tsconfig.json  .gitignore  README.md  SECURITY.md
```

### Core contracts (verbatim — do not change shapes)

**Token format** — never sequential, never `[NAME_001]`:

```
{{PII:<TYPE>:<UNIQUE_TOKEN_ID>}}
e.g. {{PII:NAME:01J4Z7Q9K3D8}}  {{PII:TCKN:01J4Z7Q9N6VA}}  {{PII:IBAN:01J4Z7Q9P2XM}}
```

`<UNIQUE_TOKEN_ID>` = 12 chars of Crockford Base32 generated from `crypto.randomBytes`
(collision-safe, non-ordered, no external ULID/NanoID dependency).
**Session consistency:** within one session, the same (type, value) pair always maps to
the same token, so the LLM sees one entity per person/value.

**Mask result shape:**

```json
{
  "sessionId": "01J4Z7Q7W5Q2K9V6A1M8R4HD2P",
  "maskedJson": { "customerName": "{{PII:NAME:01J4Z7Q9K3D8}}" },
  "report": {
    "maskedFields": { "NAME": 1, "TCKN": 1 },
    "warnings": []
  }
}
```

**Public API:**

```ts
import { createMasker } from "pii-mask";
import { FileVaultStorage } from "pii-mask/storage";

const masker = createMasker({
  storage: new FileVaultStorage({ path: "./vault.enc", secret: process.env.MASKING_SECRET })
});

const maskResult = await masker.mask(inputJson, {
  tenantId: "insurance-company-a",
  mode: "reversible",          // or "irreversible"
  config
});

const llmResult = await callLLM(maskResult.maskedJson);

const finalResult = await masker.unmask({
  sessionId: maskResult.sessionId,
  data: llmResult
});
```

**Config shape:**

```json
{
  "fields": {
    "customer.name": "NAME",
    "customer.tckn": "TCKN",
    "customer.phone": "PHONE",
    "vehicle.plate": "PLATE",
    "payment.iban": "IBAN",
    "claim.policyNo": "POLICY_NO",
    "documents[].invoiceNo": "INVOICE_NO"
  },
  "scanTextFields": {
    "claim.description": ["NAME", "TCKN", "IBAN", "PHONE", "PLATE"],
    "notes[]": ["NAME", "PHONE", "ADDRESS"]
  }
}
```

`fields` = direct masking (no regex, whole value replaced).
`scanTextFields` = free-text scanning with the listed detectors only.

### Performance rules (hot path)

1. Compile config paths once (segment arrays), before traversal.
2. Mask in a **single traversal** of the input JSON.
3. Per-session value→token cache so repeated values cost one lookup.
4. Regex only for `scanTextFields`; direct fields never touch regex.
5. No `console.log` / raw-data logging anywhere in the hot path.

### Security rules (non-negotiable — also in CLAUDE.md)

1. Never log raw input or real PII values (including in errors and warnings).
2. The masking report contains counts only — never real values.
3. Real values are stored **only** as `encrypted_value` (AES-256-GCM).
4. `value_hash` is always `HMAC-SHA256(secret, value)` — never a plain hash.
5. Secrets come from env (`MASKING_SECRET`) or explicit options — never hardcoded.
6. Vault must fail closed: wrong secret ⇒ clean, explicit error (GCM auth-tag failure).
7. Sessions support TTL; expired sessions are not readable.
8. A purge/delete API removes mappings permanently.
9. Sessions carry `tenantId`; a session can only be unmasked with data from its own tenant scope.

---

## Milestones

### M1 — Scaffold

**Goal:** empty but runnable project skeleton.

**Files:** `package.json`, `tsconfig.json`, `.gitignore`, `vitest` setup, folder layout
above with placeholder `index.ts`, one trivial passing test.

**Requirements:**
- `package.json`: name `pii-mask`, `"type": "module"`, `bin: { "pii-mask": "./dist/cli/cli.js" }`,
  `exports` map for `.` and `./storage` and `./detectors`, scripts: `build`, `test`, `typecheck`.
- `tsconfig.json`: `strict: true`, `NodeNext` module/resolution, `outDir: dist`, declaration files.
- `.gitignore`: `node_modules`, `dist`, `*.enc`, `.env`.
- No runtime dependencies.

**Acceptance criteria:** `npm run build`, `npm test`, `npm run typecheck` all succeed.

**Review checklist (Claude):**
- [ ] Zero entries in `dependencies`.
- [ ] Strict + NodeNext in tsconfig; build output lands in `dist/`.
- [ ] `*.enc` and `.env` are gitignored.

### M2 — Types, config compiler, token generator

**Goal:** the building blocks: types, validated/compiled config, token engine.

**Files:** `core/types.ts`, `core/config.ts`, `core/token.ts` + tests.

**Requirements:**
- `types.ts`: `MaskConfig`, `CompiledConfig`, `MaskMode` (`"reversible" | "irreversible"`),
  `MaskOptions`, `MaskResult`, `MaskReport`, `TokenMapping`, `PiiType` (string union of the
  built-in types + open to custom strings), `StorageAdapter` fwd-decl.
- `config.ts`: `compileConfig(raw)` — validates shape, throws descriptive errors
  (path text only — never field *values*), compiles `"a.b[].c"` into segment arrays
  (`{ key: "a" } { key: "b", array: true } { key: "c" }`). Reject unknown config keys.
- `token.ts`: `generateTokenId()` → 12-char Crockford Base32 from `crypto.randomBytes`;
  `formatToken(type, id)` → `{{PII:TYPE:ID}}`; `TOKEN_REGEX` that parses tokens out of
  arbitrary text; `parseToken(str)`.

**Acceptance criteria:** unit tests for: valid/invalid config, nested and `[]` path
compilation, token format round-trip (format → regex parse), ID uniqueness over 10k
generations, ID charset is Crockford Base32.

**Review checklist (Claude):**
- [ ] Config errors mention the path, never a value.
- [ ] Token IDs are random (no counter, no timestamp ordering requirement).
- [ ] `TOKEN_REGEX` matches multiple tokens in one string and nothing else.

### M3 — Core masking (direct fields)

**Goal:** `maskJson` works end-to-end for direct field masking, without storage yet.

**Files:** `core/traversal.ts`, `core/mask.ts` + tests.

**Requirements:**
- Single-pass traversal driven by the compiled config; input is never mutated
  (return a new object); non-configured fields pass through untouched.
- Nested paths (`customer.name`), array paths (`documents[].invoiceNo`), arrays of
  primitives (`notes[]`), missing paths (skip silently, no warning spam), non-string
  leaf values (stringify numbers for masking; add a warning for objects at a masked path).
- Per-session `Map<hmac(type+value), token>` cache ⇒ same value, same token — across
  direct fields *and* (later, M6) text scanning.
- `report.maskedFields` counts per PII type; `report.warnings` for anomalies (counts/paths
  only, no values).
- Collect `TokenMapping[]` (`token`, `fieldType`, `jsonPath`, raw value kept in memory
  only, passed to storage in M4).

**Acceptance criteria:** tests for nested/array/repeated-value masking, input immutability,
report counts, "Ahmet Yılmaz in 5 places ⇒ 1 token" case.

**Review checklist (Claude):**
- [ ] One traversal per mask call (no per-path re-walks of the whole object).
- [ ] Input object unchanged after masking.
- [ ] Repeated value ⇒ identical token.
- [ ] No raw values in warnings or errors.

### M4 — Storage interface, InMemoryStorage, modes, unmask

**Goal:** reversible/irreversible modes and the full mask → unmask round trip.

**Files:** `storage/storage.interface.ts`, `storage/memory.storage.ts`, `core/unmask.ts`,
`core/mask.ts` (wire-up), `index.ts` (`createMasker`) + tests.

**Requirements:**
- `StorageAdapter`:
  ```ts
  interface StorageAdapter {
    createSession(s: { sessionId, tenantId, mode, inputHash, ttlSeconds? }): Promise<void>;
    saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void>;
    getMappings(sessionId: string, tenantId?: string): Promise<EncryptedMapping[]>;
    deleteSession(sessionId: string): Promise<void>;
    purgeExpired(): Promise<number>;
  }
  ```
- Mapping records mirror the DB schema (`token`, `field_type`, `json_path`,
  `encrypted_value`, `value_hash`, `created_at`); values are encrypted **before** they
  reach the adapter (AES-256-GCM with key derived from the masker secret) so no adapter
  ever sees plaintext. `inputHash`/`value_hash` = HMAC-SHA256 with the secret.
- `mode: "reversible"` ⇒ session + mappings persisted. `mode: "irreversible"` ⇒ nothing
  persisted, `unmask` for that session throws a clear error.
- `unmask({ sessionId, data })`: walk any JSON/string, replace every `{{PII:*}}` token via
  the session mapping; unknown tokens stay as-is + warning; expired session ⇒ clear error.
- Session ID: 26-char Crockford Base32 random. TTL enforced on read + `purgeExpired()`.

**Acceptance criteria:** round-trip test (mask → simulated LLM response containing tokens
in new sentences → unmask restores real values); irreversible test (storage stays empty,
unmask fails cleanly); TTL expiry test; tenant mismatch test.

**Review checklist (Claude):**
- [ ] Plaintext never crosses the `StorageAdapter` boundary.
- [ ] Irreversible mode writes nothing at all.
- [ ] Unmask handles tokens embedded in longer strings and in nested structures.
- [ ] Expired/foreign-tenant sessions fail closed with explicit errors.

### M5 — FileVaultStorage

**Goal:** encrypted local file vault.

**Files:** `storage/file-vault.storage.ts` + tests.

**Requirements:**
- Options `{ path, secret }` (secret may default to `process.env.MASKING_SECRET`; missing
  secret ⇒ constructor throws).
- Whole vault file encrypted with AES-256-GCM; key = `scrypt(secret, salt)`; random salt +
  IV stored in the file header; wrong secret ⇒ explicit `VaultAuthError` (from GCM tag
  failure), never a JSON parse crash.
- Atomic writes (write temp file, then rename). Sensible behavior when file doesn't exist
  yet (create) or is corrupted (clear error).
- Implements the full `StorageAdapter` incl. TTL + purge.

**Acceptance criteria:** tests for persist/reload across instances, wrong-secret failure,
missing-file bootstrap, purge, and that vault file bytes contain neither raw values nor
tokens in plaintext.

**Review checklist (Claude):**
- [ ] `grep` of a written vault file finds no plaintext PII from the test fixtures.
- [ ] Wrong secret produces the typed error, not garbage output.
- [ ] Temp-file + rename write (no partially-written vault on crash).

### M6 — Detectors + text scanning

**Goal:** `scanTextFields` masks PII inside free text.

**Files:** `detectors/*` , traversal/mask integration + tests.

**Requirements:**
- `Detector` interface (plug-in style):
  ```ts
  interface Detector {
    type: PiiType;                       // e.g. "TCKN"
    detect(text: string): Array<{ start: number; end: number; value: string }>;
  }
  ```
  plus a registry so users can register custom detectors.
- Built-ins: `TCKN` (11 digits + official checksum), `VKN` (10 digits + checksum),
  `IBAN` (TR + mod-97 check), `PHONE` (TR mobile/landline formats incl. +90/0 prefixes),
  `PLATE` (TR plate: `\d{2} [A-Z]{1,3} \d{2,4}`, with/without spaces).
- Scanning runs **only** on paths in `scanTextFields`, **only** with the detectors listed
  for that path. Overlapping matches: longest match wins; ties broken by detector order.
- Replacements reuse the session token cache (a TCKN found in text and in a direct field
  gets the same token). Non-detected text is preserved byte-for-byte.
- `NAME`/`ADDRESS` have no reliable regex ⇒ MVP behavior: skip with a one-time warning
  `"detector not available: NAME (direct field masking still applies)"`. Document this.

**Acceptance criteria:** checksum tests with valid/invalid TCKN-VKN-IBAN samples
(use synthetic values); the spec example — `"Ahmet Yılmaz 34 ABC 123 plakalı araçla kaza
yaptı."` with plate config ⇒ plate token replaces `34 ABC 123`; overlap test; same-value-
as-direct-field test.

**Review checklist (Claude):**
- [ ] Invalid checksums are NOT masked (avoids false positives).
- [ ] Detectors run only where configured.
- [ ] Text outside matches is untouched.
- [ ] Custom detector can be registered without editing library code.

### M7 — CLI, examples, README, security notes

**Goal:** shippable open-source MVP.

**Files:** `cli/cli.ts`, `examples/insurance-claim.json`, `examples/mask-config.json`,
`README.md`, `SECURITY.md` + CLI tests.

**Requirements:**
- Exact CLI surface:
  ```
  npx pii-mask mask ./claim.json --config ./mask-config.json --mode reversible \
    --storage file --vault ./vault.enc --out ./claim.masked.json

  npx pii-mask unmask ./llm-response.json --session-id <id> \
    --storage file --vault ./vault.enc --out ./final-response.json
  ```
  `--storage memory|file` (memory only useful for demo/`--mode irreversible`),
  `--mode reversible|irreversible`, secret from `MASKING_SECRET` env. `mask` prints the
  `sessionId` + report to stdout (never the raw input). Missing/invalid args ⇒ usage text,
  exit code 1.
- `examples/insurance-claim.json`: realistic synthetic insurance claim (customer, vehicle,
  payment, claim, documents[], notes[]) — **synthetic values only**, valid checksums where
  detectors need them.
- `README.md`: what it is / isn't (data minimization, not compliance guarantee), quickstart
  (API + CLI), config reference, token format, modes, storage adapters (+ roadmap:
  Postgres, Redis, Mongo, AWS KMS, GCP KMS, Azure Key Vault, HashiCorp Vault; streaming
  JSON), security notes summary, license (MIT).
- `SECURITY.md`: the 9 security rules, threat-model sketch, responsible disclosure note.

**Acceptance criteria:** end-to-end shell test: mask the example file → grep masked output
for any raw PII (must find none) → unmask a fabricated "LLM response" → values restored.

**Review checklist (Claude):**
- [ ] CLI flags match the spec verbatim.
- [ ] Example JSON contains only synthetic data.
- [ ] README makes the "not a compliance guarantee" positioning explicit.
- [ ] Full E2E flow works from a clean checkout (`npm ci && npm run build && npm test`).

---

## How to drive Codex

1. Give Codex **one milestone at a time**: paste the *Architecture summary*, *Core
   contracts*, *Performance rules*, *Security rules* sections plus the single milestone.
2. Require the milestone's tests in the same change set — no untested milestones.
3. After Codex delivers, Claude runs `npm run typecheck && npm test`, then walks the
   milestone's **Review checklist**. Fix-ups go back to Codex as review comments.
4. Only move to the next milestone when the checklist is fully green.
5. Any deviation from the *Core contracts* shapes must be rejected, not adapted to.
