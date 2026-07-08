import { describe, expect, it } from "vitest";
import { maskJson, maskJsonInternal } from "../src/core/mask.js";

describe("maskJson", () => {
  it("masks nested direct fields without mutating input", () => {
    const input = {
      customer: {
        name: "Ahmet Yilmaz",
        age: 42,
      },
      claim: {
        description: "Leave untouched",
      },
    };
    const before = structuredClone(input);

    const result = maskJson(input, {
      tenantId: "tenant-a",
      mode: "reversible",
      config: {
        fields: {
          "customer.name": "NAME",
          "customer.age": "POLICY_NO",
        },
      },
    });

    expect(result.maskedJson).toMatchObject({
      customer: {
        name: expect.stringMatching(/^\{\{PII:NAME:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/),
        age: expect.stringMatching(
          /^\{\{PII:POLICY_NO:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/,
        ),
      },
      claim: {
        description: "Leave untouched",
      },
    });
    expect(input).toEqual(before);
    expect(result.report).toEqual({
      maskedFields: {
        NAME: 1,
        POLICY_NO: 1,
      },
      warnings: [],
    });
  });

  it("masks array-of-object paths and arrays of primitives", () => {
    const result = maskJson(
      {
        documents: [
          { invoiceNo: "INV-1", amount: 100 },
          { invoiceNo: "INV-2", amount: 200 },
          { amount: 300 },
        ],
        notes: ["Call Ahmet", "Call Ayse"],
      },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "documents[].invoiceNo": "INVOICE_NO",
            "notes[]": "NAME",
          },
        },
      },
    );

    expect(result.maskedJson).toMatchObject({
      documents: [
        {
          invoiceNo: expect.stringMatching(
            /^\{\{PII:INVOICE_NO:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/,
          ),
          amount: 100,
        },
        {
          invoiceNo: expect.stringMatching(
            /^\{\{PII:INVOICE_NO:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/,
          ),
          amount: 200,
        },
        {
          amount: 300,
        },
      ],
      notes: [
        expect.stringMatching(/^\{\{PII:NAME:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/),
        expect.stringMatching(/^\{\{PII:NAME:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\}$/),
      ],
    });
    expect(result.report.maskedFields).toEqual({
      INVOICE_NO: 2,
      NAME: 2,
    });
    expect(result.report.warnings).toEqual([]);
  });

  it("uses one token for the same type and value across repeated direct fields", () => {
    const result = maskJsonInternal(
      {
        customer: {
          name: "Ahmet Yilmaz",
          alias: "Ahmet Yilmaz",
        },
        insured: {
          name: "Ahmet Yilmaz",
        },
        contacts: [{ name: "Ahmet Yilmaz" }, { name: "Ahmet Yilmaz" }],
      },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
            "customer.alias": "NAME",
            "insured.name": "NAME",
            "contacts[].name": "NAME",
          },
        },
      },
    );

    const masked = result.maskedJson as {
      customer: { name: string; alias: string };
      insured: { name: string };
      contacts: Array<{ name: string }>;
    };
    const tokens = [
      masked.customer.name,
      masked.customer.alias,
      masked.insured.name,
      masked.contacts[0]?.name,
      masked.contacts[1]?.name,
    ];

    expect(new Set(tokens).size).toBe(1);
    expect(result.mappings).toEqual([
      {
        token: tokens[0],
        fieldType: "NAME",
        jsonPath: "customer.name",
        value: "Ahmet Yilmaz",
      },
    ]);
    expect(result.report.maskedFields).toEqual({ NAME: 5 });
  });

  it("skips missing paths silently", () => {
    const result = maskJson(
      { customer: { id: "C-1" } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: {
            "customer.name": "NAME",
            "documents[].invoiceNo": "INVOICE_NO",
          },
        },
      },
    );

    expect(result.maskedJson).toEqual({ customer: { id: "C-1" } });
    expect(result.report).toEqual({
      maskedFields: {},
      warnings: [],
    });
  });

  it("warns without values when an object is found at a masked leaf path", () => {
    const rawValue = "Ahmet Yilmaz";
    const result = maskJson(
      {
        customer: {
          name: {
            raw: rawValue,
          },
        },
      },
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

    expect(result.maskedJson).toEqual({
      customer: {
        name: {
          raw: rawValue,
        },
      },
    });
    expect(result.report.maskedFields).toEqual({});
    expect(result.report.warnings).toHaveLength(1);
    expect(result.report.warnings[0]).toContain("customer.name");
    expect(result.report.warnings[0]).toContain("1");
    expect(result.report.warnings[0]).not.toContain(rawValue);
  });

  it("warns and leaves arrays unmasked when an array is found at a masked leaf path", () => {
    const result = maskJson(
      {
        customer: {
          name: ["Ahmet Yilmaz", "Ayse Demir"],
        },
      },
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

    expect(result.maskedJson).toEqual({
      customer: {
        name: ["Ahmet Yilmaz", "Ayse Demir"],
      },
    });
    expect(result.report.maskedFields).toEqual({});
    expect(result.report.warnings).toEqual([
      "Masked path customer.name contained object or array value 1 time(s)",
    ]);
  });
});
