// Structural comparison of two HubSpot OpenAPI specs, operation by operation. `$ref` is followed lazily with a visited set of
// ref pairs: nothing is ever expanded into a copy (inlining these specs grows exponentially).

type Node = unknown;
type Spec = Record<string, unknown>;

/** Keys that document a schema and do not change what goes over the wire. */
const DOCUMENTATION = new Set([
  "description",
  "example",
  "examples",
  "summary",
  "title",
  "x-hubspot-label",
  "xml",
  "externalDocs",
  "deprecated",
]);
const UNORDERED = new Set(["required", "enum"]);
const METHODS = ["get", "post", "put", "patch", "delete"];
const MAX_DIFFERENCES = 8;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const refOf = (value: unknown): string | null =>
  isObject(value) && typeof value.$ref === "string" ? value.$ref : null;

function deref(node: Node, root: Spec): Node {
  const seen = new Set<string>();
  let current = node;
  for (let ref = refOf(current); ref !== null; ref = refOf(current)) {
    if (seen.has(ref)) return { circular: ref };
    seen.add(ref);
    let target: unknown = root;
    for (const part of ref.replace(/^#\//, "").split("/")) {
      if (!isObject(target) || !(part in target)) return { unresolved: ref };
      target = target[part];
    }
    current = target;
  }
  return current;
}

interface Walk {
  left: Spec;
  right: Spec;
  visited: Set<string>;
  found: string[];
  ids: WeakMap<object, number>;
  next: number;
}

function idOf(walk: Walk, node: Node): string {
  const ref = refOf(node);
  if (ref !== null) return ref;
  if (!isObject(node)) return String(node);
  let id = walk.ids.get(node);
  if (id === undefined) walk.ids.set(node, (id = walk.next++));
  return `#${id}`;
}

/** `names` marks a map of property names, where no key is documentation (a property may be called `description`). */
function compare(
  walk: Walk,
  a: Node,
  b: Node,
  where: string,
  parent: string,
  names: boolean,
): void {
  if (walk.found.length >= MAX_DIFFERENCES) return;
  let left = a;
  let right = b;
  if (refOf(a) !== null || refOf(b) !== null) {
    const pair = `${idOf(walk, a)}|${idOf(walk, b)}`;
    if (walk.visited.has(pair)) return;
    walk.visited.add(pair);
    left = deref(a, walk.left);
    right = deref(b, walk.right);
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (UNORDERED.has(parent)) {
      const sorted = (list: unknown[]) => JSON.stringify(list.map(String).sort());
      if (sorted(left) !== sorted(right)) walk.found.push(where);
    } else if (left.length !== right.length) walk.found.push(where);
    else
      left.forEach((item, index) =>
        compare(walk, item, (right as unknown[])[index], `${where}[${index}]`, parent, false),
      );
    return;
  }
  if (isObject(left) && isObject(right)) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (!names && DOCUMENTATION.has(key)) continue;
      if (!(key in left) || !(key in right)) walk.found.push(`${where}.${key}`);
      else
        compare(
          walk,
          left[key],
          right[key],
          `${where}.${key}`,
          key,
          key === "properties" && !names,
        );
      if (walk.found.length >= MAX_DIFFERENCES) return;
    }
    return;
  }
  if (left !== right) walk.found.push(where);
}

export interface Operation {
  method: string;
  path: string;
  /** Parameters, request body and success responses, still holding the `$ref`s of `spec`. */
  shape: Record<string, unknown>;
  spec: Spec;
}

/** A request keeps its media type; a JSON response is the same whether it is declared with a wildcard or as JSON. */
function media(content: unknown, request: boolean): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!isObject(content)) return result;
  for (const [type, value] of Object.entries(content)) {
    const key = !request && (type === "*/*" || type === "application/json") ? "json" : type;
    result[key] = isObject(value) ? (value.schema ?? {}) : {};
  }
  return result;
}

export function operationsOf(spec: Spec): Operation[] {
  const operations: Operation[] = [];
  const paths = isObject(spec.paths) ? spec.paths : {};
  for (const [path, item] of Object.entries(paths)) {
    if (!isObject(item)) continue;
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const own = Array.isArray(operation.parameters) ? operation.parameters : [];
      const params: Record<string, unknown[]> = {};
      for (const raw of [...shared, ...own]) {
        const param = deref(raw, spec) as Record<string, unknown>;
        if (param.in === "header") continue;
        // Path parameter names are cosmetic: only the position matters.
        const key = `${String(param.in)}:${param.in === "path" ? "{}" : String(param.name)}`;
        (params[key] ??= []).push({
          required: param.required ?? false,
          schema: param.schema ?? {},
        });
      }
      const body = (deref(operation.requestBody ?? {}, spec) ?? {}) as Record<string, unknown>;
      const responses: Record<string, unknown> = {};
      const declared = isObject(operation.responses) ? operation.responses : {};
      for (const [code, response] of Object.entries(declared))
        if (code.startsWith("2"))
          responses[code] = media(
            (deref(response, spec) as Record<string, unknown>).content,
            false,
          );
      operations.push({
        method: method.toUpperCase(),
        path,
        spec,
        shape: {
          params,
          body: media(body.content, true),
          bodyRequired: body.required ?? false,
          responses,
        },
      });
    }
  }
  return operations;
}

/** Where two operations differ on the wire, at most eight places. Empty means structurally identical. */
export function differences(left: Operation, right: Operation): string[] {
  const walk: Walk = {
    left: left.spec,
    right: right.spec,
    visited: new Set(),
    found: [],
    ids: new WeakMap(),
    next: 0,
  };
  compare(walk, left.shape, right.shape, "operation", "", false);
  return walk.found;
}
