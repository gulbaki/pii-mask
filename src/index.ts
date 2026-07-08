import { createEncryptionContext, encryptValue, hmacSha256, resolveRequiredSecret } from "./core/crypto.js";
import { maskJsonInternal } from "./core/mask.js";
import { unmaskJson } from "./core/unmask.js";
import type {
  EncryptedMapping,
  MaskOptions,
  MaskResult,
  StorageAdapter,
  UnmaskInput,
  UnmaskResult,
} from "./core/types.js";

export interface CreateMaskerOptions {
  storage: StorageAdapter;
  secret?: Buffer | string;
}

export interface Masker {
  mask(input: unknown, options: MaskOptions): Promise<MaskResult>;
  unmask(input: UnmaskInput): Promise<UnmaskResult>;
}

export const packageName = "pii-mask";

export function createMasker(options: CreateMaskerOptions): Masker {
  return {
    async mask(input: unknown, maskOptions: MaskOptions): Promise<MaskResult> {
      if (maskOptions.mode === "irreversible") {
        const internalResult = maskJsonInternal(input, maskOptions);
        const { mappings: _mappings, ...result } = internalResult;
        return result;
      }

      const secret = resolveRequiredSecret(options.secret);
      const internalResult = maskJsonInternal(input, maskOptions, {
        maskerSecret: secret,
      });

      await options.storage.createSession({
        sessionId: internalResult.sessionId,
        tenantId: maskOptions.tenantId,
        mode: maskOptions.mode,
        inputHash: hmacSha256(secret, serializeForHash(input)),
        ttlSeconds: maskOptions.ttlSeconds,
      });

      // One salt + one scrypt key derivation per mask call, reused for every
      // mapping below (fresh random IV per value). Deriving per-value here was
      // the hot-path cost noted in PLAN.md's performance rules.
      const encryptionContext = createEncryptionContext(secret);

      await options.storage.saveMappings(
        internalResult.sessionId,
        internalResult.mappings.map<EncryptedMapping>((mapping) => ({
          token: mapping.token,
          fieldType: mapping.fieldType,
          jsonPath: mapping.jsonPath,
          encryptedValue: encryptValue(encryptionContext, mapping.value),
          valueHash: hmacSha256(secret, mapping.value),
          createdAt: new Date().toISOString(),
        })),
      );

      const { mappings: _mappings, ...result } = internalResult;
      return result;
    },

    async unmask(input: UnmaskInput): Promise<UnmaskResult> {
      return unmaskJson(input, {
        storage: options.storage,
        secret: options.secret,
      });
    },
  };
}

function serializeForHash(value: unknown): string {
  const serialized = JSON.stringify(value);
  return serialized === undefined ? String(value) : serialized;
}

export type {
  EncryptedMapping,
  MaskConfig,
  MaskMode,
  MaskOptions,
  MaskReport,
  MaskResult,
  PiiType,
  StorageAdapter,
  TokenMapping,
  UnmaskInput,
  UnmaskResult,
} from "./core/types.js";
