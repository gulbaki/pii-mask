import type { CompiledConfig, PathSegment, PiiType } from "./types.js";

export interface DirectMaskRequest {
  fieldType: PiiType;
  configPath: string;
  jsonPath: string;
  value: string;
}

export interface ScanTextRequest {
  configPath: string;
  types: PiiType[];
  jsonPath: string;
  text: string;
}

export interface TraversalWarning {
  configPath: string;
}

export interface TraversalCallbacks {
  maskValue(request: DirectMaskRequest): string;
  scanText(request: ScanTextRequest): string;
  warnObjectAtMaskedPath(warning: TraversalWarning): void;
}

interface FieldRule {
  configPath: string;
  type: PiiType;
}

interface ScanRule {
  configPath: string;
  types: PiiType[];
}

interface PropertyEdges {
  value?: TraversalNode;
  array?: TraversalNode;
}

interface TraversalNode {
  field?: FieldRule;
  scan?: ScanRule;
  properties: Map<string, PropertyEdges>;
}

const EMPTY_NODE: TraversalNode = {
  properties: new Map(),
};

export function traverseJson(
  input: unknown,
  compiledConfig: CompiledConfig,
  callbacks: TraversalCallbacks,
): unknown {
  const root = buildTraversalTrie(compiledConfig);
  return traverseValue(input, root, "", callbacks);
}

function buildTraversalTrie(compiledConfig: CompiledConfig): TraversalNode {
  const root = createNode();

  for (const field of compiledConfig.fields) {
    const node = resolveNode(root, field.segments);
    node.field = {
      configPath: field.path,
      type: field.type,
    };
  }

  for (const scanField of compiledConfig.scanTextFields) {
    const node = resolveNode(root, scanField.segments);
    node.scan = {
      configPath: scanField.path,
      types: scanField.types,
    };
  }

  return root;
}

function resolveNode(root: TraversalNode, segments: PathSegment[]): TraversalNode {
  let node = root;

  for (const segment of segments) {
    const edges = getOrCreateEdges(node, segment.key);
    node = segment.array ? (edges.array ??= createNode()) : (edges.value ??= createNode());
  }

  return node;
}

function traverseValue(
  value: unknown,
  node: TraversalNode,
  jsonPath: string,
  callbacks: TraversalCallbacks,
): unknown {
  if (node.field !== undefined) {
    if (isMaskableScalar(value)) {
      return callbacks.maskValue({
        fieldType: node.field.type,
        configPath: node.field.configPath,
        jsonPath,
        value: String(value),
      });
    }

    if (isObjectLike(value)) {
      callbacks.warnObjectAtMaskedPath({
        configPath: node.field.configPath,
      });
      return traverseValue(value, EMPTY_NODE, jsonPath, callbacks);
    }
  }

  if (node.scan !== undefined && typeof value === "string") {
    return callbacks.scanText({
      configPath: node.scan.configPath,
      types: node.scan.types,
      jsonPath,
      text: value,
    });
  }

  if (Array.isArray(value)) {
    return value.map((item, index) =>
      traverseValue(item, node, appendArrayIndex(jsonPath, index), callbacks),
    );
  }

  if (isPlainJsonObject(value)) {
    const clone: Record<string, unknown> = {};

    for (const [key, childValue] of Object.entries(value)) {
      clone[key] = traverseProperty(childValue, node, key, jsonPath, callbacks);
    }

    return clone;
  }

  return value;
}

function traverseProperty(
  value: unknown,
  node: TraversalNode,
  key: string,
  parentPath: string,
  callbacks: TraversalCallbacks,
): unknown {
  const edges = node.properties.get(key);
  const propertyPath = appendProperty(parentPath, key);

  const arrayNode = edges?.array;
  if (arrayNode !== undefined && Array.isArray(value)) {
    return value.map((item, index) =>
      traverseValue(item, arrayNode, appendArrayIndex(propertyPath, index), callbacks),
    );
  }

  const valueNode = edges?.value;
  if (valueNode !== undefined) {
    return traverseValue(value, valueNode, propertyPath, callbacks);
  }

  return traverseValue(value, EMPTY_NODE, propertyPath, callbacks);
}

function getOrCreateEdges(node: TraversalNode, key: string): PropertyEdges {
  let edges = node.properties.get(key);

  if (edges === undefined) {
    edges = {};
    node.properties.set(key, edges);
  }

  return edges;
}

function createNode(): TraversalNode {
  return {
    properties: new Map(),
  };
}

function isMaskableScalar(value: unknown): value is string | number | boolean | bigint {
  const valueType = typeof value;
  return (
    valueType === "string" ||
    valueType === "number" ||
    valueType === "boolean" ||
    valueType === "bigint"
  );
}

function isObjectLike(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return isObjectLike(value) && !Array.isArray(value);
}

function appendProperty(parentPath: string, key: string): string {
  return parentPath.length === 0 ? key : `${parentPath}.${key}`;
}

function appendArrayIndex(parentPath: string, index: number): string {
  return `${parentPath}[${index}]`;
}
