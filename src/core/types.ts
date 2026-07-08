import type { Detector } from "../detectors/detector.interface.js";

export type BuiltInPiiType =
  | "NAME"
  | "TCKN"
  | "VKN"
  | "IBAN"
  | "PHONE"
  | "PLATE"
  | "ADDRESS"
  | "POLICY_NO"
  | "INVOICE_NO";

export type PiiType = BuiltInPiiType | (string & {});

export type MaskMode = "reversible" | "irreversible";

export interface MaskConfig {
  fields?: Record<string, PiiType>;
  scanTextFields?: Record<string, PiiType[]>;
}

export interface PathSegment {
  key: string;
  array?: true;
}

export interface CompiledFieldConfig {
  path: string;
  segments: PathSegment[];
  type: PiiType;
}

export interface CompiledScanTextFieldConfig {
  path: string;
  segments: PathSegment[];
  types: PiiType[];
}

export interface CompiledConfig {
  fields: CompiledFieldConfig[];
  scanTextFields: CompiledScanTextFieldConfig[];
}

export interface MaskOptions {
  tenantId: string;
  mode: MaskMode;
  config: MaskConfig;
  ttlSeconds?: number;
  /**
   * Extra detectors to use for this mask call, in addition to the built-in
   * ones. A custom detector whose `type` matches a built-in overrides it.
   * This is the extension point for scanTextFields types that have no
   * built-in detector (e.g. a project-specific ID format) — no library code
   * needs to change to add one.
   */
  detectors?: Detector[];
}

export interface MaskReport {
  maskedFields: Record<string, number>;
  warnings: string[];
}

export interface MaskResult {
  sessionId: string;
  maskedJson: unknown;
  report: MaskReport;
}

export interface TokenMapping {
  token: string;
  fieldType: PiiType;
  jsonPath: string;
  value: string;
}

export interface UnmaskInput {
  sessionId: string;
  data: unknown;
  tenantId?: string;
}

export interface UnmaskResult {
  unmaskedJson: unknown;
  warnings: string[];
}

export type { EncryptedMapping, StorageAdapter, StorageSession } from "../storage/storage.interface.js";
