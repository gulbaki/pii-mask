import { decryptValue, resolveRequiredSecret } from "./crypto.js";
import { TOKEN_REGEX } from "./token.js";
import type { StorageAdapter, UnmaskInput, UnmaskResult } from "./types.js";

export interface UnmaskRuntimeOptions {
  storage: StorageAdapter;
  secret?: Buffer | string;
}

export async function unmaskJson(
  input: UnmaskInput,
  runtimeOptions: UnmaskRuntimeOptions,
): Promise<UnmaskResult> {
  const mappings = await runtimeOptions.storage.getMappings(input.sessionId, input.tenantId);
  const secret = resolveRequiredSecret(runtimeOptions.secret);
  const valuesByToken = new Map<string, string>();
  // Mappings from the same mask call share one salt, so caching derived keys
  // by salt here means one scrypt derivation per distinct salt, not per value.
  const keyCache = new Map<string, Buffer>();

  for (const mapping of mappings) {
    valuesByToken.set(mapping.token, decryptValue(secret, mapping.encryptedValue, keyCache));
  }

  const unknownTokens = new Set<string>();
  const unmaskedJson = replaceTokens(input.data, valuesByToken, unknownTokens);

  return {
    unmaskedJson,
    warnings: [...unknownTokens].map((token) => `Unknown token ${token}`),
  };
}

function replaceTokens(
  value: unknown,
  valuesByToken: Map<string, string>,
  unknownTokens: Set<string>,
): unknown {
  if (typeof value === "string") {
    return replaceTokensInString(value, valuesByToken, unknownTokens);
  }

  if (Array.isArray(value)) {
    return value.map((item) => replaceTokens(item, valuesByToken, unknownTokens));
  }

  if (isPlainJsonObject(value)) {
    const clone: Record<string, unknown> = {};

    for (const [key, child] of Object.entries(value)) {
      clone[key] = replaceTokens(child, valuesByToken, unknownTokens);
    }

    return clone;
  }

  return value;
}

function replaceTokensInString(
  value: string,
  valuesByToken: Map<string, string>,
  unknownTokens: Set<string>,
): string {
  const tokenRegex = new RegExp(TOKEN_REGEX.source, "g");

  return value.replace(tokenRegex, (token: string) => {
    const replacement = valuesByToken.get(token);

    if (replacement === undefined) {
      unknownTokens.add(token);
      return token;
    }

    return replacement;
  });
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
