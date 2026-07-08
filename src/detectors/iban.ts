import type { Detector, DetectorMatch } from "./detector.interface.js";

// Anchor on "TR" immediately followed by a digit (the two numeric check
// digits), then a manual scan below groups the rest allowing single spaces.
const IBAN_ANCHOR_PATTERN = /TR(?=[0-9])/g;
const IBAN_COMPACT_LENGTH = 26; // "TR" + 2 check digits + 5-digit bank code + 17 alphanumeric
const IBAN_SHAPE_PATTERN = /^TR[0-9]{2}[0-9]{5}[0-9A-Z]{17}$/;
const ALNUM_PATTERN = /[0-9A-Z]/;
const WORD_CHAR_PATTERN = /[0-9A-Za-z]/;

/**
 * ISO 7064 mod-97-10 check for a compact (no spaces) TR IBAN: rearrange by
 * moving the first 4 characters (country + check digits) to the end,
 * convert letters to numbers (A=10..Z=35), and verify the result mod 97 === 1.
 */
export function isValidTrIban(compact: string): boolean {
  if (!IBAN_SHAPE_PATTERN.test(compact)) {
    return false;
  }

  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;

  for (const char of rearranged) {
    const digits = /[0-9]/.test(char) ? char : String(char.charCodeAt(0) - 55);
    for (const digit of digits) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }

  return remainder === 1;
}

export const ibanDetector: Detector = {
  type: "IBAN",
  detect(text: string): DetectorMatch[] {
    const matches: DetectorMatch[] = [];
    IBAN_ANCHOR_PATTERN.lastIndex = 0;
    let anchor: RegExpExecArray | null;

    while ((anchor = IBAN_ANCHOR_PATTERN.exec(text)) !== null) {
      const start = anchor.index;
      let cursor = start;
      let compact = "";
      let pendingSpace = false;

      while (cursor < text.length && compact.length < IBAN_COMPACT_LENGTH) {
        const char = text[cursor];

        if (ALNUM_PATTERN.test(char)) {
          compact += char;
          pendingSpace = false;
          cursor++;
        } else if (char === " " && !pendingSpace && compact.length > 0) {
          pendingSpace = true;
          cursor++;
        } else {
          break;
        }
      }

      if (pendingSpace) {
        // Trailing space wasn't followed by more IBAN characters; it isn't
        // part of the match.
        cursor--;
      }

      const nextChar = text[cursor];
      const hasBoundary = nextChar === undefined || !WORD_CHAR_PATTERN.test(nextChar);

      if (compact.length === IBAN_COMPACT_LENGTH && hasBoundary && isValidTrIban(compact)) {
        matches.push({ start, end: cursor, value: text.slice(start, cursor) });
      }
    }

    return matches;
  },
};
