export class MaskingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class MissingSecretError extends MaskingError {
  constructor() {
    super("MASKING_SECRET or createMasker({ secret }) is required for reversible masking");
  }
}

export class UnknownSessionError extends MaskingError {
  constructor(sessionId: string) {
    super(`Unknown session: ${sessionId}`);
  }
}

export class SessionExpiredError extends MaskingError {
  constructor(sessionId: string) {
    super(`Session expired: ${sessionId}`);
  }
}

export class TenantMismatchError extends MaskingError {
  constructor(sessionId: string) {
    super(`Tenant mismatch for session: ${sessionId}`);
  }
}

export class MappingDecryptError extends MaskingError {
  constructor() {
    super("Unable to decrypt stored mapping with the configured secret");
  }
}

export class VaultAuthError extends MaskingError {
  constructor() {
    super("Unable to open vault file: wrong secret or corrupted vault");
  }
}

export class VaultCorruptedError extends MaskingError {
  constructor() {
    super("Vault file is corrupted or truncated");
  }
}
