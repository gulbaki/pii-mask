import type { MaskMode, PiiType } from "../core/types.js";

export interface EncryptedMapping {
  token: string;
  fieldType: PiiType;
  jsonPath: string;
  encryptedValue: string;
  valueHash: string;
  createdAt: string;
}

export interface StorageSession {
  sessionId: string;
  tenantId: string;
  mode: MaskMode;
  inputHash: string;
  ttlSeconds?: number;
}

export interface StorageAdapter {
  createSession(session: StorageSession): Promise<void>;
  saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void>;
  getMappings(sessionId: string, tenantId?: string): Promise<EncryptedMapping[]>;
  deleteSession(sessionId: string): Promise<void>;
  purgeExpired(): Promise<number>;
}
