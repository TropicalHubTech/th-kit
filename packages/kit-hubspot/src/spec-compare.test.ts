// The proof behind an `identical` verdict: a difference this comparison misses sends someone to rename a path that changed.
import { describe, expect, test } from "bun:test";
import { differences, operationsOf } from "../../../scripts/hubspot/compare-specs.ts";

/** A spec with one POST whose body is the given schema, plus the components it refers to. */
function spec(schema: unknown, schemas: Record<string, unknown> = {}) {
  return operationsOf({
    components: { schemas },
    paths: {
      "/things": {
        post: {
          requestBody: { content: { "application/json": { schema } } },
          responses: { "200": { content: { "*/*": { schema } } } },
        },
      },
    },
  })[0]!;
}
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const node = (type: string) => ({
  type: "object",
  properties: { next: ref("Node"), value: { type } },
});

describe("spec comparison", () => {
  test("follows references, also recursive ones, to a difference deep inside", () => {
    const left = spec(ref("Node"), { Node: node("string") });
    expect(differences(left, spec(ref("Node"), { Node: node("string") }))).toEqual([]);
    expect(differences(left, spec(ref("Node"), { Node: node("integer") })).length).toBeGreaterThan(
      0,
    );
  });

  test("ignores documentation but not a property that happens to be named like it", () => {
    const plain = { type: "object", properties: { id: { type: "string" } } };
    const documented = { ...plain, description: "words", example: 1 };
    expect(differences(spec(plain), spec(documented))).toEqual([]);
    const described = {
      ...plain,
      properties: { ...plain.properties, description: { type: "string" } },
    };
    expect(differences(spec(plain), spec(described)).length).toBeGreaterThan(0);
  });

  test("a newly required field is a difference, the order of the list is not", () => {
    const shape = (required: string[]) => ({ type: "object", required, properties: {} });
    expect(differences(spec(shape(["a", "b"])), spec(shape(["b", "a"])))).toEqual([]);
    expect(differences(spec(shape(["a"])), spec(shape(["a", "b"]))).length).toBeGreaterThan(0);
  });
});
