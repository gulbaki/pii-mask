#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { MaskingError } from "../core/errors.js";
import type { MaskConfig, MaskMode } from "../core/types.js";
import { FileVaultStorage } from "../storage/file-vault.storage.js";
import { InMemoryStorage } from "../storage/memory.storage.js";
import type { StorageAdapter } from "../storage/storage.interface.js";
import { createMasker } from "../index.js";

const TOP_LEVEL_USAGE = `Usage:
  pii-mask mask <input.json> --config <mask-config.json> --mode reversible|irreversible --storage memory|file [--vault <path>] [--tenant <id>] [--ttl <seconds>] --out <output.json>
  pii-mask unmask <llm-response.json> --session-id <id> --storage file --vault <path> [--tenant <id>] --out <output.json>

Secrets:
  Reversible masking and any --storage file usage require the MASKING_SECRET
  environment variable (or, for the API, createMasker({ secret })).
`;

/**
 * Argument-shape / usage failures, distinct from typed library errors. Always
 * exit 1 with a one-line message (plus usage text where useful) on stderr.
 */
class UsageError extends Error {
  readonly usage: string;

  constructor(message: string, usage: string = TOP_LEVEL_USAGE) {
    super(message);
    this.name = "UsageError";
    this.usage = usage;
  }
}

export interface CliIO {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
}

function defaultIo(): CliIO {
  return {
    stdout: (chunk) => {
      process.stdout.write(chunk);
    },
    stderr: (chunk) => {
      process.stderr.write(chunk);
    },
  };
}

export async function runCli(argv: string[], io: CliIO = defaultIo()): Promise<number> {
  const [command, ...rest] = argv;

  try {
    if (command === "mask") {
      return await runMask(rest, io);
    }

    if (command === "unmask") {
      return await runUnmask(rest, io);
    }

    if (command === undefined) {
      throw new UsageError("Missing command: expected \"mask\" or \"unmask\".");
    }

    if (command === "--help" || command === "-h") {
      io.stdout(TOP_LEVEL_USAGE);
      return 0;
    }

    throw new UsageError(`Unknown command: ${command}`);
  } catch (error) {
    io.stderr(formatCliError(error));
    return 1;
  }
}

async function runMask(rest: string[], io: CliIO): Promise<number> {
  const MASK_USAGE = TOP_LEVEL_USAGE;
  let parsed: ReturnType<typeof parseArgs>;

  try {
    parsed = parseArgs({
      args: rest,
      options: {
        config: { type: "string" },
        mode: { type: "string" },
        storage: { type: "string" },
        vault: { type: "string" },
        tenant: { type: "string" },
        ttl: { type: "string" },
        out: { type: "string" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(`mask: ${errorMessage(error)}`, MASK_USAGE);
  }

  const { values, positionals } = parsed;
  const inputPath = positionals[0];

  if (inputPath === undefined) {
    throw new UsageError("mask: missing <input.json> argument", MASK_USAGE);
  }
  if (typeof values.config !== "string") {
    throw new UsageError("mask: --config is required", MASK_USAGE);
  }
  if (values.mode !== "reversible" && values.mode !== "irreversible") {
    throw new UsageError('mask: --mode must be "reversible" or "irreversible"', MASK_USAGE);
  }
  if (values.storage !== "memory" && values.storage !== "file") {
    throw new UsageError('mask: --storage must be "memory" or "file"', MASK_USAGE);
  }
  if (typeof values.out !== "string") {
    throw new UsageError("mask: --out is required", MASK_USAGE);
  }
  if (values.storage === "file" && typeof values.vault !== "string") {
    throw new UsageError("mask: --vault is required when --storage file", MASK_USAGE);
  }
  if (values.storage === "memory" && values.mode === "reversible") {
    throw new UsageError(
      "mask: --storage memory cannot be used with --mode reversible: each CLI " +
        "invocation is a separate process, so an in-memory session cannot be " +
        "read back by a later `pii-mask unmask` call. Use --storage file " +
        "--vault <path> instead (in-memory storage only makes sense for a " +
        "single-process demo with --mode irreversible).",
      MASK_USAGE,
    );
  }

  const mode = values.mode as MaskMode;
  const ttlSeconds = parseTtl(values.ttl as string | undefined, MASK_USAGE);
  const tenantId = (values.tenant as string | undefined) ?? "default";

  const inputJson = await readJsonFile(inputPath, "input file");
  const config = (await readJsonFile(values.config as string, "config file")) as MaskConfig;
  const storage = createStorage(values.storage as "memory" | "file", values.vault as string | undefined);
  const masker = createMasker({ storage });

  const maskResult = await masker.mask(inputJson, {
    tenantId,
    mode,
    config,
    ttlSeconds,
  });

  await writeJsonFile(values.out, maskResult.maskedJson);

  io.stdout(
    `${JSON.stringify(
      { sessionId: maskResult.sessionId, report: maskResult.report },
      null,
      2,
    )}\n`,
  );

  return 0;
}

async function runUnmask(rest: string[], io: CliIO): Promise<number> {
  const UNMASK_USAGE = TOP_LEVEL_USAGE;
  let parsed: ReturnType<typeof parseArgs>;

  try {
    parsed = parseArgs({
      args: rest,
      options: {
        "session-id": { type: "string" },
        storage: { type: "string" },
        vault: { type: "string" },
        tenant: { type: "string" },
        out: { type: "string" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(`unmask: ${errorMessage(error)}`, UNMASK_USAGE);
  }

  const { values, positionals } = parsed;
  const inputPath = positionals[0];

  if (inputPath === undefined) {
    throw new UsageError("unmask: missing <llm-response.json> argument", UNMASK_USAGE);
  }
  const sessionId = values["session-id"];
  if (typeof sessionId !== "string") {
    throw new UsageError("unmask: --session-id is required", UNMASK_USAGE);
  }
  if (values.storage === undefined) {
    throw new UsageError("unmask: --storage is required", UNMASK_USAGE);
  }
  if (values.storage === "memory") {
    throw new UsageError(
      "unmask: --storage memory cannot be used for unmask: each CLI invocation " +
        "is a fresh process, so there is no in-memory session left to read. Use " +
        "--storage file --vault <path>, pointing at the vault the mask step wrote to.",
      UNMASK_USAGE,
    );
  }
  if (values.storage !== "file") {
    throw new UsageError('unmask: --storage must be "file"', UNMASK_USAGE);
  }
  if (typeof values.vault !== "string") {
    throw new UsageError("unmask: --vault is required when --storage file", UNMASK_USAGE);
  }
  if (typeof values.out !== "string") {
    throw new UsageError("unmask: --out is required", UNMASK_USAGE);
  }

  const data = await readJsonFile(inputPath, "input file");
  const storage = new FileVaultStorage({ path: values.vault });
  const masker = createMasker({ storage });

  const result = await masker.unmask({
    sessionId,
    tenantId: values.tenant as string | undefined,
    data,
  });

  await writeJsonFile(values.out, result.unmaskedJson);

  io.stdout(`${JSON.stringify({ sessionId, warnings: result.warnings }, null, 2)}\n`);

  return 0;
}

function createStorage(kind: "memory" | "file", vaultPath: string | undefined): StorageAdapter {
  if (kind === "memory") {
    return new InMemoryStorage();
  }

  // Validated by the caller: --storage file requires --vault.
  return new FileVaultStorage({ path: vaultPath as string });
}

function parseTtl(raw: string | undefined, usage: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }

  const ttlSeconds = Number.parseInt(raw, 10);

  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0 || String(ttlSeconds) !== raw.trim()) {
    throw new UsageError("mask: --ttl must be a positive integer number of seconds", usage);
  }

  return ttlSeconds;
}

async function readJsonFile(path: string, label: string): Promise<unknown> {
  let raw: string;

  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new UsageError(`Cannot read ${label} at ${path} (${errnoCode(error)})`);
  }

  try {
    return JSON.parse(raw);
  } catch {
    // Deliberately no parser detail here: it can echo fragments of the file
    // contents, which may include real PII if the input is malformed.
    throw new UsageError(`Invalid JSON in ${label} at ${path}`);
  }
}

async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function errnoCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as NodeJS.ErrnoException).code);
  }

  return "unknown error";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatCliError(error: unknown): string {
  if (error instanceof UsageError) {
    return `${error.message}\n\n${error.usage}`;
  }

  // Typed library errors (VaultAuthError, UnknownSessionError,
  // SessionExpiredError, TenantMismatchError, MissingSecretError, ...) and any
  // other Error: one-line message only, never a stack trace, never a value.
  if (error instanceof MaskingError) {
    return `Error: ${error.message}\n`;
  }

  if (error instanceof Error) {
    return `Error: ${error.message}\n`;
  }

  return "Error: unexpected failure\n";
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(entry).href;
}

if (isMainModule()) {
  runCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
