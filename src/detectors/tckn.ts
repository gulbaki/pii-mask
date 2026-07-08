import type { Detector, DetectorMatch } from "./detector.interface.js";

// 11 digits, first digit non-zero, isolated from adjacent digits so a
// detector never matches part of a longer number.
const TCKN_PATTERN = /(?<![0-9])[1-9][0-9]{10}(?![0-9])/g;

/**
 * Official TCKN (Turkish national ID) checksum:
 * 10th digit = ((sum of digits 1,3,5,7,9) * 7 - (sum of digits 2,4,6,8)) mod 10
 * 11th digit = (sum of first 10 digits) mod 10
 */
export function isValidTckn(value: string): boolean {
  if (!/^[1-9][0-9]{10}$/.test(value)) {
    return false;
  }

  const digits = value.split("").map(Number);
  const oddSum = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const evenSum = digits[1] + digits[3] + digits[5] + digits[7];
  const tenthDigit = normalizeMod10(oddSum * 7 - evenSum);

  if (tenthDigit !== digits[9]) {
    return false;
  }

  const sumFirstTen = digits.slice(0, 10).reduce((sum, digit) => sum + digit, 0);
  const eleventhDigit = sumFirstTen % 10;
  return eleventhDigit === digits[10];
}

function normalizeMod10(value: number): number {
  return ((value % 10) + 10) % 10;
}

export const tcknDetector: Detector = {
  type: "TCKN",
  detect(text: string): DetectorMatch[] {
    const matches: DetectorMatch[] = [];
    TCKN_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = TCKN_PATTERN.exec(text)) !== null) {
      const value = match[0];
      if (isValidTckn(value)) {
        matches.push({ start: match.index, end: match.index + value.length, value });
      }
    }

    return matches;
  },
};
