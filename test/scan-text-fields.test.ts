import { describe, expect, it } from "vitest";

import { maskJson, maskJsonInternal } from "../src/core/mask.js";
import { TOKEN_REGEX } from "../src/core/token.js";
import type { Detector } from "../src/detectors/detector.interface.js";
import { buildValidTckn } from "./helpers/synthetic-pii.js";

describe("scanTextFields", () => {
  it("masks the spec example: PLATE replaced, surrounding text intact, one-time NAME warning", () => {
    const result = maskJson(
      { claim: { description: "Ahmet Yılmaz 34 ABC 123 plakalı araçla kaza yaptı." } },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          scanTextFields: {
            "claim.description": ["NAME", "PLATE"],
          },
        },
      },
    );

    const description = (result.maskedJson as { claim: { description: string } }).claim.description;

    expect(description).toMatch(
      /^Ahmet Yılmaz \{\{PII:PLATE:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\} plakalı araçla kaza yaptı\.$/,
    );
    expect(result.report.maskedFields).toEqual({ PLATE: 1 });
    expect(result.report.warnings).toEqual([
      "detector not available: NAME (direct field masking still applies)",
    ]);
  });

  it("only warns once for a missing detector across multiple matches", () => {
    const result = maskJson(
      {
        notes: ["Ahmet Yilmaz called.", "Ayse Demir called too."],
      },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          scanTextFields: {
            "notes[]": ["NAME"],
          },
        },
      },
    );

    expect(result.report.warnings).toEqual([
      "detector not available: NAME (direct field masking still applies)",
    ]);
    expect(result.report.maskedFields).toEqual({});
  });

  it("gives a TCKN found in scanned text the same token as the same TCKN in a direct field", () => {
    const tckn = buildValidTckn([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const result = maskJsonInternal(
      {
        customer: { tckn },
        claim: { description: `Sigortali TCKN ${tckn} numarali kisi kaza yapti.` },
      },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          fields: { "customer.tckn": "TCKN" },
          scanTextFields: { "claim.description": ["TCKN"] },
        },
      },
    );

    const maskedJson = result.maskedJson as {
      customer: { tckn: string };
      claim: { description: string };
    };
    const directToken = maskedJson.customer.tckn;
    const textMatches = [...maskedJson.claim.description.matchAll(TOKEN_REGEX)];

    expect(textMatches).toHaveLength(1);
    expect(textMatches[0][0]).toBe(directToken);
    expect(result.mappings).toHaveLength(1);
    expect(result.report.maskedFields).toEqual({ TCKN: 2 });
  });

  it("does not scan text at paths outside scanTextFields", () => {
    const tckn = buildValidTckn([9, 8, 7, 6, 5, 4, 3, 2, 1]);

    const result = maskJson(
      {
        claim: { description: `TCKN ${tckn} burada.` },
        other: { note: `TCKN ${tckn} burada da var.` },
      },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          scanTextFields: { "claim.description": ["TCKN"] },
        },
      },
    );

    const maskedJson = result.maskedJson as {
      claim: { description: string };
      other: { note: string };
    };

    expect(maskedJson.claim.description).toMatch(TOKEN_REGEX);
    expect(maskedJson.other.note).toBe(`TCKN ${tckn} burada da var.`);
    expect(result.report.maskedFields).toEqual({ TCKN: 1 });
  });

  it("resolves overlapping matches by longest match, then by config-array order for ties", () => {
    const longDetector: Detector = {
      type: "LONG_MATCH",
      detect(text) {
        const idx = text.indexOf("1234567");
        return idx === -1 ? [] : [{ start: idx, end: idx + 7, value: "1234567" }];
      },
    };
    const shortDetector: Detector = {
      type: "SHORT_MATCH",
      detect(text) {
        const idx = text.indexOf("234");
        return idx === -1 ? [] : [{ start: idx, end: idx + 3, value: "234" }];
      },
    };
    const tieFirst: Detector = {
      type: "TIE_FIRST",
      detect(text) {
        const idx = text.indexOf("9999");
        return idx === -1 ? [] : [{ start: idx, end: idx + 4, value: "9999" }];
      },
    };
    const tieSecond: Detector = {
      type: "TIE_SECOND",
      detect(text) {
        const idx = text.indexOf("9999");
        return idx === -1 ? [] : [{ start: idx, end: idx + 4, value: "9999" }];
      },
    };

    const result = maskJson(
      { note: "code 1234567 and 9999 done" },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: {
          scanTextFields: {
            note: ["SHORT_MATCH", "LONG_MATCH", "TIE_FIRST", "TIE_SECOND"],
          },
        },
        detectors: [longDetector, shortDetector, tieFirst, tieSecond],
      },
    );

    const note = (result.maskedJson as { note: string }).note;

    expect(note).toContain("{{PII:LONG_MATCH:");
    expect(note).not.toContain("SHORT_MATCH");
    expect(note).toContain("{{PII:TIE_FIRST:");
    expect(note).not.toContain("TIE_SECOND");
    expect(result.report.maskedFields).toEqual({ LONG_MATCH: 1, TIE_FIRST: 1 });
  });

  it("masks text using a custom detector registered without editing library code", () => {
    const orderIdDetector: Detector = {
      type: "ORDER_ID",
      detect(text) {
        const matches: Array<{ start: number; end: number; value: string }> = [];
        const pattern = /ORD-[0-9]{4}/g;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text)) !== null) {
          matches.push({ start: match.index, end: match.index + match[0].length, value: match[0] });
        }
        return matches;
      },
    };

    const result = maskJson(
      { note: "Reference ORD-4821 needs review" },
      {
        tenantId: "tenant-a",
        mode: "reversible",
        config: { scanTextFields: { note: ["ORDER_ID"] } },
        detectors: [orderIdDetector],
      },
    );

    const note = (result.maskedJson as { note: string }).note;

    expect(note).toMatch(
      /^Reference \{\{PII:ORDER_ID:[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}\}\} needs review$/,
    );
    expect(result.report.maskedFields).toEqual({ ORDER_ID: 1 });
  });
});
