---
name: tropicalhub-kit-tools
description: Declares AI and MCP tools with @tropicalhub/kit-tools. Use when code imports "@tropicalhub/kit-tools" or the user asks to define a tool, add a function the model can call, validate tool input or output with a JSON schema, build a tool registry, gate a tool behind a signed-in user or a person's approval, or test a tool. Covers defineTool, createToolRegistry, runTool, needsApproval, approve, isValid, checkSchema, ToolContext, access "public" or "authenticated", additionalProperties false, outputSchema leaks, bad_input, bad_output and forbidden results. Use it before writing any tool that kit-ai assistants or a kit-mcp server will serve.
---

# @tropicalhub/kit-tools

Use this skill when a tool (a function an AI model or a remote MCP client may call) is declared, changed, reviewed or tested.

## Mental model

- A tool is a **declaration**: name, description for the model, access, input schema, output schema and `execute`. Write it once with `defineTool`.
- The same object is served by two doors: the tool-use loop of `@tropicalhub/kit-ai` and the HTTP server of `@tropicalhub/kit-mcp`. Both call `runTool`, so refusal and answer are identical on both. Never re-implement authorisation or validation in the door.
- `runTool` is the only place a tool runs: access check, input check, `execute`, output check. It never throws; it resolves to `{ ok: true, output }` or `{ ok: false, reason }`.
- `defineTool` validates the declaration at boot and throws with the fix in the message. An incomplete tool stops the process on start, not on the first call.
- Zero dependencies. The schema checker covers only a small JSON-schema subset (see Pitfalls).

## Install

```bash
bun add @tropicalhub/kit-tools
```

If the project already depends on `@tropicalhub/kit-ai`, import the same API from there (it re-exports `defineTool`, `createToolRegistry`, `runTool`, `isValid`, `checkSchema` and the types).

## Minimal correct tool

```ts
import { defineTool } from "@tropicalhub/kit-tools";

export const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock", // snake_case, 3 to 41 chars, unique in the registry
  description:
    "Tells whether an item is in stock. Ask for it when the person wants to know if something is available.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false, // required, or defineTool throws
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false, // see "Output schema is not a filter"
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    const item = new Map([["hammer", { name: "Hammer", quantity: 12 }]]).get(sku);
    if (!item) throw new Error("unknown sku"); // becomes { ok: false, reason: "failed" }, cause never leaks
    return { name: item.name, inStock: item.quantity > 0 };
  },
});
```

Rules the declaration must satisfy (each throws at boot):

- `name` matches `^[a-z][a-z0-9_]{2,40}$`.
- `description` is not empty. Write it for the model: what the tool does and when to ask for it.
- `access` is exactly `"public"` or `"authenticated"`.
- `inputSchema.type` is `"object"` and `inputSchema.additionalProperties` is `false`.
- `outputSchema.type` is set.
- `execute` is a function.

## Patterns

### 1. Authenticated tool with an extended context

`context.principal` comes from the session (cookie, token), never from an argument or from text the user typed. Extend `ToolContext` for anything else the tool needs and pass it as the third type argument.

```ts
import { defineTool, type ToolContext } from "@tropicalhub/kit-tools";

interface ShopContext extends ToolContext {
  orders: { countFor(user: string): number };
}

export const myOrders = defineTool<Record<string, never>, { count: number }, ShopContext>({
  name: "my_orders",
  description: "How many orders the signed-in person has.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["count"],
    properties: { count: { type: "integer" } },
  },
  async execute(_input, context) {
    // principal is non-null here: runTool refuses an anonymous call before execute runs
    return { count: context.orders.countFor(context.principal as string) };
  },
});
```

`execute` must return only what that principal may see. Scope every query by `context.principal`; never accept a user id as an input field.

### 2. Registry

```ts
import { createToolRegistry } from "@tropicalhub/kit-tools";
import { checkStock } from "./check-stock";
import { myOrders } from "./my-orders";

export const registry = createToolRegistry([checkStock, myOrders]);

registry.names(); // ["check_stock", "my_orders"]
registry.get("check_stock"); // ToolDefinition | undefined
registry.all(); // every tool, in declaration order
registry.specs(["check_stock"]); // [{ name, description, inputSchema }] for a model or an MCP client
```

Two tools with the same name throw at boot, even if identical. `kit-mcp` takes the registry; `kit-ai` takes tool objects directly (`tools: [{ tool: checkStock }]`).

### 2b. Ask a person before a sensitive tool runs

Declare `approve: true` for every valid call or a predicate for only some calls. `kit-ai` pauses before any tool of that step runs and returns `approval_required`; `resumeAnswer` continues with approve, edit (input checked again by the schema) or deny. `needsApproval(tool, input, context)` is the same check for your own orchestrator; a predicate that throws fails closed.

```ts
const issueRefund = defineTool<{ amount: number }, { refunded: number }>({
  name: "issue_refund",
  description: "Refunds an order.",
  access: "authenticated",
  approve: ({ amount }) => amount >= 100, // true: every valid call waits for a person
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["amount"],
    properties: { amount: { type: "integer", minimum: 1 } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["refunded"],
    properties: { refunded: { type: "integer" } },
  },
  async execute({ amount }) {
    return { refunded: amount };
  },
});
```

`approve` is enforced only by the assistant loop. `runTool` does not pause, and `createMcpServer` throws at boot if the registry has a tool whose `approve` is `true` or a function, because MCP has no approval step: keep approval-gated tools out of the MCP registry.

### 3. Run a tool and switch on the result

```ts
import { runTool } from "@tropicalhub/kit-tools";
import { checkStock } from "./check-stock";

const result = await runTool(checkStock, { sku: 5 }, { principal: null }, { explain: true });
if (!result.ok) {
  result.reason; // "forbidden" | "bad_input" | "failed" | "bad_output" | "refused"
  result.problems; // ["$.sku: expected string, got integer"] (only with explain: true)
}
```

| reason       | when                                                    |
| ------------ | ------------------------------------------------------- |
| `forbidden`  | tool is `authenticated` and `context.principal` is null |
| `bad_input`  | input does not fit `inputSchema`                        |
| `failed`     | `execute` threw (the cause is swallowed)                |
| `bad_output` | the returned value does not fit `outputSchema`          |
| `refused`    | `execute` threw a `ToolRefusal`; `message` says why     |

`onError: (error) => ...` tells the host why a call ended in `failed` or `bad_output`; the caller never sees it. `explain: true` adds the schema problems. Use it for developers and remote agents; never show it to end users.

### 4. Validate any value against a schema

```ts
import { checkSchema, isValid, type JsonSchema } from "@tropicalhub/kit-tools";

const schema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["age"],
  properties: { age: { type: "integer", minimum: 0 } },
};
isValid(schema, { age: 30 }); // true, allocation free: the hot path
checkSchema(schema, { age: -1, extra: 1 }); // ["$.age: below the minimum", "$.extra: not allowed"]
```

### 5. Optional or nullable fields

There is no "optional with default"; a field is optional when it is absent from `required`. A value that may be null uses a type list: `{ type: ["string", "null"] }`. Keep the TypeScript generic in step (`note?: string | undefined`, or `string | null`), because the project compiles with `exactOptionalPropertyTypes`.

## Pitfalls (read before shipping a tool)

1. **The output schema is not a filter.** Without `additionalProperties: false` an extra field returned by `execute` passes untouched and reaches the model or the MCP client. With it, an extra field makes the whole call `bad_output` (the field is not stripped). Either way, build the return value field by field in `execute`; never return a database row. Set `additionalProperties: false` on the output schema and on every nested object you care about: nested objects are only checked if they set it themselves.
2. **The checker supports a small subset only:** `type` (one or a list), `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`, `maxItems`, `minLength`, `maxLength`, `minimum`, `maximum`, `description`. Any other keyword (`oneOf`, `anyOf`, `$ref`, `pattern`, `format`, `default`, `const`) is silently ignored, so it validates nothing. Validate formats inside `execute` and throw. See `references/schema-subset.md`.
3. **`required` checks key presence, not value.** `{ a: undefined }` satisfies `required: ["a"]`. Under `isValid`, `1.0` is an integer; `1.5` is not.
4. **Nested input objects are open by default.** Only the top level is forced to `additionalProperties: false`. Set it on nested object schemas too, or unexpected keys arrive in `execute`.
5. **`failed` hides the cause.** An exception in `execute` surfaces only as `reason: "failed"`. Log inside `execute` (without personal data) if you need to debug. For a refusal the caller should understand ("This project does not exist."), `throw new ToolRefusal(message)`: it answers `refused` with that message on both doors and is not reported to `onError`. Never wrap a caught error's message in it, and answer "does not exist" and "is not yours" with the same words.
6. **Tool names are a shared namespace.** Names are unique per registry, and `kit-ai` additionally rejects two different tool objects with one name across assistants. Reuse the same object, do not redeclare.
7. **An `authenticated` tool cannot be listed on a `public` assistant** (`kit-ai` throws at boot). Declare the access honestly instead of working around it.
8. **Descriptions are prompts.** The model chooses tools from `description` and the field `description`s in the schema; "what it does and when to ask for it" beats a label. Keep names stable: renaming a tool breaks saved prompts and MCP clients.
9. **Keep tool output small.** `kit-ai` hands a result to the model only up to 4000 characters of JSON; a bigger one is replaced by a `bad_output` error for the model. Return summaries, ids and counts, not dumps.
10. **Do not put secrets or the principal in the schema or description:** both are sent to the model and, over MCP, to the client.
11. **`approve` is not enforced by `runTool` or by MCP.** The assistant loop checks it after access and input validation, and `createMcpServer` refuses a registry that contains an approval-gated tool. Do not expose a sensitive write through MCP expecting the approval gate to hold.

## Test a tool

`runTool` is a plain async function; no server or fake is needed. Test the authorisation and the output shape, not the framework.

```ts
import { expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import { checkStock } from "./check-stock";
import { myOrders } from "./my-orders";

test("an anonymous caller cannot use an authenticated tool", async () => {
  expect(await runTool(myOrders, {}, { principal: null })).toEqual({
    ok: false,
    reason: "forbidden",
  });
});

test("a malformed input is refused with the reason", async () => {
  expect(await runTool(checkStock, { sku: 5 }, { principal: null })).toEqual({
    ok: false,
    reason: "bad_input",
  });
});
```

For an assistant test use the fake provider from `kit-ai`; for the MCP door use `createMcpTestClient` from `@tropicalhub/kit-mcp/testing`. Run with `bun test`.

## Before you say you are done

- [ ] Name is snake_case, descriptive and unique; description says what it does and when to use it.
- [ ] `access` is the honest one; authenticated tools read `context.principal`, never an id argument.
- [ ] Input schema has `additionalProperties: false` (nested objects too) and bounds (`maxLength`, `minimum`, `maxItems`).
- [ ] Output schema has `additionalProperties: false`; `execute` builds the result field by field; result is small.
- [ ] No schema keyword outside the supported subset is relied upon for validation.
- [ ] Tests cover `forbidden`, `bad_input`, one happy path with `runTool`, and approval pause/resume when `approve` is declared.
- [ ] `bun run typecheck` (or `tsc --noEmit`) is clean under `exactOptionalPropertyTypes`.

## Reference

Complete API and rules: `node_modules/@tropicalhub/kit-tools/llms-full.txt` and `node_modules/@tropicalhub/kit-tools/README.md`.
