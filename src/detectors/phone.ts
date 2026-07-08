import type { Detector, DetectorMatch } from "./detector.interface.js";

// Turkish national significant number is always 10 digits, starting with
// 2-4 (landline area code) or 5 (mobile), after a +90 / 0090 / 0 prefix.
// Digit boundaries on both ends keep this from matching inside longer
// digit runs; separators (space/dash/dot, optional parens around the area
// code) are conservative and match the examples in the spec.
const PHONE_PATTERN =
  /(?<![0-9])(?:\+90|0090|0)[ .-]?\(?([2-5][0-9]{2})\)?[ .-]?([0-9]{3})[ .-]?([0-9]{2})[ .-]?([0-9]{2})(?![0-9])/g;

export const phoneDetector: Detector = {
  type: "PHONE",
  detect(text: string): DetectorMatch[] {
    const matches: DetectorMatch[] = [];
    PHONE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = PHONE_PATTERN.exec(text)) !== null) {
      matches.push({ start: match.index, end: match.index + match[0].length, value: match[0] });
    }

    return matches;
  },
};
