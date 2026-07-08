import { describe, expect, it } from "vitest";
import { compileConfig } from "../src/core/config.js";

describe("compileConfig", () => {
  it("compiles valid direct and scan-text config", () => {
    const compiled = compileConfig({
      fields: {
        "customer.name": "NAME",
        "payment.iban": "IBAN",
      },
      scanTextFields: {
        "claim.description": ["TCKN", "PHONE"],
      },
    });

    expect(compiled.fields).toEqual([
      {
        path: "customer.name",
        type: "NAME",
        segments: [{ key: "customer" }, { key: "name" }],
      },
      {
        path: "payment.iban",
        type: "IBAN",
        segments: [{ key: "payment" }, { key: "iban" }],
      },
    ]);
    expect(compiled.scanTextFields).toEqual([
      {
        path: "claim.description",
        types: ["TCKN", "PHONE"],
        segments: [{ key: "claim" }, { key: "description" }],
      },
    ]);
  });

  it("compiles nested array path segments", () => {
    const compiled = compileConfig({
      fields: {
        "a.b[].c": "INVOICE_NO",
      },
      scanTextFields: {
        "notes[]": ["NAME", "ADDRESS"],
      },
    });

    expect(compiled.fields[0]?.segments).toEqual([
      { key: "a" },
      { key: "b", array: true },
      { key: "c" },
    ]);
    expect(compiled.scanTextFields[0]?.segments).toEqual([
      { key: "notes", array: true },
    ]);
  });

  it("rejects unknown top-level config keys", () => {
    expect(() =>
      compileConfig({
        fields: {},
        unsupported: {},
      }),
    ).toThrow(/unsupported/);
  });

  it("rejects invalid config shape without echoing field values", () => {
    const rawSecretValue = "Ahmet Yilmaz 11111111110";
    const invalidValue = { raw: rawSecretValue };

    expect(() =>
      compileConfig({
        fields: {
          "customer.name": invalidValue,
        },
      }),
    ).toThrow(/config\.fields\.customer\.name/);

    try {
      compileConfig({
        fields: {
          "customer.name": invalidValue,
        },
      });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain(rawSecretValue);
    }
  });

  it("rejects invalid path syntax with path text in the error", () => {
    expect(() =>
      compileConfig({
        fields: {
          "customer..name": "NAME",
        },
      }),
    ).toThrow(/customer\.\.name/);
  });
});
