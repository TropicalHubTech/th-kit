import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { readPartialAnswer } from "./partial.ts";

const prefixes = (text: string): string[] =>
  Array.from({ length: text.length + 1 }, (_, length) => text.slice(0, length));

/** Every value the reader gives while `json` arrives is a beginning of the final one, and the last is all of it. */
function expectGrowing(json: string, expected: string) {
  let previous = "";
  for (const prefix of prefixes(json)) {
    const { text } = readPartialAnswer(prefix, "reply");
    if (text === undefined) continue;
    expect(expected.startsWith(text)).toBe(true);
    // Half a surrogate pair is a prefix in code units and garbage on a screen.
    expect(text.isWellFormed()).toBe(true);
    expect(text.startsWith(previous)).toBe(true);
    previous = text;
  }
  expect(previous).toBe(expected);
}

describe("reading a field of an answer still arriving", () => {
  test("escapes, surrogate pairs and line breaks are never shown half written", () => {
    const reply = 'Hi "you" \\ € 日本\n\tend 😀 ½';
    expectGrowing(JSON.stringify({ reply }), reply);
    // The same, with every non-ASCII character escaped, as some providers write it.
    const escaped = JSON.stringify({ reply }).replace(
      /[\u0080-￿]/g,
      (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    expectGrowing(escaped, reply);
  });

  test("holds for any text and any field written before it", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), fc.jsonValue(), (reply, action) => {
        expectGrowing(JSON.stringify({ action, reply }), reply);
      }),
      { numRuns: 60 },
    );
  });

  test("gives the fields written before it, and only once they are whole", () => {
    const json = '{"action":{"type":"read","names":["a}","b"]},"count":12,"reply":"Vou ver';
    expect(readPartialAnswer(json, "reply")).toEqual({
      text: "Vou ver",
      isComplete: false,
      fields: { action: { type: "read", names: ["a}", "b"] }, count: 12 },
    });
    expect(readPartialAnswer('{"action":null', "reply").fields).toEqual({});
    expect(readPartialAnswer('{"count":1', "reply").fields).toEqual({});
  });

  test("only the top level counts: a nested field of the same name is not the text", () => {
    const json = '{"action":{"reply":"inside","secret":"x"},"reply":"outside"}';
    for (const prefix of prefixes(json)) {
      const { text } = readPartialAnswer(prefix, "reply");
      if (text !== undefined) expect("outside".startsWith(text)).toBe(true);
    }
    expect(readPartialAnswer(json, "reply")).toMatchObject({ text: "outside", isComplete: true });
  });

  test("a code fence before the object is skipped, and what is not JSON gives no text", () => {
    expect(readPartialAnswer('```json\n{"reply":"oi', "reply").text).toBe("oi");
    expect(readPartialAnswer("I will look it up.", "reply").text).toBeUndefined();
    expect(readPartialAnswer('{"other":nope,"reply":"oi"}', "reply").text).toBeUndefined();
  });
});
