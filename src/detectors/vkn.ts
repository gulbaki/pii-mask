import type { Detector, DetectorMatch } from "./detector.interface.js";

// 10 digits, isolated from adjacent digits (an 11-digit TCKN never yields a
// spurious 10-digit VKN substring match because of this boundary).
const VKN_PATTERN = /(?<![0-9])[0-9]{10}(?![0-9])/g;

/**
 * VKN (Turkish tax ID) checksum: for each of the first 9 digits (0-indexed
 * position i), compute tmp = (digit + (9 - i)) mod 10; contribution is 9 if
 * tmp is 0, otherwise (tmp * 2^(9-i)) mod 9 (9 if that is 0). The 10th digit
 * must equal (10 - (sum of contributions mod 10)) mod 10.
 */
export function isValidVkn(value: string): boolean {
  if (!/^[0-9]{10}$/.test(value)) {
    return false;
  }

  const digits = value.split("").map(Number);
  let sum = 0;

  for (let i = 0; i < 9; i++) {
    const tmp = (digits[i] + (9 - i)) % 10;
    let contribution = tmp === 0 ? 9 : (tmp * 2 ** (9 - i)) % 9;
    if (contribution === 0) {
      contribution = 9;
    }
    sum += contribution;
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === digits[9];
}

export const vknDetector: Detector = {
  type: "VKN",
  detect(text: string): DetectorMatch[] {
    const matches: DetectorMatch[] = [];
    VKN_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = VKN_PATTERN.exec(text)) !== null) {
      const value = match[0];
      if (isValidVkn(value)) {
        matches.push({ start: match.index, end: match.index + value.length, value });
      }
    }

    return matches;
  },
};
