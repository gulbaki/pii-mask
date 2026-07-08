import { describe, expect, it, vi } from "vitest";

import { createMasker } from "../src/index.js";
import { InMemoryStorage } from "../src/storage/index.js";
import type { EncryptedMapping, StorageAdapter } from "../src/core/types.js";

class BoundaryAssertingStorage extends InMemoryStorage {
  readonly receivedMappings: EncryptedMapping[] = [];

  async saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void> {
    this.receivedMappings.push(...mappings);
    for (const mapping of mappings) {
      expect(JSON.stringify(mapping)).not.toContain("Ahmet Yilmaz");
      expect(JSON.stringify(mapping)).not.toContain("555-0101");
    }

    await super.saveMappings(sessionId, mappings);
  }
}

describe("M4 reversible storage and unmasking", () => {
  it("round-trips masked values embedded in new response sentences", async () => {
    const storage = new BoundaryAssertingStorage();
    const masker = createMasker({ storage, secret: "test-secret" });

    const masked = await masker.mask(
      {
        customer: {
          name: "Ahmet Yilmaz",
          phone: "555-0101",
        },
      },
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

    const maskedJson = masked.maskedJson as { customer: { name: string; phone: string } };
    const llmResponse = {
      summary: `Policyholder ${maskedJson.customer.name} can be reached at ${maskedJson.customer.phone}.`,
      nested: [`Keep ${maskedJson.customer.name} in the audit note.`],
    };

    const unmasked = await masker.unmask({
      sessionId: masked.sessionId,
      tenantId: "tenant-a",
      data: llmResponse,
    });

    expect(unmasked).toEqual({
      unmaskedJson: {
        summary: "Policyholder Ahmet Yilmaz can be reached at 555-0101.",
        nested: ["Keep Ahmet Yilmaz in the audit note."],
      },
      warnings: [],
    });
    expect(storage.receivedMappings).toHaveLength(2);
    expect(storage.receivedMappings.every((mapping) => mapping.encryptedValue.length > 0)).toBe(
      true,
    );
  });

  it("persists nothing in irreversible mode and unmask fails cleanly", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage, secret: "test-secret" });

    const masked = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      {
        tenantId: "tenant-a",
        mode: "irreversible",
        config: {
          fields: {
            "customer.name": "NAME",
          },
        },
      },
    );

    await expect(storage.getMappings(masked.sessionId)).rejects.toThrow(/Unknown session/);
    await expect(masker.unmask({ sessionId: masked.sessionId, data: masked.maskedJson })).rejects.toThrow(
      /Unknown session/,
    );
  });

  it("does not require a secret for irreversible masking", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage });

    const masked = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      {
        tenantId: "tenant-a",
        mode: "irreversible",
        config: {
          fields: {
            "customer.name": "NAME",
          },
        },
      },
    );

    await expect(masker.unmask({ sessionId: masked.sessionId, data: masked.maskedJson })).rejects.toThrow(
      /Unknown session/,
    );
  });

  it("fails closed after TTL expiry and purgeExpired removes expired sessions", async () => {
    vi.useFakeTimers();
    try {
      const storage = new InMemoryStorage();
      const masker = createMasker({ storage, secret: "test-secret" });

      const masked = await masker.mask(
        { customer: { name: "Ahmet Yilmaz" } },
        {
          tenantId: "tenant-a",
          mode: "reversible",
          ttlSeconds: 1,
          config: {
            fields: {
              "customer.name": "NAME",
            },
          },
        },
      );

      vi.advanceTimersByTime(1_100);

      await expect(masker.unmask({ sessionId: masked.sessionId, data: masked.maskedJson })).rejects.toThrow(
        /expired/i,
      );
      await expect(storage.getMappings(masked.sessionId)).rejects.toThrow(/expired/i);
      expect(await storage.purgeExpired()).toBe(1);
      await expect(storage.getMappings(masked.sessionId)).rejects.toThrow(/Unknown session/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed on tenant mismatch", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage, secret: "test-secret" });

    const masked = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
          },
        },
      },
    );

    await expect(
      masker.unmask({ sessionId: masked.sessionId, tenantId: "tenant-b", data: masked.maskedJson }),
    ).rejects.toThrow(/tenant/i);
  });

  it("keeps unknown tokens unchanged and returns token-only warnings", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage, secret: "test-secret" });

    const masked = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
          },
        },
      },
    );

    const unknownToken = "{{PII:NAME:01J4Z7Q9K3D8}}";
    const unmasked = await masker.unmask({
      sessionId: masked.sessionId,
      tenantId: "tenant-a",
      data: {
        message: `Known ${(masked.maskedJson as { customer: { name: string } }).customer.name}; unknown ${unknownToken}.`,
      },
    });

    expect((unmasked.unmaskedJson as { message: string }).message).toContain(unknownToken);
    expect(unmasked.warnings).toEqual([`Unknown token ${unknownToken}`]);
    expect(unmasked.warnings.join(" ")).not.toContain("Ahmet Yilmaz");
  });

  it("never exposes the internal mappings array on the resolved mask result, in either mode", async () => {
    const storage = new InMemoryStorage();
    const masker = createMasker({ storage, secret: "test-secret" });
    const config = { fields: { "customer.name": "NAME" } };

    const reversible = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      { tenantId: "tenant-a", mode: "reversible", config },
    );
    const irreversible = await masker.mask(
      { customer: { name: "Ahmet Yilmaz" } },
      { tenantId: "tenant-a", mode: "irreversible", config },
    );

    for (const result of [reversible, irreversible]) {
      expect(Object.keys(result)).not.toContain("mappings");
      expect("mappings" in result).toBe(false);
      expect(JSON.stringify(result)).not.toContain("Ahmet Yilmaz");
    }
  });

  it("requires a secret for reversible masking", async () => {
    const masker = createMasker({ storage: new InMemoryStorage(), secret: "" });

    await expect(
      masker.mask(
        { customer: { name: "Ahmet Yilmaz" } },
        {
          tenantId: "tenant-a",
          mode: "reversible",
          config: {
            fields: {
              "customer.name": "NAME",
            },
          },
        },
      ),
    ).rejects.toThrow(/MASKING_SECRET|secret/i);
  });
});

describe("StorageAdapter type", () => {
  it("accepts encrypted mappings, not plaintext token mappings", () => {
    const storage: StorageAdapter = new InMemoryStorage();

    expect(storage).toBeInstanceOf(InMemoryStorage);
  });
});
