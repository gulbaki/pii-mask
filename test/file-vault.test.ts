import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MaskingError,
  SessionExpiredError,
  TenantMismatchError,
  UnknownSessionError,
  VaultAuthError,
} from "../src/core/errors.js";
import { createMasker } from "../src/index.js";
import { FileVaultStorage } from "../src/storage/index.js";

describe("FileVaultStorage", () => {
  let dir: string;
  let vaultPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pii-mask-vault-"));
    vaultPath = join(dir, "vault.enc");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("persists sessions and mappings, and a new instance with the same path+secret reloads them", async () => {
    const secret = "vault-secret-1";
    const storageA = new FileVaultStorage({ path: vaultPath, secret });
    const maskerA = createMasker({ storage: storageA, secret });

    const masked = await maskerA.mask(
      { customer: { name: "Ahmet Yilmaz", phone: "555-0101" } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
            "customer.phone": "PHONE",
          },
        },
      },
    );

    // Brand-new instance, same path + secret: must see exactly what A wrote.
    const storageB = new FileVaultStorage({ path: vaultPath, secret });
    const mappings = await storageB.getMappings(masked.sessionId, "tenant-a");
    expect(mappings).toHaveLength(2);

    const maskerB = createMasker({ storage: storageB, secret });
    const unmasked = await maskerB.unmask({
      sessionId: masked.sessionId,
      tenantId: "tenant-a",
      data: masked.maskedJson,
    });

    expect(unmasked).toEqual({
      unmaskedJson: { customer: { name: "Ahmet Yilmaz", phone: "555-0101" } },
      warnings: [],
    });
  });

  it("throws VaultAuthError when a later instance opens the vault with the wrong secret", async () => {
    const storageA = new FileVaultStorage({ path: vaultPath, secret: "correct-secret" });
    await storageA.createSession({
      sessionId: "SESSION-A",
      tenantId: "tenant-a",
      mode: "reversible",
      inputHash: "hash",
    });

    const storageB = new FileVaultStorage({ path: vaultPath, secret: "wrong-secret" });
    await expect(storageB.getMappings("SESSION-A")).rejects.toThrow(VaultAuthError);
  });

  it("starts with an empty vault when the file is missing, and creates it on first write", async () => {
    const storage = new FileVaultStorage({ path: vaultPath, secret: "bootstrap-secret" });

    await expect(storage.getMappings("nope")).rejects.toThrow(UnknownSessionError);
    await expect(stat(vaultPath)).rejects.toThrow(); // still no file: read-only op wrote nothing

    await storage.createSession({
      sessionId: "S1",
      tenantId: "tenant-a",
      mode: "reversible",
      inputHash: "hash",
    });

    const stats = await stat(vaultPath);
    expect(stats.isFile()).toBe(true);
  });

  it("enforces TTL expiry and purgeExpired across instances", async () => {
    vi.useFakeTimers();
    try {
      const secret = "ttl-secret";
      const storageA = new FileVaultStorage({ path: vaultPath, secret });

      await storageA.createSession({
        sessionId: "TTL-SESSION",
        tenantId: "tenant-a",
        mode: "reversible",
        inputHash: "hash",
        ttlSeconds: 1,
      });
      await storageA.saveMappings("TTL-SESSION", [
        {
          token: "{{PII:NAME:ABCDEFGHIJKL}}",
          fieldType: "NAME",
          jsonPath: "customer.name",
          encryptedValue: "v1:aa:bb:cc:dd",
          valueHash: "hash",
          createdAt: new Date().toISOString(),
        },
      ]);

      vi.advanceTimersByTime(1_100);

      const storageB = new FileVaultStorage({ path: vaultPath, secret });
      await expect(storageB.getMappings("TTL-SESSION")).rejects.toThrow(SessionExpiredError);
      expect(await storageB.purgeExpired()).toBe(1);

      const storageC = new FileVaultStorage({ path: vaultPath, secret });
      await expect(storageC.getMappings("TTL-SESSION")).rejects.toThrow(UnknownSessionError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed on tenant mismatch", async () => {
    const secret = "tenant-secret";
    const storage = new FileVaultStorage({ path: vaultPath, secret });

    await storage.createSession({
      sessionId: "S1",
      tenantId: "tenant-a",
      mode: "reversible",
      inputHash: "hash",
    });

    await expect(storage.getMappings("S1", "tenant-b")).rejects.toThrow(TenantMismatchError);
  });

  it("never stores raw PII values, tokens, or field names in plaintext in the vault file", async () => {
    const secret = "leak-secret";
    const storage = new FileVaultStorage({ path: vaultPath, secret });
    const masker = createMasker({ storage, secret });

    const masked = await masker.mask(
      { customer: { name: "Ahmet Yilmaz", phone: "555-0101" } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
            "customer.phone": "PHONE",
          },
        },
      },
    );

    const raw = await readFile(vaultPath);
    const text = raw.toString("latin1");
    const maskedName = (masked.maskedJson as { customer: { name: string } }).customer.name;
    const tokenId = maskedName.match(/\{\{PII:NAME:([0-9A-Z]+)\}\}/)?.[1];
    expect(tokenId).toBeTruthy();

    expect(text).not.toContain("Ahmet Yilmaz");
    expect(text).not.toContain("555-0101");
    expect(text).not.toContain("customer.name");
    expect(text).not.toContain("customer.phone");
    expect(text).not.toContain(maskedName);
    expect(text).not.toContain(tokenId as string);
  });

  it("surfaces a typed error, not a crash, for a truncated vault file", async () => {
    const secret = "corrupt-secret";
    const storage = new FileVaultStorage({ path: vaultPath, secret });
    await storage.createSession({
      sessionId: "S1",
      tenantId: "tenant-a",
      mode: "reversible",
      inputHash: "hash",
    });

    const raw = await readFile(vaultPath);
    const truncated = raw.subarray(0, Math.floor(raw.length / 2));
    await writeFile(vaultPath, truncated);

    const reopened = new FileVaultStorage({ path: vaultPath, secret });
    await expect(reopened.getMappings("S1")).rejects.toThrow(MaskingError);
  });

  it("surfaces a typed error, not a crash, for a byte-flipped (tampered) vault file", async () => {
    const secret = "tamper-secret";
    const storage = new FileVaultStorage({ path: vaultPath, secret });
    await storage.createSession({
      sessionId: "S1",
      tenantId: "tenant-a",
      mode: "reversible",
      inputHash: "hash",
    });

    const raw = await readFile(vaultPath);
    const flipped = Buffer.from(raw);
    flipped[flipped.length - 3] ^= 0xff;
    await writeFile(vaultPath, flipped);

    const reopened = new FileVaultStorage({ path: vaultPath, secret });
    await expect(reopened.getMappings("S1")).rejects.toThrow(VaultAuthError);
  });

  it("throws a clear error at construction time when the secret is missing or empty", () => {
    const previousSecret = process.env.MASKING_SECRET;
    delete process.env.MASKING_SECRET;

    try {
      expect(() => new FileVaultStorage({ path: vaultPath })).toThrow(/secret/i);
      expect(() => new FileVaultStorage({ path: vaultPath, secret: "" })).toThrow(/secret/i);
    } finally {
      if (previousSecret === undefined) {
        delete process.env.MASKING_SECRET;
      } else {
        process.env.MASKING_SECRET = previousSecret;
      }
    }
  });
});
