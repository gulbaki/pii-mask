import { SessionExpiredError, TenantMismatchError, UnknownSessionError } from "../core/errors.js";
import type { EncryptedMapping, StorageAdapter, StorageSession } from "../core/types.js";

interface StoredSession extends StorageSession {
  createdAtMs: number;
  mappings: EncryptedMapping[];
}

export class InMemoryStorage implements StorageAdapter {
  private readonly sessions = new Map<string, StoredSession>();

  async createSession(session: StorageSession): Promise<void> {
    this.sessions.set(session.sessionId, {
      ...session,
      createdAtMs: Date.now(),
      mappings: [],
    });
  }

  async saveMappings(sessionId: string, mappings: EncryptedMapping[]): Promise<void> {
    const session = this.readSession(sessionId);
    session.mappings.push(...mappings.map((mapping) => ({ ...mapping })));
  }

  async getMappings(sessionId: string, tenantId?: string): Promise<EncryptedMapping[]> {
    const session = this.readSession(sessionId);

    if (tenantId !== undefined && session.tenantId !== tenantId) {
      throw new TenantMismatchError(sessionId);
    }

    return session.mappings.map((mapping) => ({ ...mapping }));
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async purgeExpired(): Promise<number> {
    let purged = 0;

    for (const [sessionId, session] of this.sessions.entries()) {
      if (isExpired(session)) {
        this.sessions.delete(sessionId);
        purged += 1;
      }
    }

    return purged;
  }

  private readSession(sessionId: string): StoredSession {
    const session = this.sessions.get(sessionId);

    if (session === undefined) {
      throw new UnknownSessionError(sessionId);
    }

    if (isExpired(session)) {
      throw new SessionExpiredError(sessionId);
    }

    return session;
  }
}

function isExpired(session: StoredSession): boolean {
  if (session.ttlSeconds === undefined) {
    return false;
  }

  return Date.now() >= session.createdAtMs + session.ttlSeconds * 1000;
}
