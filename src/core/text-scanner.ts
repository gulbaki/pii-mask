import type { DetectorRegistry } from "../detectors/index.js";
import type { PiiType } from "./types.js";

export interface TextMatch {
  start: number;
  end: number;
  value: string;
  type: PiiType;
}

/**
 * Runs every detector configured for a scanTextFields path over `text` and
 * resolves overlaps: the longest match wins; ties are broken by the order
 * the detector's type appears in `types` (the config array for that path).
 * Types with no registered detector are reported via `onUnavailableDetector`
 * and otherwise skipped.
 */
export function findTextMatches(
  text: string,
  types: PiiType[],
  registry: DetectorRegistry,
  onUnavailableDetector: (type: PiiType) => void,
): TextMatch[] {
  const candidates: Array<TextMatch & { order: number }> = [];

  types.forEach((type, order) => {
    const detector = registry.get(type);

    if (detector === undefined) {
      onUnavailableDetector(type);
      return;
    }

    for (const match of detector.detect(text)) {
      candidates.push({ start: match.start, end: match.end, value: match.value, type, order });
    }
  });

  return resolveOverlaps(candidates);
}

function resolveOverlaps(candidates: Array<TextMatch & { order: number }>): TextMatch[] {
  const byPriority = [...candidates].sort((a, b) => {
    const lengthA = a.end - a.start;
    const lengthB = b.end - b.start;
    if (lengthA !== lengthB) {
      return lengthB - lengthA; // longest first
    }
    if (a.order !== b.order) {
      return a.order - b.order; // then config-array order
    }
    return a.start - b.start;
  });

  const accepted: TextMatch[] = [];

  for (const candidate of byPriority) {
    const overlapsAccepted = accepted.some(
      (existing) => existing.start < candidate.end && candidate.start < existing.end,
    );

    if (!overlapsAccepted) {
      accepted.push({
        start: candidate.start,
        end: candidate.end,
        value: candidate.value,
        type: candidate.type,
      });
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

/**
 * Splices replacement tokens for each match into `text`, preserving
 * everything outside the matched ranges byte-for-byte. `matches` must be
 * sorted ascending by `start` and non-overlapping (as returned by
 * `findTextMatches`).
 */
export function spliceMatches(
  text: string,
  matches: TextMatch[],
  replace: (match: TextMatch) => string,
): string {
  let result = "";
  let cursor = 0;

  for (const match of matches) {
    result += text.slice(cursor, match.start);
    result += replace(match);
    cursor = match.end;
  }

  result += text.slice(cursor);
  return result;
}
