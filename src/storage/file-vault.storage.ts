import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { resolveRequiredSecret } from "../core/crypto.js";
import {
  SessionExpiredError,
  TenantMismatchError,
  UnknownSessionError,
  VaultAuthError,
  VaultCorruptedError,
} from "../core/errors.js";
import type { EncryptedMapping, StorageAdapter, StorageSession } from "../core/types.js";

const CIPHER = "aes-256-gcm";
const MAGIC = Buffer.from("PVLT", "utf8");
const VERSION = 1;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const HEADER_LENGTH = MAGIC.length + 1 + SALT_LENGTH + IV_LENGTH + TAG_LENGTH;

interface StoredSession extends StorageSession {
  createdAtMs: number;
  mappings: EncryptedMapping[];
}

interface VaultPayload {
  version: 1;
  sessions: Record<string, StoredSession>;
}

export interface FileVaultStorageOptions {
  path: string;
  secret?: Buffer | string;
}

/**
 * StorageAdapter backed by a single encrypted file on disk.
 *
 * File layout (binary):
 *   [4 bytes  magic "PVLT"]
 *   [1 byte   format version]
 *   [16 bytes scrypt salt]        -- plaintext, needed to re-derive the key
 *   [12 bytes AES-GCM IV]         -- plaintext, fresh on every write
 *   [16 bytes AES-GCM auth tag]   -- plaintext, needed to verify on decrypt
 *   [...      ciphertext]         -- AES-256-GCM(JSON.stringify(sessions+mappings))
 *
 * The scrypt key is derived once per instance (on first load) and reused for
 * every subsequent read/write; the salt is kept stable across rewrites so the
 * derived key stays valid (see PLAN.md performance rules — scrypt must not run
 * per operation). Every write is atomic: contents are written to a temp file
 * in the same directory, then renamed over the vault path.
 */
export class FileVaultStorage implements StorageAdapter {
  private readonly path: string;
  private readonly secret: Buffer;
  private sessions: Map<string, StoredSession> | undefined;
  private salt: Buffer | undefined;
  private key: Buffer | undefined;
  private loading: Promise<void> | undefined;

  constructor(options: FileVaultStorageOptions) {
    this.path = options.path;
    this.secret = resolveRequiredSecret(options.secret);
  }

  async createSession(session: StorageSession): Promise<void> {
    const sessions = await this.ensureLoaded();
    sessions.set(session.sessionId, { ...session, createdAtMs: Date.now(), mappings: [] });
    await this.persist();
  }

  async saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void> {
    const sessions = await this.ensureLoaded();
    const session = readSession(sessions, sessionId);
    session.mappings.push(...mappings.map((mapping) => ({ ...mapping })));
    await this.persist();
  }

  async getMappings(sessionId: string, tenantId?: string): Promise<EncryptedMapping[]> {
    const sessions = await this.ensureLoaded();
    const session = readSession(sessions, sessionId);

    if (tenantId !== undefined && session.tenantId !== tenantId) {
      throw new TenantMismatchError(sessionId);
    }

    return session.mappings.map((mapping) => ({ ...mapping }));
  }

  async deleteSession(sessionId: string): Promise<void> {
    const sessions = await this.ensureLoaded();
    sessions.delete(sessionId);
    await this.persist();
  }

  async purgeExpired(): Promise<number> {
    const sessions = await this.ensureLoaded();
    let purged = 0;

    for (const [sessionId, session] of sessions.entries()) {
      if (isExpired(session)) {
        sessions.delete(sessionId);
        purged += 1;
      }
    }

    if (purged > 0) {
      await this.persist();
    }

    return purged;
  }

  private async ensureLoaded(): Promise<Map<string, StoredSession>> {
    if (this.sessions === undefined) {
      this.loading ??= this.load();
      await this.loading;
    }

    return this.requireSessions();
  }

  private requireSessions(): Map<string, StoredSession> {
    if (this.sessions === undefined) {
      throw new VaultCorruptedError();
    }

    return this.sessions;
  }

  private async load(): Promise<void> {
    let raw: Buffer;

    try {
      raw = await readFile(this.path);
    } catch (error) {
      if (isEnoent(error)) {
        // No vault on disk yet: bootstrap a fresh salt/key and start empty.
        // The file itself is created lazily, on the first write.
        this.salt = randomBytes(SALT_LENGTH);
        this.key = deriveKey(this.secret, this.salt);
        this.sessions = new Map();
        return;
      }

      throw error;
    }

    if (raw.length < HEADER_LENGTH) {
      throw new VaultCorruptedError();
    }

    let offset = 0;
    const magic = raw.subarray(offset, offset + MAGIC.length);
    offset += MAGIC.length;
    const version = raw.readUInt8(offset);
    offset += 1;
    const salt = Buffer.from(raw.subarray(offset, offset + SALT_LENGTH));
    offset += SALT_LENGTH;
    const iv = raw.subarray(offset, offset + IV_LENGTH);
    offset += IV_LENGTH;
    const tag = raw.subarray(offset, offset + TAG_LENGTH);
    offset += TAG_LENGTH;
    const ciphertext = raw.subarray(offset);

    if (!magic.equals(MAGIC) || version !== VERSION) {
      throw new VaultCorruptedError();
    }

    const key = deriveKey(this.secret, salt);
    let decrypted: Buffer;

    try {
      const decipher = createDecipheriv(CIPHER, key, iv);
      decipher.setAuthTag(tag);
      decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      // Either the secret is wrong or the ciphertext/tag was tampered with —
      // both surface identically from GCM, so both map to the same typed error.
      throw new VaultAuthError();
    }

    let payload: VaultPayload;

    try {
      payload = JSON.parse(decrypted.toString("utf8")) as VaultPayload;
    } catch {
      throw new VaultCorruptedError();
    }

    this.salt = salt;
    this.key = key;
    this.sessions = new Map(Object.entries(payload.sessions ?? {}));
  }

  private async persist(): Promise<void> {
    if (this.salt === undefined || this.key === undefined || this.sessions === undefined) {
      throw new VaultCorruptedError();
    }

    const payload: VaultPayload = {
      version: VERSION,
      sessions: Object.fromEntries(this.sessions.entries()),
    };

    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(CIPHER, this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(payload), "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), this.salt, iv, tag]);
    const fileContents = Buffer.concat([header, ciphertext]);

    const dir = dirname(this.path);
    await mkdir(dir, { recursive: true });

    const tempPath = `${this.path}.tmp-${randomBytes(6).toString("hex")}`;
    await writeFile(tempPath, fileContents);
    await rename(tempPath, this.path);
  }
}

function readSession(sessions: Map<string, StoredSession>, sessionId: string): StoredSession {
  const session = sessions.get(sessionId);

  if (session === undefined) {
    throw new UnknownSessionError(sessionId);
  }

  if (isExpired(session)) {
    throw new SessionExpiredError(sessionId);
  }

  return session;
}

function isExpired(session: StoredSession): boolean {
  if (session.ttlSeconds === undefined) {
    return false;
  }

  return Date.now() >= session.createdAtMs + session.ttlSeconds * 1000;
}

function deriveKey(secret: Buffer, salt: Buffer): Buffer {
  return scryptSync(secret, salt, KEY_LENGTH);
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
