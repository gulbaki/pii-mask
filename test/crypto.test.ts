import { describe, expect, it } from "vitest";

import {
  createEncryptionContext,
  decryptValue,
  encryptValue,
  type DecryptionKeyCache,
} from "../src/core/crypto.js";
import { MappingDecryptError } from "../src/core/errors.js";
import { createMasker } from "../src/index.js";
import { InMemoryStorage } from "../src/storage/index.js";
import type { EncryptedMapping } from "../src/core/types.js";

class MappingCapturingStorage extends InMemoryStorage {
  readonly receivedMappings: EncryptedMapping[] = [];

  async saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void> {
    this.receivedMappings.push(...mappings);
    await super.saveMappings(sessionId, mappings);
  }
}

function saltSegment(encryptedValue: string): string {
  const segment = encryptedValue.split(":")[1];

  if (segment === undefined) {
    throw new Error("encrypted value missing salt segment");
  }

  return segment;
}

describe("crypto: one scrypt derivation per mask call", () => {
  it("shares one salt/key across many values in a single encryption context", () => {
    const secret = Buffer.from("test-secret");
    const context = createEncryptionContext(secret);
    const values = Array.from({ length: 50 }, (_, index) => `value-${index}`);

    const encrypted = values.map((value) => encryptValue(context, value));
    const saltSegments = new Set(encrypted.map(saltSegment));

    expect(saltSegments.size).toBe(1);
    expect([...saltSegments][0]).toBe(context.salt.toString("base64url"));

    // Every ciphertext still round-trips independently, and IVs are not reused.
    const ivSegments = new Set(encrypted.map((value) => value.split(":")[2]));
    expect(ivSegments.size).toBe(values.length);

    const keyCache: DecryptionKeyCache = new Map();
    encrypted.forEach((value, index) => {
      expect(decryptValue(secret, value, keyCache)).toBe(values[index]);
    });
    expect(keyCache.size).toBe(1);
  });

  it("round-trips values encrypted under different salts using a shared decrypt key cache", () => {
    const secret = Buffer.from("test-secret");
    const contextA = createEncryptionContext(secret);
    const contextB = createEncryptionContext(secret);
    expect(contextA.salt.equals(contextB.salt)).toBe(false);

    const encryptedA = encryptValue(contextA, "alpha value");
    const encryptedB = encryptValue(contextB, "beta value");

    const keyCache: DecryptionKeyCache = new Map();
    expect(decryptValue(secret, encryptedA, keyCache)).toBe("alpha value");
    expect(decryptValue(secret, encryptedB, keyCache)).toBe("beta value");
    expect(keyCache.size).toBe(2);
  });

  it("fails closed with the typed decrypt error on a wrong secret", () => {
    const context = createEncryptionContext(Buffer.from("right-secret"));
    const encrypted = encryptValue(context, "sensitive value");

    expect(() => decryptValue(Buffer.from("wrong-secret"), encrypted)).toThrow(MappingDecryptError);
  });
});

describe("createMasker: encryption context reuse end-to-end", () => {
  it("stores mappings from one mask call under a single shared salt", async () => {
    const storage = new MappingCapturingStorage();
    const masker = createMasker({ storage, secret: "test-secret" });

    const fieldCount = 50;
    const fields: Record<string, string> = {};
    const input: Record<string, string> = {};

    for (let i = 0; i < fieldCount; i += 1) {
      const path = `field${i}`;
      fields[path] = "NAME";
      input[path] = `Ahmet Yilmaz ${i}`;
    }

    await masker.mask(input, {
      tenantId: "tenant-a",
      mode: "reversible",
      config: { fields },
    });

    expect(storage.receivedMappings).toHaveLength(fieldCount);
    const saltSegments = new Set(storage.receivedMappings.map((m) => saltSegment(m.encryptedValue)));
    expect(saltSegments.size).toBe(1);
  });

  it("unmasks values from two separate mask calls (different salts) in one session each", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage, secret: "test-secret" });
    const config = { fields: { "customer.name": "NAME" } };

    const firstMask = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      { tenantId: "tenant-a", mode: "reversible", config },
    );
    const secondMask = await masker.mask(
      { customer: { name: "Elif Demir" } },
      { tenantId: "tenant-a", mode: "reversible", config },
    );

    const firstUnmasked = await masker.unmask({
      sessionId: firstMask.sessionId,
      tenantId: "tenant-a",
      data: firstMask.maskedJson,
    });
    const secondUnmasked = await masker.unmask({
      sessionId: secondMask.sessionId,
      tenantId: "tenant-a",
      data: secondMask.maskedJson,
    });

    expect((firstUnmasked.unmaskedJson as { customer: { name: string } }).customer.name).toBe(
      "Ahmet Yilmaz",
    );
    expect((secondUnmasked.unmaskedJson as { customer: { name: string } }).customer.name).toBe(
      "Elif Demir",
    );
  });
});
