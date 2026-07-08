import type { PiiType } from "../core/types.js";

/**
 * A single match found by a detector inside a free-text string.
 * `start`/`end` are string indices (end-exclusive); `value` is the exact
 * substring `text.slice(start, end)`, reported as found (no normalization).
 */
export interface DetectorMatch {
  start: number;
  end: number;
  value: string;
}

/**
 * Plug-in contract for text-scanning detectors. Detectors are deterministic
 * (regex + checksum, no ML/NLP) and must not report matches with invalid
 * checksums where a checksum applies.
 */
export interface Detector {
  type: PiiType;
  detect(text: string): DetectorMatch[];
}
