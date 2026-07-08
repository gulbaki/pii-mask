import { describe, expect, it } from "vitest";

import { ibanDetector, isValidTrIban } from "../src/detectors/iban.js";
import { phoneDetector } from "../src/detectors/phone.js";
import { plateDetector } from "../src/detectors/plate.js";
import { isValidTckn, tcknDetector } from "../src/detectors/tckn.js";
import { isValidVkn, vknDetector } from "../src/detectors/vkn.js";
import { buildValidTckn, buildValidTrIban, buildValidVkn } from "./helpers/synthetic-pii.js";

describe("tckn detector", () => {
  const validTckn = buildValidTckn([1, 2, 3, 4, 5, 6, 7, 8, 9]);

  it("validates a correct checksum", () => {
    expect(isValidTckn(validTckn)).toBe(true);
  });

  it("rejects an altered checksum digit", () => {
    const broken = validTckn.slice(0, 10) + String((Number(validTckn[10]) + 1) % 10);
    expect(isValidTckn(broken)).toBe(false);
  });

  it("rejects a leading-zero 11-digit run", () => {
    expect(isValidTckn(`0${validTckn.slice(1)}`)).toBe(false);
  });

  it("finds a valid TCKN embedded in text at the right offset", () => {
    const text = `Customer TCKN: ${validTckn} on file.`;
    const start = text.indexOf(validTckn);
    expect(tcknDetector.detect(text)).toEqual([
      { start, end: start + validTckn.length, value: validTckn },
    ]);
  });

  it("does not match text containing an invalid checksum", () => {
    const broken = validTckn.slice(0, 10) + String((Number(validTckn[10]) + 1) % 10);
    expect(tcknDetector.detect(`ID ${broken} end`)).toEqual([]);
  });

  it("does not match a longer digit run containing a valid-looking substring", () => {
    expect(tcknDetector.detect(`${validTckn}9 trailing digit`)).toEqual([]);
  });
});

describe("vkn detector", () => {
  const validVkn = buildValidVkn([1, 2, 3, 4, 5, 6, 7, 8, 9]);

  it("validates a correct checksum", () => {
    expect(isValidVkn(validVkn)).toBe(true);
  });

  it("rejects an altered checksum digit", () => {
    const broken = validVkn.slice(0, 9) + String((Number(validVkn[9]) + 1) % 10);
    expect(isValidVkn(broken)).toBe(false);
  });

  it("finds a valid VKN embedded in text", () => {
    const text = `VKN ${validVkn} kayitli`;
    const start = text.indexOf(validVkn);
    expect(vknDetector.detect(text)).toEqual([
      { start, end: start + validVkn.length, value: validVkn },
    ]);
  });

  it("does not match text containing an invalid checksum", () => {
    const broken = validVkn.slice(0, 9) + String((Number(validVkn[9]) + 1) % 10);
    expect(vknDetector.detect(`Vergi no ${broken} end`)).toEqual([]);
  });

  it("does not match a valid TCKN's 10-digit prefix (digit boundary)", () => {
    const validTckn = buildValidTckn([9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(vknDetector.detect(`TCKN ${validTckn} end`)).toEqual([]);
  });
});

describe("iban detector", () => {
  const validIban = buildValidTrIban("00010", "00094679000012345");

  it("validates a correct TR IBAN checksum", () => {
    expect(isValidTrIban(validIban)).toBe(true);
  });

  it("rejects an altered account digit", () => {
    const lastChar = validIban[validIban.length - 1];
    const alteredChar = lastChar === "0" ? "1" : "0";
    const broken = validIban.slice(0, -1) + alteredChar;
    expect(isValidTrIban(broken)).toBe(false);
  });

  it("detects a compact IBAN embedded in text", () => {
    const text = `IBAN: ${validIban} for payment.`;
    const start = text.indexOf(validIban);
    expect(ibanDetector.detect(text)).toEqual([
      { start, end: start + validIban.length, value: validIban },
    ]);
  });

  it("detects a space-grouped IBAN and reports the value as found in text", () => {
    const grouped = (validIban.match(/.{1,4}/g) ?? []).join(" ");
    const text = `Lutfen ${grouped} hesabina odeyin.`;
    const matches = ibanDetector.detect(text);

    expect(matches).toHaveLength(1);
    expect(matches[0].value).toBe(grouped);
    expect(matches[0].value.replace(/ /g, "")).toBe(validIban);
  });

  it("does not match an IBAN with an invalid checksum", () => {
    const lastChar = validIban[validIban.length - 1];
    const alteredChar = lastChar === "0" ? "1" : "0";
    const broken = validIban.slice(0, -1) + alteredChar;
    expect(ibanDetector.detect(`IBAN ${broken} end`)).toEqual([]);
  });
});

describe("phone detector", () => {
  it.each(["+90 532 123 45 67", "0(212) 345 67 89", "05321234567", "0090 532 123 45 67"])(
    "matches a valid formatted number: %s",
    (sample) => {
      const text = `Call ${sample} now`;
      expect(phoneDetector.detect(text)).toHaveLength(1);
    },
  );

  it("does not match an arbitrary long digit run", () => {
    expect(phoneDetector.detect("Reference number 1234567890123")).toEqual([]);
  });

  it("does not match a prefix with an invalid area/mobile leading digit", () => {
    expect(phoneDetector.detect("0123 456 78 90 is not a phone number")).toEqual([]);
  });
});

describe("plate detector", () => {
  it.each(["34 ABC 123", "34ABC123", "06 A 1234"])("matches a valid plate format: %s", (sample) => {
    expect(plateDetector.detect(`Plaka ${sample} tespit edildi.`)).toHaveLength(1);
  });

  it("does not match an invalid province code", () => {
    expect(plateDetector.detect("123 AB 12 gecersiz plaka")).toEqual([]);
  });

  it("does not match a digits-only run with no letters", () => {
    expect(plateDetector.detect("34 56 123 sadece rakam")).toEqual([]);
  });
});
