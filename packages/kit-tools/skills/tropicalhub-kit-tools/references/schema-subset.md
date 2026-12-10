# The JSON-schema subset of kit-tools

`isValid(schema, value)` and `checkSchema(schema, value)` agree on every input (a test enforces it). `isValid` allocates nothing and stops at the first problem; `checkSchema` returns messages of the form `path: what is wrong`, where the path starts at `$` (`$.items[2].sku`).

## Supported keywords

| Keyword                       | Applies to | Notes                                                                                 |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `type`                        | any        | One of `object`, `array`, `string`, `number`, `integer`, `boolean`, `null`, or a list |
| `enum`                        | any        | Strings, numbers, booleans, null; compared with `includes` (strict equality)          |
| `properties`, `required`      | object     | `required` checks that the key exists, not that the value is defined                  |
| `additionalProperties: false` | object     | Only the value `false` has an effect; `true` or a schema is not interpreted           |
| `items`                       | array      | One schema for every item (no tuples)                                                 |
| `minItems`, `maxItems`        | array      |                                                                                       |
| `minLength`, `maxLength`      | string     | Counted in UTF-16 units (`value.length`)                                              |
| `minimum`, `maximum`          | number     | Inclusive                                                                             |
| `description`                 | any        | Not validated; sent to the model, so write it well                                    |

`number` accepts integers; `integer` rejects `1.5` but accepts `1.0`.

## Silently ignored (they validate nothing)

`oneOf`, `anyOf`, `allOf`, `not`, `$ref`, `$defs`, `pattern`, `format`, `const`, `default`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `uniqueItems`, `patternProperties`, `minProperties`, `maxProperties`, `if`/`then`/`else`.

The TypeScript type of `JsonSchema` does not list them, so a literal object typed as `JsonSchema` fails to compile; a value typed as `any` slips through at runtime. If you need one of these rules (an email format, a regular expression, mutually exclusive fields), enforce it in `execute` and throw, which surfaces as `failed`.

## Behaviour worth remembering

- Where `type` is absent the schema accepts any type.
- A property that is not listed in `properties` is accepted unless the same object schema sets `additionalProperties: false`.
- The model gateway (`kit-ai`) sends the answer schema to a strict JSON-schema response format; keep schemas within this subset so what the gateway enforces and what the kit checks are the same.
