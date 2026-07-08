import type { PiiType } from "../core/types.js";
import type { Detector } from "./detector.interface.js";
import { ibanDetector } from "./iban.js";
import { phoneDetector } from "./phone.js";
import { plateDetector } from "./plate.js";
import { tcknDetector } from "./tckn.js";
import { vknDetector } from "./vkn.js";

export type { Detector, DetectorMatch } from "./detector.interface.js";
export { ibanDetector, isValidTrIban } from "./iban.js";
export { phoneDetector } from "./phone.js";
export { plateDetector } from "./plate.js";
export { isValidTckn, tcknDetector } from "./tckn.js";
export { isValidVkn, vknDetector } from "./vkn.js";

export const builtInDetectors: readonly Detector[] = [
  tcknDetector,
  vknDetector,
  ibanDetector,
  phoneDetector,
  plateDetector,
];

/**
 * Plug-in registry mapping a PII type to the detector that scans for it.
 * Custom detectors are supplied per mask call via `MaskOptions.detectors`
 * (see `createDetectorRegistry`) — no edits to this file are needed to add
 * one. A custom detector registered under a built-in type's name overrides
 * the built-in.
 */
export class DetectorRegistry {
  private readonly detectors = new Map<PiiType, Detector>();

  register(detector: Detector): void {
    this.detectors.set(detector.type, detector);
  }

  get(type: PiiType): Detector | undefined {
    return this.detectors.get(type);
  }

  has(type: PiiType): boolean {
    return this.detectors.has(type);
  }
}

/**
 * Builds a registry seeded with the built-in detectors plus any custom ones
 * supplied by the caller (e.g. `MaskOptions.detectors`).
 */
export function createDetectorRegistry(customDetectors: readonly Detector[] = []): DetectorRegistry {
  const registry = new DetectorRegistry();

  for (const detector of builtInDetectors) {
    registry.register(detector);
  }

  for (const detector of customDetectors) {
    registry.register(detector);
  }

  return registry;
}
