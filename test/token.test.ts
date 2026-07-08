import { describe, expect, it } from "vitest";
import {
  TOKEN_REGEX,
  formatToken,
  generateTokenId,
  parseToken,
} from "../src/core/token.js";

const crockfordBase32 = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$/;

describe("token helpers", () => {
  it("formats and parses a token round trip", () => {
    const token = formatToken("NAME", "01J4Z7Q9K3D8");
    const match = [...token.matchAll(TOKEN_REGEX)][0];

    expect(token).toBe("{{PII:NAME:01J4Z7Q9K3D8}}");
    expect(match?.groups).toMatchObject({
      type: "NAME",
      id: "01J4Z7Q9K3D8",
    });
    expect(parseToken(token)).toEqual({
      type: "NAME",
      id: "01J4Z7Q9K3D8",
      token,
    });
  });

  it("extracts multiple tokens from arbitrary text and ignores non-tokens", () => {
    const text =
      "A {{PII:NAME:01J4Z7Q9K3D8}} B [NAME_001] C {{PII:TCKN:01J4Z7Q9N6VA}}";

    const matches = [...text.matchAll(TOKEN_REGEX)].map((match) => ({
      token: match[0],
      type: match.groups?.type,
      id: match.groups?.id,
    }));

    expect(matches).toEqual([
      {
        token: "{{PII:NAME:01J4Z7Q9K3D8}}",
        type: "NAME",
        id: "01J4Z7Q9K3D8",
      },
      {
        token: "{{PII:TCKN:01J4Z7Q9N6VA}}",
        type: "TCKN",
        id: "01J4Z7Q9N6VA",
      },
    ]);
  });

  it("generates 10k unique 12-character Crockford Base32 IDs", () => {
    const ids = new Set<string>();

    for (let index = 0; index < 10_000; index += 1) {
      const id = generateTokenId();
      expect(id).toMatch(crockfordBase32);
      ids.add(id);
    }

    expect(ids.size).toBe(10_000);
  });

  it("rejects malformed complete token strings", () => {
    expect(parseToken("prefix {{PII:NAME:01J4Z7Q9K3D8}}")).toBeNull();
    expect(parseToken("{{PII:NAME:01J4Z7Q9K3DU}}")).toBeNull();
    expect(parseToken("{{PII::01J4Z7Q9K3D8}}")).toBeNull();
  });
});
