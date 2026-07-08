import type { Detector, DetectorMatch } from "./detector.interface.js";

// Province code 01-81, 1-3 uppercase letters, 2-4 digits, optional spaces.
// Word boundaries on both ends stop this from matching digits/letters
// embedded in a longer alphanumeric run.
const PLATE_PATTERN =
  /(?<![0-9A-Za-z])(?:0[1-9]|[1-7][0-9]|8[01])[ ]?[A-Z]{1,3}[ ]?[0-9]{2,4}(?![0-9A-Za-z])/g;

export const plateDetector: Detector = {
  type: "PLATE",
  detect(text: string): DetectorMatch[] {
    const matches: DetectorMatch[] = [];
    PLATE_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = PLATE_PATTERN.exec(text)) !== null) {
      matches.push({ start: match.index, end: match.index + match[0].length, value: match[0] });
    }

    return matches;
  },
};
