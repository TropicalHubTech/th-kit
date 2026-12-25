// A small JSON-schema checker for the subset tools and assistants use (the subset model gateways enforce). Two entry points:
// `isValid` allocates nothing (the hot path: every tool call and every model answer passes it) and `checkSchema` explains.

type JsonType = "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";

export interface JsonSchema {
  /** One type, or a list (`["string", "null"]` for a value that may be absent). */
  type?: JsonType | readonly JsonType[];
  enum?: readonly (string | number | boolean | null)[];
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  description?: string;
}

const typeOf = (value: unknown): string =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : Number.isInteger(value)
        ? "integer"
        : typeof value;

const fitsType = (schema: JsonSchema, actual: string): boolean => {
  const type = schema.type;
  if (type === undefined) return true;
  if (typeof type === "string")
    return type === actual || (type === "number" && actual === "integer");
  for (const allowed of type)
    if (allowed === actual || (allowed === "number" && actual === "integer")) return true;
  return false;
};

/** The schema of a listed property. Own ones only: `constructor` and `__proto__` exist in every object and are listed in none. */
const listed = (schema: JsonSchema, name: string): JsonSchema | undefined =>
  schema.properties && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;

/** True when the value fits the schema. Allocation-free on the way in; stops at the first problem. */
export function isValid(schema: JsonSchema, value: unknown): boolean {
  const actual = typeOf(value);
  if (!fitsType(schema, actual)) return false;
  if (schema.enum && !schema.enum.includes(value as never)) return false;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return false;
  } else if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
  } else if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return false;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
    const items = schema.items;
    if (items)
      for (let index = 0; index < value.length; index++)
        if (!isValid(items, value[index])) return false;
  } else if (actual === "object") {
    const record = value as Record<string, unknown>;
    const required = schema.required;
    if (required)
      for (let index = 0; index < required.length; index++)
        if (!Object.hasOwn(record, required[index] as string)) return false;
    for (const name in record) {
      const child = listed(schema, name);
      if (child) {
        if (!isValid(child, record[name])) return false;
      } else if (schema.additionalProperties === false) return false;
    }
  }
  return true;
}

/** The list of problems ("path: what is wrong"); empty when the value fits the schema. */
export function checkSchema(schema: JsonSchema, value: unknown, path = "$"): string[] {
  const problems: string[] = [];
  collect(schema, value, path, problems);
  return problems;
}

function collect(schema: JsonSchema, value: unknown, path: string, problems: string[]): void {
  const actual = typeOf(value);
  if (!fitsType(schema, actual)) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    problems.push(`${path}: expected ${allowed.join(" or ")}, got ${actual}`);
    return;
  }
  if (schema.enum && !schema.enum.includes(value as never))
    problems.push(`${path}: not one of the allowed values`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      problems.push(`${path}: too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      problems.push(`${path}: too long`);
  } else if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum)
      problems.push(`${path}: below the minimum`);
    if (schema.maximum !== undefined && value > schema.maximum)
      problems.push(`${path}: above the maximum`);
  } else if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      problems.push(`${path}: too few items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      problems.push(`${path}: too many items`);
    const items = schema.items;
    if (items) value.forEach((item, index) => collect(items, item, `${path}[${index}]`, problems));
  } else if (actual === "object") {
    const record = value as Record<string, unknown>;
    for (const name of schema.required ?? [])
      if (!Object.hasOwn(record, name)) problems.push(`${path}.${name}: missing`);
    for (const [name, child] of Object.entries(record)) {
      const childSchema = listed(schema, name);
      if (childSchema) collect(childSchema, child, `${path}.${name}`, problems);
      else if (schema.additionalProperties === false) problems.push(`${path}.${name}: not allowed`);
    }
  }
}
