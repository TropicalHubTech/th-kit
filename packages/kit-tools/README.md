<div align="center">

# 🧰 @tropicalhub/kit-tools

**Declare a tool once. Serve it to your AI assistant and your MCP server, with the same rules on both doors.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-tools?color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-tools)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-ready-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-native-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)

</div>

---

## ✨ Why

- 🎯 **Write once, serve twice.** One `ToolDefinition` feeds the tool-use loop of [`kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai) and the MCP endpoint of [`kit-mcp`](https://www.npmjs.com/package/@tropicalhub/kit-mcp).
- 🛡️ **One gate for every call.** `runTool` does authorization, input check, execution and output check in a single place, so a tool is refused identically everywhere.
- ✋ **Sensitive calls wait for a person when the assistant asks.** Declare `approve: true` or a predicate on the tool; `kit-ai` pauses before running it and resumes with approve, edit or deny. `needsApproval` is the same check, and the MCP server refuses a registry with an approval-gated tool so the gate cannot be skipped.
- 🔒 **Outputs are checked.** With `additionalProperties: false` on the output schema (at every level), a field it does not list fails the call as `bad_output` instead of reaching the model or the remote client. Without it, extra fields pass through, so build the result field by field.
- 💥 **Fails at boot, not at the first call.** An incomplete declaration throws with the fix in the message.
- 🪶 **Tiny and dependency free.** A small JSON-schema checker built for the subset that model gateways enforce.

## ⚡ Performance

Access check, input validation, execution and output validation add <!-- bench:tools.runToolOverheadMicros -->0.32 µs to a tool call.

| What                                            | Measured                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| Overhead of `runTool` over calling the function | <!-- bench:tools.runToolOverheadMicros -->0.32 µs                         |
| Registry lookup plus `runTool`, one thread      | <!-- bench:tools.callsPerSecond /1000000 -->2.29 million calls per second |
| Validate a typical input                        | <!-- bench:tools.validateInputMicros -->0.078 µs                          |
| Size (gzip)                                     | <!-- bench:size.sizes.kit-tools.gzipBytes /1000 -->2.0 KB                 |

The tool body does nothing and the schema is small (two properties); a large schema costs more.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-tools
# or
npm install @tropicalhub/kit-tools
pnpm add @tropicalhub/kit-tools
```

## 🚀 Quick start

```ts
import { defineTool, createToolRegistry, runTool } from "@tropicalhub/kit-tools";

const STOCK = new Map([
  ["hammer", { name: "Hammer", quantity: 12 }],
  ["saw", { name: "Hand saw", quantity: 0 }],
]);

const checkStock = defineTool<{ sku: string }, { name: string; inStock: boolean }>({
  name: "check_stock",
  description:
    "Tells whether an item is in stock. Ask for it when the person wants to know if something is available.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["sku"],
    properties: { sku: { type: "string", minLength: 1, maxLength: 40 } },
  },
  outputSchema: {
    type: "object",
    required: ["name", "inStock"],
    properties: { name: { type: "string" }, inStock: { type: "boolean" } },
  },
  async execute({ sku }) {
    const item = STOCK.get(sku);
    if (!item) throw new Error("unknown sku");
    return { name: item.name, inStock: item.quantity > 0 };
  },
});

const registry = createToolRegistry([checkStock]);

const result = await runTool(checkStock, { sku: "hammer" }, { principal: null });
// { ok: true, output: { name: "Hammer", inStock: true } }
```

## 🧭 Core concepts

### 🏷️ Declaring a tool

| Field                     | What it is                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `name`                    | `snake_case`, 3 to 41 characters, unique in a registry                                        |
| `description`             | Written for the model: what the tool does and when to ask for it                              |
| `access`                  | `"public"` (anyone) or `"authenticated"` (needs `context.principal`)                          |
| `approve`                 | `true`, `false` or `(input, context) => boolean`: asks a person before `kit-ai` runs the call |
| `inputSchema`             | An object schema with `additionalProperties: false`                                           |
| `outputSchema`            | Checked on what `execute` returns; set `additionalProperties: false`                          |
| `execute(input, context)` | Async function that returns the output                                                        |

A caller that can give up on a call passes `runTool` a `signal`, and `execute` gets it as a third argument, `{ signal }`: stop your slow work when it aborts. `kit-ai` does so for its deadlines and aborts.

### 🚦 Running a tool: `runTool`

`runTool(tool, input, context, options?)` never throws. It resolves to a result you can switch on:

```ts
const result = await runTool(checkStock, { sku: 5 }, { principal: null }, { explain: true });

if (!result.ok) {
  console.log(result.reason); // "bad_input"
  console.log(result.problems); // ["$.sku: expected string, got integer"]
}
```

| `reason`     | When                                                      |
| ------------ | --------------------------------------------------------- |
| `forbidden`  | The tool is `authenticated` and the call has no principal |
| `bad_input`  | The input does not fit `inputSchema`                      |
| `failed`     | `execute` threw (the cause never leaks)                   |
| `bad_output` | The returned value does not fit `outputSchema`            |
| `refused`    | `execute` threw a `ToolRefusal`; `message` says why       |

> 🩺 Pass `onError: (error) => ...` to learn why a call ended in `failed` or `bad_output` (error tracking). The caller never sees it.

> ⚠️ `explain: true` adds the list of schema problems. Use it for developers and remote agents, never for end users.

A refusal you expect, and want the caller to understand, is said on purpose:

```ts
import { ToolRefusal } from "@tropicalhub/kit-tools";

execute: async ({ sku }, context) => {
  const item = await catalog.find(sku, context.principal);
  if (!item) throw new ToolRefusal("This item does not exist.");
  return { inStock: item.count > 0 };
};
```

The result is `{ ok: false, reason: "refused", message }`, the model of `kit-ai` and the MCP client are told the message, and `onError` is not: nothing broke. Only a `ToolRefusal` speaks; any other error still answers `failed` and nothing else. Write the message for whoever called, with nothing they may not see (the same words for "does not exist" and "is not yours").

### ✋ Tools that wait for approval

```ts
const issueRefund = defineTool<{ amount: number }, { refunded: number }>({
  name: "issue_refund",
  description: "Refunds an order.",
  access: "authenticated",
  approve: ({ amount }) => amount >= 100, // or true for every call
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

`approve` only applies to the assistant loop (`kit-ai`), which pauses before any tool of the step runs and returns `approval_required` with the pending calls; `resumeAnswer` continues with approve, edit or deny decisions. `runTool` itself does not pause, and `createMcpServer` throws at boot if the registry contains a tool whose `approve` is `true` or a function, because MCP has no approval step. Keep read tools and approval-gated tools in separate registries when both doors exist. `needsApproval(tool, input, context)` answers the same question for your own orchestrator; it fails closed when the predicate throws.

### 👤 Authenticated tools and context

`context.principal` comes from your session (cookie, token), never from an argument or from text a user typed. `execute` must return only what that principal may see.

```ts
import { defineTool, type ToolContext } from "@tropicalhub/kit-tools";

interface ShopContext extends ToolContext {
  orders: { countFor(user: string): number };
}

const myOrders = defineTool<Record<string, never>, { count: number }, ShopContext>({
  name: "my_orders",
  description: "How many orders the signed-in person has.",
  access: "authenticated",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", required: ["count"], properties: { count: { type: "integer" } } },
  async execute(_input, context) {
    return { count: context.orders.countFor(context.principal as string) };
  },
});
```

### 📚 The registry

```ts
const registry = createToolRegistry([checkStock, myOrders]);

registry.names(); // ["check_stock", "my_orders"]
registry.get("check_stock"); // the ToolDefinition, or undefined
registry.specs(["check_stock"]); // [{ name, description, inputSchema }] for a model or MCP client
```

Two tools with the same name stop the boot, even if they are identical.

### ✅ The JSON-schema checker

The checker covers the subset tools and model gateways use: `type` (one or a list), `enum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`, `maxItems`, `minLength`, `maxLength`, `minimum` and `maximum`.

```ts
import { isValid, checkSchema, type JsonSchema } from "@tropicalhub/kit-tools";

const schema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["age"],
  properties: { age: { type: "integer", minimum: 0 } },
};

isValid(schema, { age: 30 }); // true (allocation free: the hot path)
checkSchema(schema, { age: -1, extra: 1 }); // ["$.age: below the minimum", "$.extra: not allowed"]
```

<details>
<summary>📖 API reference</summary>

| Export                                                                    | Kind     | Purpose                                              |
| ------------------------------------------------------------------------- | -------- | ---------------------------------------------------- |
| `defineTool`                                                              | function | Declares a tool and validates the declaration now    |
| `createToolRegistry`                                                      | function | Unique-name registry: `get`, `names`, `all`, `specs` |
| `runTool`                                                                 | function | Authorization, input check, execution, output check  |
| `isValid`                                                                 | function | `true` when a value fits a schema                    |
| `checkSchema`                                                             | function | The list of problems, empty when the value fits      |
| `JsonSchema`                                                              | type     | The supported schema subset                          |
| `ToolDefinition`, `ToolContext`, `ToolAccess`, `ToolSpec`, `ToolRegistry` | types    | Declaration and registry shapes                      |
| `ToolRunResult`, `ToolFailure`, `RunToolOptions`                          | types    | `runTool` result and options                         |

</details>

## 🤝 Pairs well with

- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai): declarative assistants whose tool-use loop runs your tools (it also re-exports everything from this package).
- 🔌 [`@tropicalhub/kit-mcp`](https://www.npmjs.com/package/@tropicalhub/kit-mcp): an MCP server over HTTP built from the same registry.

## 🧪 Testing

`runTool` is a plain async function, so a tool test needs no server:

```ts
import { expect, test } from "bun:test";

test("an anonymous caller cannot use an authenticated tool", async () => {
  expect(await runTool(myOrders, {}, { principal: null })).toEqual({
    ok: false,
    reason: "forbidden",
  });
});
```

## 🤖 For AI agents

This package ships an agent skill (`tropicalhub-kit-tools`) that teaches Claude Code, Cursor, Codex and other coding agents how to use it correctly: the declarative model, a setup that compiles, the common patterns, the pitfalls and how to test. Install it into your agent with:

```bash
bunx @tropicalhub/skills install
```

The command copies the skills of every installed `@tropicalhub/*` package from `node_modules` into the skills folder of your agent. The package also ships `llms.txt`, `llms-full.txt` and an `AGENTS.md` with the full reference, generated from the code.

## 📄 License

MIT © Tropical Hub
