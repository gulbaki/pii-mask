import { randomBytes } from "node:crypto";

import type { PiiType } from "./types.js";

export const CROCKFORD_BASE32_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const TOKEN_ID_LENGTH = 12;
export const TOKEN_REGEX =
  /\{\{PII:(?<type>[A-Z][A-Z0-9_]*):(?<id>[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12})\}\}/g;

const COMPLETE_TOKEN_REGEX =
  /^\{\{PII:(?<type>[A-Z][A-Z0-9_]*):(?<id>[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12})\}\}$/;

export interface ParsedToken {
  token: string;
  type: PiiType;
  id: string;
}

export function generateTokenId(): string {
  let id = "";

  while (id.length < TOKEN_ID_LENGTH) {
    for (const byte of randomBytes(TOKEN_ID_LENGTH - id.length)) {
      id += CROCKFORD_BASE32_ALPHABET[byte & 31];
    }
  }

  return id;
}

export function formatToken(type: PiiType, id: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/.test(type)) {
    throw new Error("Token type must contain only uppercase letters, digits, and underscores");
  }

  if (!new RegExp(`^[${CROCKFORD_BASE32_ALPHABET}]{${TOKEN_ID_LENGTH}}$`).test(id)) {
    throw new Error("Token id must be a 12-character Crockford Base32 string");
  }

  return `{{PII:${type}:${id}}}`;
}

export function parseToken(str: string): ParsedToken | null {
  const match = COMPLETE_TOKEN_REGEX.exec(str);
  if (match === null || match.groups === undefined) {
    return null;
  }

  return {
    token: match[0],
    type: match.groups.type as PiiType,
    id: match.groups.id,
  };
}
