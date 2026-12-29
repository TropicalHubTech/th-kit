import { checkSchema, type JsonSchema } from "@tropicalhub/kit-tools";

// Small typed JSON-schema builder for assistant answers and tool outputs. It produces the schema handed to the provider
// and a parse() that checks with the kit-tools subset and returns the inferred TypeScript type.

export interface TypedSchema<T> {
  readonly schema: JsonSchema;
  parse(value: unknown): T;
  parseJson(raw: string): T;
}

const build = <T>(schema: JsonSchema): TypedSchema<T> => {
  const typed: TypedSchema<T> = {
    schema,
    parse(value) {
      const problems = checkSchema(schema, value);
      if (problems.length > 0) throw new Error(`schema: ${problems.join("; ")}`);
      return value as T;
    },
    parseJson(raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("schema: not JSON");
      }
      return typed.parse(parsed);
    },
  };
  return typed;
};

interface StringOptions {
  minLength?: number;
  maxLength?: number;
  description?: string;
}
interface NumberOptions {
  minimum?: number;
  maximum?: number;
  description?: string;
}
interface ArrayOptions {
  minItems?: number;
  maxItems?: number;
  description?: string;
}

type ObjectValue<
  Props extends Record<string, TypedSchema<unknown>>,
  Optional extends keyof Props,
> = {
  [K in keyof Props]: Props[K] extends TypedSchema<infer T>
    ? K extends Optional
      ? T | undefined
      : T
    : never;
};

export const schema = {
  string(options: StringOptions = {}): TypedSchema<string> {
    return build<string>({ type: "string", ...options });
  },
  integer(options: NumberOptions = {}): TypedSchema<number> {
    return build<number>({ type: "integer", ...options });
  },
  number(options: NumberOptions = {}): TypedSchema<number> {
    return build<number>({ type: "number", ...options });
  },
  boolean(options: { description?: string } = {}): TypedSchema<boolean> {
    return build<boolean>({ type: "boolean", ...options });
  },
  enum<const Values extends readonly (string | number | boolean | null)[]>(
    values: Values,
    options: { description?: string } = {},
  ): TypedSchema<Values[number]> {
    if (values.length === 0) throw new Error("schema.enum: name at least one value");
    return build<Values[number]>({ enum: values, ...options });
  },
  array<T>(item: TypedSchema<T>, options: ArrayOptions = {}): TypedSchema<T[]> {
    return build<T[]>({ type: "array", items: item.schema, ...options });
  },
  nullable<T>(inner: TypedSchema<T>): TypedSchema<T | null> {
    const base = inner.schema.type;
    const type =
      base === undefined ? ["null"] : Array.isArray(base) ? [...base, "null"] : [base, "null"];
    return build<T | null>({ ...inner.schema, type });
  },
  object<
    Props extends Record<string, TypedSchema<unknown>>,
    const Optional extends keyof Props & string = never,
  >(
    properties: Props,
    options: { optional?: readonly Optional[]; description?: string } = {},
  ): TypedSchema<ObjectValue<Props, Optional>> {
    const optional = new Set<string>(options.optional ?? []);
    const required = Object.keys(properties).filter((key) => !optional.has(key));
    return build<ObjectValue<Props, Optional>>({
      type: "object",
      additionalProperties: false,
      ...(options.description === undefined ? {} : { description: options.description }),
      ...(required.length > 0 ? { required } : {}),
      properties: Object.fromEntries(
        Object.entries(properties).map(([key, value]) => [key, value.schema]),
      ),
    });
  },
};
