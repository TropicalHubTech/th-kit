import { describe, expect, test } from "bun:test";
import { extractJsonObject } from "./json.ts";

describe("extractJsonObject", () => {
  test("reads a bare object", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });
  test("tolerates a code fence and prose around the object", () => {
    expect(extractJsonObject('Here you go:\n```json\n{"a":{"b":[1]}}\n```\nDone.')).toEqual({
      a: { b: [1] },
    });
  });
  test("says what is wrong when there is no object or it is cut", () => {
    expect(() => extractJsonObject("no json here")).toThrow(/holds no JSON object/);
    expect(() => extractJsonObject('{"a":')).toThrow(/holds no JSON object/);
  });
  test("a bracket inside a string does not end the object early", () => {
    expect(extractJsonObject('x {"a":"}{"} y')).toEqual({ a: "}{" });
  });
});
