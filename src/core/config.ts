import type {
  CompiledConfig,
  CompiledFieldConfig,
  CompiledScanTextFieldConfig,
  MaskConfig,
  PathSegment,
  PiiType,
} from "./types.js";

const ALLOWED_CONFIG_KEYS = new Set(["fields", "scanTextFields"]);

export function compileConfig(raw: unknown): CompiledConfig {
  assertPlainObject(raw, "config");
  rejectUnknownTopLevelKeys(raw);

  const fields = compileFields(raw.fields);
  const scanTextFields = compileScanTextFields(raw.scanTextFields);

  return {
    fields,
    scanTextFields,
  };
}

function compileFields(value: unknown): CompiledFieldConfig[] {
  if (value === undefined) {
    return [];
  }

  assertPlainObject(value, "config.fields");

  return Object.entries(value).map(([path, type]) => {
    const configPath = `config.fields.${path}`;
    if (!isNonEmptyString(type)) {
      throw new Error(`${configPath} must map to a non-empty PII type string`);
    }

    return {
      path,
      segments: compilePath(path),
      type: type as PiiType,
    };
  });
}

function compileScanTextFields(value: unknown): CompiledScanTextFieldConfig[] {
  if (value === undefined) {
    return [];
  }

  assertPlainObject(value, "config.scanTextFields");

  return Object.entries(value).map(([path, types]) => {
    const configPath = `config.scanTextFields.${path}`;
    if (!Array.isArray(types)) {
      throw new Error(`${configPath} must map to an array of PII type strings`);
    }

    const compiledTypes = types.map((type, index) => {
      if (!isNonEmptyString(type)) {
        throw new Error(`${configPath}[${index}] must be a non-empty PII type string`);
      }
      return type as PiiType;
    });

    return {
      path,
      segments: compilePath(path),
      types: compiledTypes,
    };
  });
}

function compilePath(path: string): PathSegment[] {
  if (!isNonEmptyString(path)) {
    throw new Error("config path must be a non-empty string");
  }

  return path.split(".").map((segment) => compilePathSegment(path, segment));
}

function compilePathSegment(path: string, segment: string): PathSegment {
  if (segment.length === 0) {
    throw new Error(`Invalid config path: ${path}`);
  }

  const isArray = segment.endsWith("[]");
  const key = isArray ? segment.slice(0, -2) : segment;

  if (key.length === 0 || key.includes("[") || key.includes("]")) {
    throw new Error(`Invalid config path: ${path}`);
  }

  return isArray ? { key, array: true } : { key };
}

function rejectUnknownTopLevelKeys(raw: Record<string, unknown>): void {
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      throw new Error(`Unknown config key: ${key}`);
    }
  }
}

function assertPlainObject(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new Error(`${path} must be an object`);
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
