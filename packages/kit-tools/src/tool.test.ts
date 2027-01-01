import { describe, expect, test } from "bun:test";
import {
  checkSchema,
  createToolRegistry,
  defineTool,
  isValid,
  needsApproval,
  runTool,
  ToolRefusal,
  type ToolContext,
} from "./index.ts";

const echo = defineTool<{ text: string }, { text: string }>({
  name: "echo_text",
  description: "Repeats the text.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string", maxLength: 10 } },
  },
  outputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
  execute: async (input) => ({ text: input.text }),
});
const secret = defineTool<Record<string, never>, { ok: boolean }>({
  name: "read_secret",
  description: "Needs a person.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
  execute: async () => ({ ok: true }),
});
const anonymous: ToolContext = { principal: null };

describe("runTool", () => {
  test("runs a valid call", async () => {
    expect(await runTool(echo, { text: "hi" }, anonymous)).toEqual({
      ok: true,
      output: { text: "hi" },
    });
  });
  test("refuses an anonymous call to an authenticated tool before running it", async () => {
    expect(await runTool(secret, {}, anonymous)).toEqual({ ok: false, reason: "forbidden" });
    expect(await runTool(secret, {}, { principal: "u1" })).toEqual({
      ok: true,
      output: { ok: true },
    });
  });
  test("refuses bad input, extra fields included, and explains only on request", async () => {
    expect(await runTool(echo, { text: "hi", extra: 1 }, anonymous)).toEqual({
      ok: false,
      reason: "bad_input",
    });
    const explained = await runTool(echo, { text: "far too long text" }, anonymous, {
      explain: true,
    });
    expect(explained).toEqual({ ok: false, reason: "bad_input", problems: ["$.text: too long"] });
  });
  test("a field named after something every object has is still a field the schema does not list", async () => {
    const seen: unknown[] = [];
    const spy = { ...echo, execute: async (input: unknown) => void seen.push(input) };
    // As they come from the wire: `JSON.parse` makes `__proto__` a field like any other.
    for (const text of [
      '{"text":"hi","__proto__":{"isAdmin":true}}',
      '{"text":"hi","constructor":{"isAdmin":true}}',
    ]) {
      const refused = await runTool(spy, JSON.parse(text), anonymous, { explain: true });
      expect(refused).toMatchObject({ ok: false, reason: "bad_input" });
      expect((refused as { problems: string[] }).problems[0]).toContain("not allowed");
    }
    expect(seen).toEqual([]);
  });
  test("a throwing tool and an output that breaks the schema both fail without leaking the cause", async () => {
    const boom = {
      ...echo,
      execute: async () => {
        throw new Error("db password is hunter2");
      },
    };
    expect(await runTool(boom, { text: "x" }, anonymous)).toEqual({ ok: false, reason: "failed" });
    const wrong = { ...echo, execute: async () => ({ text: 5 }) };
    expect(await runTool(wrong, { text: "x" }, anonymous)).toEqual({
      ok: false,
      reason: "bad_output",
    });
  });
});

describe("approval declaration", () => {
  test("a tool can ask for approval always or per call, and a throwing predicate fails closed", async () => {
    const always = defineTool({ ...echo, name: "always_tool", approve: true });
    const threshold = defineTool<{ text: string }, { text: string }>({
      ...echo,
      name: "threshold_tool",
      approve: ({ text }) => text.length > 5,
    });
    const broken = defineTool({
      ...echo,
      name: "broken_tool",
      approve: () => {
        throw new Error("db down");
      },
    });
    const never = defineTool({ ...echo, name: "never_tool", approve: false });
    expect(await needsApproval(always, { text: "hi" }, anonymous)).toBe(true);
    expect(await needsApproval(threshold, { text: "hi" }, anonymous)).toBe(false);
    expect(await needsApproval(threshold, { text: "longer" }, anonymous)).toBe(true);
    expect(await needsApproval(broken, { text: "hi" }, anonymous)).toBe(true);
    expect(await needsApproval(never, { text: "hi" }, anonymous)).toBe(false);
    expect(() => defineTool({ ...echo, name: "bad_approve", approve: "yes" as never })).toThrow(
      "approve must be",
    );
  });
});

describe("onError", () => {
  test("tells the host why a tool failed, and the caller still learns nothing", async () => {
    const cause = new Error("db password is hunter2");
    const errors: unknown[] = [];
    const onError = (error: unknown) => void errors.push(error);
    const boom = { ...echo, execute: () => Promise.reject(cause) };
    expect(await runTool(boom, { text: "x" }, anonymous, { onError })).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(errors).toEqual([cause]);
    const wrong = { ...echo, execute: async () => ({ text: 5 }) };
    await runTool(wrong, { text: "x" }, anonymous, { onError });
    expect(String(errors[1])).toContain("$.text: expected string, got integer");
  });
  test("one that throws does not change the answer", async () => {
    const boom = { ...echo, execute: () => Promise.reject(new Error("x")) };
    const onError = () => {
      throw new Error("broken hook");
    };
    expect(await runTool(boom, { text: "x" }, anonymous, { onError })).toEqual({
      ok: false,
      reason: "failed",
    });
  });
});

describe("refusing on purpose", () => {
  const find = (failure: () => Error) => ({
    ...echo,
    execute: async (): Promise<{ text: string }> => {
      throw failure();
    },
  });

  test("a ToolRefusal answers what the tool chose to say, and is not reported as a failure", async () => {
    const errors: unknown[] = [];
    const tool = find(() => new ToolRefusal("This project does not exist."));
    expect(
      await runTool(tool, { text: "x" }, anonymous, { onError: (error) => errors.push(error) }),
    ).toEqual({ ok: false, reason: "refused", message: "This project does not exist." });
    expect(errors).toEqual([]);
  });
  test("one made by another installed copy of the package counts too", async () => {
    const other = Object.assign(new Error("Not yours."), {
      [Symbol.for("@tropicalhub/kit-tools/refusal")]: true,
    });
    expect(
      await runTool(
        find(() => other),
        { text: "x" },
        anonymous,
      ),
    ).toEqual({
      ok: false,
      reason: "refused",
      message: "Not yours.",
    });
  });
  test("any other error still says nothing, whatever it is called", async () => {
    const lookalike = Object.assign(new Error("password=hunter2"), { name: "ToolRefusal" });
    expect(
      await runTool(
        find(() => lookalike),
        { text: "x" },
        anonymous,
      ),
    ).toEqual({
      ok: false,
      reason: "failed",
    });
  });
  test("an empty message is a mistake of the tool", () => {
    expect(() => new ToolRefusal("  ")).toThrow("cannot be empty");
  });
});

describe("defineTool and registry", () => {
  test("an incomplete declaration throws with the fix", () => {
    const base = {
      name: "ok_tool",
      description: "d",
      access: "public",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object" },
      execute: async () => ({}),
    } as const;
    expect(() => defineTool({ ...base, name: "Bad Name" })).toThrow("snake_case");
    expect(() => defineTool({ ...base, description: " " })).toThrow("description");
    expect(() => defineTool({ ...base, inputSchema: { type: "object" } })).toThrow(
      "additionalProperties",
    );
    expect(() => defineTool({ ...base, access: "everyone" as never })).toThrow("access");
  });
  test("a title and hints are checked when the tool is declared", () => {
    const base = {
      name: "ok_tool",
      description: "d",
      access: "public",
      inputSchema: { type: "object", additionalProperties: false },
      outputSchema: { type: "object" },
      execute: async () => ({}),
    } as const;
    expect(defineTool({ ...base, title: "Ok", annotations: { readOnlyHint: true } }).title).toBe(
      "Ok",
    );
    expect(() => defineTool({ ...base, title: " " })).toThrow("title must not be empty");
    expect(() => defineTool({ ...base, annotations: { readonlyHint: true } as never })).toThrow(
      "annotations take only",
    );
    expect(() =>
      defineTool({ ...base, annotations: { readOnlyHint: true, destructiveHint: true } }),
    ).toThrow("read-only tool changes nothing");
    // The explicit false OpenAI and Anthropic ask for on a read tool is not a contradiction.
    expect(() =>
      defineTool({ ...base, annotations: { readOnlyHint: true, destructiveHint: false } }),
    ).not.toThrow();
  });
  test("two tools with one name stop the boot", () => {
    expect(() => createToolRegistry([echo, echo])).toThrow('"echo_text" is declared twice');
  });
  test("specs expose only what the model may read", () => {
    const registry = createToolRegistry([echo, secret]);
    expect(registry.specs(["echo_text"])).toEqual([
      {
        name: "echo_text",
        description: "Repeats the text.",
        inputSchema: echo.inputSchema as Record<string, unknown>,
      },
    ]);
  });
});

describe("schema", () => {
  test("a required name every object inherits is still missing", () => {
    const schema = { type: "object", required: ["constructor", "toString"] } as const;
    expect(isValid(schema, {})).toBe(false);
    expect(checkSchema(schema, {})).toEqual(["$.constructor: missing", "$.toString: missing"]);
    expect(isValid(schema, JSON.parse('{"constructor":1,"toString":2}'))).toBe(true);
  });

  test("isValid and checkSchema agree", () => {
    const schema = {
      type: "object",
      required: ["a"],
      additionalProperties: false,
      properties: {
        a: { type: ["integer", "null"] },
        b: { type: "array", items: { enum: ["x", "y"] }, maxItems: 2 },
      },
    } as const;
    for (const value of [
      { a: 1 },
      { a: null, b: ["x"] },
      {},
      { a: 1.5 },
      { a: 1, c: 1 },
      { a: 1, b: ["z"] },
      { a: 1, b: ["x", "y", "x"] },
      "text",
      null,
    ])
      expect(isValid(schema, value)).toBe(checkSchema(schema, value).length === 0);
  });
});
