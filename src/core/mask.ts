import { createHmac, type Hmac, randomBytes } from "node:crypto";

import { createDetectorRegistry } from "../detectors/index.js";
import { compileConfig } from "./config.js";
import { findTextMatches, spliceMatches } from "./text-scanner.js";
import { CROCKFORD_BASE32_ALPHABET, formatToken, generateTokenId } from "./token.js";
import { traverseJson } from "./traversal.js";
import type { MaskOptions, MaskResult, PiiType, TokenMapping } from "./types.js";

export interface InternalMaskResult extends MaskResult {
  mappings: TokenMapping[];
}

export interface MaskRuntimeOptions {
  maskerSecret?: Buffer | string;
}

const SESSION_ID_LENGTH = 26;

export function maskJson(input: unknown, options: MaskOptions): MaskResult {
  const { mappings: _mappings, ...result } = maskJsonInternal(input, options);
  return result;
}

export function maskJsonInternal(
  input: unknown,
  options: MaskOptions,
  runtimeOptions: MaskRuntimeOptions = {},
): InternalMaskResult {
  const compiledConfig = compileConfig(options.config);
  const sessionId = generateSessionId();
  const cache = new Map<string, string>();
  const secret = normalizeSecret(runtimeOptions.maskerSecret);
  const mappings: TokenMapping[] = [];
  const maskedFields: Record<string, number> = {};
  const warningCounts = new Map<string, number>();
  const missingDetectorTypes = new Set<PiiType>();
  const missingDetectorWarnings: string[] = [];
  const registry = createDetectorRegistry(options.detectors ?? []);

  function getOrCreateToken(fieldType: PiiType, value: string, jsonPath: string): string {
    const cacheKey = hmacCacheKey(secret, fieldType, value);
    let token = cache.get(cacheKey);

    if (token === undefined) {
      token = formatToken(fieldType, generateTokenId());
      cache.set(cacheKey, token);
      mappings.push({
        token,
        fieldType,
        jsonPath,
        value,
      });
    }

    return token;
  }

  const maskedJson = traverseJson(input, compiledConfig, {
    maskValue({ fieldType, jsonPath, value }) {
      const token = getOrCreateToken(fieldType, value, jsonPath);
      maskedFields[fieldType] = (maskedFields[fieldType] ?? 0) + 1;
      return token;
    },
    scanText({ types, jsonPath, text }) {
      const matches = findTextMatches(text, types, registry, (type) => {
        if (!missingDetectorTypes.has(type)) {
          missingDetectorTypes.add(type);
          missingDetectorWarnings.push(
            `detector not available: ${type} (direct field masking still applies)`,
          );
        }
      });

      if (matches.length === 0) {
        return text;
      }

      return spliceMatches(text, matches, (match) => {
        const token = getOrCreateToken(match.type, match.value, jsonPath);
        maskedFields[match.type] = (maskedFields[match.type] ?? 0) + 1;
        return token;
      });
    },
    warnObjectAtMaskedPath({ configPath }) {
      warningCounts.set(configPath, (warningCounts.get(configPath) ?? 0) + 1);
    },
  });

  return {
    sessionId,
    maskedJson,
    report: {
      maskedFields,
      warnings: [...formatWarnings(warningCounts), ...missingDetectorWarnings],
    },
    mappings,
  };
}

function hmacCacheKey(secret: Buffer, type: PiiType, value: string): string {
  const hmac = createHmac("sha256", secret);
  updateLengthDelimited(hmac, type);
  updateLengthDelimited(hmac, value);
  return hmac.digest("hex");
}

function updateLengthDelimited(hmac: Hmac, value: string): void {
  hmac.update(String(Buffer.byteLength(value, "utf8")));
  hmac.update(":");
  hmac.update(value, "utf8");
  hmac.update(";");
}

function normalizeSecret(secret: Buffer | string | undefined): Buffer {
  if (secret === undefined) {
    return randomBytes(32);
  }

  return Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
}

function formatWarnings(warningCounts: Map<string, number>): string[] {
  return [...warningCounts.entries()].map(
    ([path, count]) => `Masked path ${path} contained object or array value ${count} time(s)`,
  );
}

function generateSessionId(): string {
  let id = "";

  while (id.length < SESSION_ID_LENGTH) {
    for (const byte of randomBytes(SESSION_ID_LENGTH - id.length)) {
      id += CROCKFORD_BASE32_ALPHABET[byte & 31];
    }
  }

  return id;
}
