import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runCli } from "../src/cli/cli.js";

const EXAMPLES_DIR = fileURLToPath(new URL("../examples/", import.meta.url));
const INPUT_PATH = join(EXAMPLES_DIR, "insurance-claim.json");
const CONFIG_PATH = join(EXAMPLES_DIR, "mask-config.json");

// Every raw synthetic value present anywhere in examples/insurance-claim.json
// (directly or inside free text) — the masked output must contain none of
// these substrings.
const RAW_PII_VALUES = [
  "Ayşe Kaya",
  "29417638538",
  "+90 532 555 12 34",
  "Bağdat Caddesi No: 123, Kadıköy, İstanbul",
  "34 ABC 123",
  "TR620001001234567890123456",
  "7314829650",
];

interface CapturedIo {
  stdout: string;
  stderr: string;
  io: { stdout: (chunk: string) => void; stderr: (chunk: string) => void };
}

function captureIo(): CapturedIo {
  const captured: CapturedIo = {
    stdout: "",
    stderr: "",
    io: {
      stdout: (chunk) => {
        captured.stdout += chunk;
      },
      stderr: (chunk) => {
        captured.stderr += chunk;
      },
    },
  };

  return captured;
}

describe("CLI end-to-end", () => {
  let dir: string;
  let originalSecret: string | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pii-mask-cli-"));
    originalSecret = process.env.MASKING_SECRET;
  });

  afterEach(async () => {
    if (originalSecret === undefined) {
      delete process.env.MASKING_SECRET;
    } else {
      process.env.MASKING_SECRET = originalSecret;
    }
    await rm(dir, { recursive: true, force: true });
  });

  it("masks the example claim, then unmasks a fabricated LLM response with values restored", async () => {
    process.env.MASKING_SECRET = "cli-e2e-test-secret";

    const vaultPath = join(dir, "vault.enc");
    const maskedOutPath = join(dir, "claim.masked.json");

    const maskIo = captureIo();
    const maskExitCode = await runCli(
      [
        "mask",
        INPUT_PATH,
        "--config",
        CONFIG_PATH,
        "--mode",
        "reversible",
        "--storage",
        "file",
        "--vault",
        vaultPath,
        "--tenant",
        "tenant-a",
        "--out",
        maskedOutPath,
      ],
      maskIo.io,
    );

    expect(maskExitCode).toBe(0);
    expect(maskIo.stderr).toBe("");

    const maskStdout = JSON.parse(maskIo.stdout) as {
      sessionId: string;
      report: { maskedFields: Record<string, number>; warnings: string[] };
    };
    expect(typeof maskStdout.sessionId).toBe("string");
    expect(maskStdout.report.maskedFields.TCKN).toBe(2);
    expect(maskStdout.report.warnings).toEqual(
      expect.arrayContaining([
        "detector not available: NAME (direct field masking still applies)",
        "detector not available: ADDRESS (direct field masking still applies)",
      ]),
    );
    // Never print raw input to stdout.
    for (const value of RAW_PII_VALUES) {
      expect(maskIo.stdout).not.toContain(value);
    }

    const maskedFileText = await readFile(maskedOutPath, "utf8");
    for (const value of RAW_PII_VALUES) {
      expect(maskedFileText).not.toContain(value);
    }
    expect(maskedFileText).toMatch(/\{\{PII:TCKN:[0-9A-Z]{12}\}\}/);

    const maskedJson = JSON.parse(maskedFileText) as {
      customer: { name: string; tckn: string; phone: string };
      vehicle: { plate: string };
    };

    // Fabricate an "LLM response" that embeds tokens from the masked output
    // inside brand-new sentences (as an LLM would echo them back).
    const llmResponsePath = join(dir, "llm-response.json");
    const llmResponse = {
      summary: `Policyholder ${maskedJson.customer.name} filed a claim for vehicle ${maskedJson.vehicle.plate}.`,
      contact: `Reach the customer at ${maskedJson.customer.phone} regarding ${maskedJson.customer.tckn}.`,
    };
    await writeJson(llmResponsePath, llmResponse);

    const finalOutPath = join(dir, "final-response.json");
    const unmaskIo = captureIo();
    const unmaskExitCode = await runCli(
      [
        "unmask",
        llmResponsePath,
        "--session-id",
        maskStdout.sessionId,
        "--storage",
        "file",
        "--vault",
        vaultPath,
        "--tenant",
        "tenant-a",
        "--out",
        finalOutPath,
      ],
      unmaskIo.io,
    );

    expect(unmaskExitCode).toBe(0);
    expect(unmaskIo.stderr).toBe("");

    const unmaskStdout = JSON.parse(unmaskIo.stdout) as { sessionId: string; warnings: string[] };
    expect(unmaskStdout.sessionId).toBe(maskStdout.sessionId);
    expect(unmaskStdout.warnings).toEqual([]);

    const finalJson = JSON.parse(await readFile(finalOutPath, "utf8")) as {
      summary: string;
      contact: string;
    };
    expect(finalJson.summary).toBe(
      "Policyholder Ayşe Kaya filed a claim for vehicle 34 ABC 123.",
    );
    expect(finalJson.contact).toBe(
      "Reach the customer at +90 532 555 12 34 regarding 29417638538.",
    );
  });

  it("rejects --storage memory with --mode reversible, exit 1, no leaked values", async () => {
    const io = captureIo();

    const exitCode = await runCli(
      [
        "mask",
        INPUT_PATH,
        "--config",
        CONFIG_PATH,
        "--mode",
        "reversible",
        "--storage",
        "memory",
        "--out",
        join(dir, "out.json"),
      ],
      io.io,
    );

    expect(exitCode).toBe(1);
    expect(io.stderr).toMatch(/memory/i);
    expect(io.stderr).toMatch(/file/i);
    expect(io.stdout).toBe("");
    for (const value of RAW_PII_VALUES) {
      expect(io.stderr).not.toContain(value);
    }
  });

  it("fails with a clear MASKING_SECRET error when the secret is missing for file storage, no stack trace", async () => {
    delete process.env.MASKING_SECRET;

    const io = captureIo();
    const exitCode = await runCli(
      [
        "mask",
        INPUT_PATH,
        "--config",
        CONFIG_PATH,
        "--mode",
        "reversible",
        "--storage",
        "file",
        "--vault",
        join(dir, "vault.enc"),
        "--out",
        join(dir, "out.json"),
      ],
      io.io,
    );

    expect(exitCode).toBe(1);
    expect(io.stderr).toMatch(/MASKING_SECRET/);
    expect(io.stderr).not.toMatch(/at .*\(.*:\d+:\d+\)/); // no stack trace lines
    for (const value of RAW_PII_VALUES) {
      expect(io.stderr).not.toContain(value);
    }
  });

  it("prints usage and exits 1 for missing arguments", async () => {
    const io = captureIo();
    const exitCode = await runCli(["mask", INPUT_PATH], io.io);

    expect(exitCode).toBe(1);
    expect(io.stderr).toMatch(/--config/);
    expect(io.stderr).toContain("Usage:");
  });

  it("rejects --storage memory for unmask, exit 1", async () => {
    const io = captureIo();
    const exitCode = await runCli(
      [
        "unmask",
        INPUT_PATH,
        "--session-id",
        "does-not-matter",
        "--storage",
        "memory",
        "--out",
        join(dir, "out.json"),
      ],
      io.io,
    );

    expect(exitCode).toBe(1);
    expect(io.stderr).toMatch(/memory/i);
  });
});

async function writeJson(path: string, value: unknown): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, JSON.stringify(value, null, 2), "utf8");
}
