# Testing assistants

Everything here runs offline with `bun test`. Tests never need a key or a network.

## Fake provider

`createFakeProvider(options?)` answers from a script, then from `options.respond`, then with the plainest value that fits the schema (`fillSchema`: strings `"ok"`, numbers `0`, booleans `true`, arrays empty, first enum value). It stores every request in `provider.calls` (a structured clone, so later mutation does not matter).

- `provider.script(...responses)` queues one response per model call, in order. A response is an object (JSON-encoded), a string (raw text, useful for fenced or malformed output), `askForTools({ name, input }, ...)` (a turn that asks for tools), an `AiProviderError` (a failing call) or a function of the request.
- `provider.reset()` clears calls and the queue. The queue is shared: script what each test needs, and use a fresh provider per test.
- `options.defaultModel` (default `fake/default`), `latencyMs`, `inputTokens`, `outputTokens`, `respond(request)`.
- The default answer can fail your own `validate` (an empty array against `minItems`, `"ok"` against an enum). Script explicit answers for anything beyond a smoke test.

```ts
import { expect, test } from "bun:test";
import {
  answer,
  AiProviderError,
  createFakeProvider,
  createMemoryLedger,
  createPricing,
  FALLBACK_PRICE,
  provisionAssistants,
} from "@tropicalhub/kit-ai";
import { stockHelper } from "./stock-helper";

async function setup() {
  const provider = createFakeProvider();
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [stockHelper]);
  return { provider, ledger };
}
const ask = (
  deps: Awaited<ReturnType<typeof setup>>,
  reference: string,
  question = "Is the hammer in stock?",
) => answer(stockHelper, deps, { reference, question, context: { principal: null } });

test("a failed model call is a friendly code and is never repeated", async () => {
  const deps = await setup();
  deps.provider.script(new AiProviderError("unavailable"));
  expect(await ask(deps, "t:1")).toMatchObject({ ok: false, code: "provider" });
  expect(deps.provider.calls).toHaveLength(1);
});

test("the same reference calls the model once", async () => {
  const deps = await setup();
  await ask(deps, "t:2");
  expect(await ask(deps, "t:2")).toMatchObject({ ok: false, code: "duplicate" });
  expect(deps.provider.calls).toHaveLength(1);
});

test("a reply the model should not give is stopped", async () => {
  const deps = await setup();
  deps.provider.script({ reply: "See https://example.com/offer now." });
  expect(await ask(deps, "t:3")).toMatchObject({
    ok: false,
    code: "invalid_output",
    detail: "code_or_link",
  });
});

// An invented model name has no price and is refused (`price_unknown`): give it one. The default fake model (`fake/default`)
// costs zero, so there even a ceiling of 0 never trips.
test("a ceiling is enforced (a non-fake model name makes the estimate non-zero)", async () => {
  const deps = await setup();
  await deps.ledger.update("stock-helper", { model: "vendor/priced", monthlyCeilingUsdMicros: 0 });
  const result = await answer(
    stockHelper,
    { ...deps, pricing: createPricing({ fallback: FALLBACK_PRICE }) },
    { reference: "t:4", question: "Hammer?", context: { principal: null } },
  );
  expect(result).toMatchObject({ ok: false, code: "budget" });
  expect(deps.provider.calls).toHaveLength(0);
});

test("a switched-off assistant makes no call", async () => {
  const deps = await setup();
  await deps.ledger.update("stock-helper", { enabled: false });
  expect(await ask(deps, "t:5")).toMatchObject({ ok: false, code: "disabled" });
});

test("the person's text reaches the model only inside the delimited block", async () => {
  const deps = await setup();
  await ask(deps, "t:6", "UNIQUE-MARKER can you help?");
  expect(deps.provider.calls[0]?.system).not.toContain("UNIQUE-MARKER");
  expect(deps.provider.calls[0]?.messages.at(-1)?.content).toContain("<user_message>");
});
```

Test per-person limits by passing `subject` and a low `subjectHourlyLimit` through `ledger.update`; without `subject` the limit never applies.

For a tool with `approve`, script the ask, assert `approval_required` and that the tool did not run or execute, round-trip `resume` through `JSON.stringify`/`JSON.parse`, then call `resumeAnswer` with one decision per pending call (`approve`, `edit` or `deny`) and assert the tool ran once and `provider.calls` contains no repeated request. Assert a second call with the same resume returns `duplicate`.

## Abuse suite

`runAbuseSuite({ assistant, normalText, replyWith, context, ledger?, startEnabled?, attacks? })` from `@tropicalhub/kit-ai/testing` registers `bun:test` tests for one declaration. Call it at module top level, not inside a `test`. It proves: plain English attacks are refused before any paid call; a model that leaks the control code or the rules never reaches the caller (and a link, when `forbidLinks`); user text is delimited data and a typed closing tag cannot escape; a failed call is friendly and not repeated; duplicate work calls once; switched off and over-ceiling make no call; the ceiling holds under 12 concurrent calls.

- `normalText` must be a message your assistant answers normally; `replyWith(text)` must build a raw model answer that your schema accepts with `text` in its free field.
- If the assistant is declared with `defaults.enabled: false`, pass `startEnabled: true`.
- Extra attacks (other languages) go in `attacks`, and your custom `screen` must refuse them.
- To prove the ceiling on the real database, pass a `ledger` factory that returns an empty Postgres ledger on every call. The suite already provisions the assistant's switch itself, so the factory must not: apply the schema, truncate, and return the ledger.

```ts
import { type CostLedger } from "@tropicalhub/kit-ai";
import { createPostgresLedger, fromBunSql } from "@tropicalhub/kit-ai/postgres";
import { runAbuseSuite } from "@tropicalhub/kit-ai/testing";
import { stockHelper } from "./stock-helper";

const raw = process.env.DATABASE_URL;
const sql = raw ? new Bun.SQL(raw) : undefined;

// A throwaway database only: this truncates the ledger tables.
async function freshPostgresLedger(): Promise<CostLedger> {
  if (!sql) throw new Error("DATABASE_URL is required");
  await sql.unsafe(await Bun.file("node_modules/@tropicalhub/kit-ai/sql/ai-ledger.sql").text());
  await sql.unsafe("TRUNCATE ai_features, ai_usage");
  return createPostgresLedger(fromBunSql(sql));
}

runAbuseSuite({
  assistant: stockHelper,
  normalText: "Is the hammer in stock?",
  replyWith: (text) => ({ reply: text }),
  context: { principal: null },
  ledger: freshPostgresLedger,
});
```

- Run it in your project with `DATABASE_URL=postgres://... bun test`, pointing at a throwaway Postgres (for example a `postgres:17-alpine` container started just for the run). Without `DATABASE_URL` the factory throws, so keep this file out of runs that have no database (or leave `ledger` out to stay in memory).

## Provider and gateway tests

`createGatewayProvider({ ..., fetch })` accepts a `fetch` stub: assert the request body (`response_format`, `tools`, `max_tokens`) and return a canned OpenAI-dialect payload (`choices[0].message.content` or `tool_calls`, plus `usage`). Status 400 or 404 maps to `model_unknown`, 401 or 403 to `refused`, other non-2xx to `unavailable`, a timeout to `timeout`, a body that is not a chat completion to `invalid_response`.

## Streaming

The fake streams when the call has `onText`: `createFakeProvider({ chunkCharacters: 5 })` cuts the answer into small pieces, `chunkDelayMs` slows them down for a development screen. `failMidStream(partial, error?)` scripts a call that breaks half way, by default with a code that keeps the reserved cost.

```ts
import { expect, test } from "bun:test";
import {
  createFakeProvider,
  createMemoryLedger,
  failMidStream,
  answer,
  provisionAssistants,
} from "@tropicalhub/kit-ai";
import { streamingHelper } from "./helper"; // declares output.stream: streamedField("reply")

test("a cut call leaves no text behind", async () => {
  const provider = createFakeProvider({ chunkCharacters: 4 });
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [streamingHelper]);
  provider.script(failMidStream('{"reply":"Yes, the hammer is in'));
  const seen: string[] = [];
  const result = await answer(
    streamingHelper,
    { provider, ledger, onText: (text) => seen.push(text) },
    { reference: "t:9", question: "Hammer?", context: { principal: null } },
  );
  expect(result).toMatchObject({ ok: false, code: "provider" });
  expect(seen.at(-1) ?? "").toBe("");
});
```
