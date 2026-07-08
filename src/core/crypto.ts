import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";

import { MappingDecryptError } from "./errors.js";
import { MissingSecretError } from "./errors.js";

const CIPHER = "aes-256-gcm";
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const ENCRYPTED_VALUE_VERSION = "v1";

export function hmacSha256(secret: Buffer, value: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

export function resolveOptionalSecret(secret: Buffer | string | undefined): Buffer | undefined {
  if (secret === undefined) {
    const envSecret = process.env.MASKING_SECRET;
    return envSecret === undefined || envSecret.length === 0 ? undefined : Buffer.from(envSecret);
  }

  if (Buffer.isBuffer(secret)) {
    return secret.length === 0 ? undefined : secret;
  }

  return secret.length === 0 ? undefined : Buffer.from(secret);
}

export function resolveRequiredSecret(secret: Buffer | string | undefined): Buffer {
  const resolved = resolveOptionalSecret(secret);

  if (resolved === undefined) {
    throw new MissingSecretError();
  }

  return resolved;
}

/**
 * Per-mask-call encryption context: one random salt and one scrypt-derived key,
 * reused for every value encrypted during that call. Deriving the key is the
 * expensive part (scrypt); doing it once per call instead of once per value is
 * what keeps masking many fields fast.
 */
export interface EncryptionContext {
  salt: Buffer;
  key: Buffer;
}

export function createEncryptionContext(secret: Buffer): EncryptionContext {
  const salt = randomBytes(SALT_LENGTH);
  return { salt, key: deriveKey(secret, salt) };
}

export function encryptValue(context: EncryptionContext, value: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(CIPHER, context.key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    ENCRYPTED_VALUE_VERSION,
    context.salt.toString("base64url"),
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/**
 * Cache of scrypt-derived keys keyed by salt (base64url), scoped to a single
 * unmask call. Mappings created by the same mask call share a salt, so N
 * mappings from one session cost one scrypt derivation instead of N.
 */
export type DecryptionKeyCache = Map<string, Buffer>;

export function decryptValue(
  secret: Buffer,
  encryptedValue: string,
  keyCache?: DecryptionKeyCache,
): string {
  const parts = encryptedValue.split(":");

  if (parts.length !== 5 || parts[0] !== ENCRYPTED_VALUE_VERSION) {
    throw new MappingDecryptError();
  }

  try {
    const [, saltText, ivText, tagText, ciphertextText] = parts;
    const salt = Buffer.from(saltText ?? "", "base64url");
    const iv = Buffer.from(ivText ?? "", "base64url");
    const tag = Buffer.from(tagText ?? "", "base64url");
    const ciphertext = Buffer.from(ciphertextText ?? "", "base64url");
    const key = resolveDecryptionKey(secret, salt, saltText ?? "", keyCache);
    const decipher = createDecipheriv(CIPHER, key, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new MappingDecryptError();
  }
}

function resolveDecryptionKey(
  secret: Buffer,
  salt: Buffer,
  saltCacheKey: string,
  keyCache: DecryptionKeyCache | undefined,
): Buffer {
  if (keyCache === undefined) {
    return deriveKey(secret, salt);
  }

  let key = keyCache.get(saltCacheKey);

  if (key === undefined) {
    key = deriveKey(secret, salt);
    keyCache.set(saltCacheKey, key);
  }

  return key;
}

function deriveKey(secret: Buffer, salt: Buffer): Buffer {
  return scryptSync(secret, salt, KEY_LENGTH);
}
