import { describe, expect, test } from "bun:test";
import { answer, defineAssistant, provisionAssistants } from "./assistant.ts";
import { createFakeProvider } from "./fake.ts";
import type { FallbackEvent } from "./fallback.ts";
import { createMemoryLedger } from "./ledger.ts";
import { createPricing } from "./pricing.ts";
import { createModelRouter } from "./router.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const request: CompletionRequest = {
  model: "writer",
  system: "rules",
  messages: [{ role: "user", content: "hi" }],
  schemaName: "answer",
  schema: { type: "object" },
  maxOutputTokens: 50,
  temperature: 0,
};
const price = (usd: number) => ({
  inputUsdMicrosPerMillionTokens: usd * 1_000_000,
  outputUsdMicrosPerMillionTokens: usd * 1_000_000,
});
const pricing = createPricing({ prices: { large: price(10), small: price(2) } });

const setup = () => {
  const main = createFakeProvider({ inputTokens: 100, outputTokens: 100 });
  const spare = createFakeProvider({ inputTokens: 100, outputTokens: 100 });
  const events: FallbackEvent[] = [];
  let clock = 0;
  const router = createModelRouter({
    providers: { main, spare },
    routes: {
      writer: [
        { provider: "main", model: "small" },
        { provider: "spare", model: "large" },
      ],
    },
    defaultRoute: "writer",
    pricing,
    onFallback: (event) => events.push(event),
    now: () => clock,
  });
  return { main, spare, events, router, wait: (ms: number) => (clock += ms) };
};

describe("model router", () => {
  test("a route is served by its first model and charged at the price of the one that served it", async () => {
    const { main, spare, router } = setup();
    main.script("first");
    const served = await router.complete(request);
    expect(served).toMatchObject({ content: "first", model: "small", costMicros: 400 });
    expect(spare.calls).toHaveLength(0);

    main.script(new AiProviderError("unavailable"));
    spare.script("second");
    expect(await router.complete(request)).toMatchObject({
      content: "second",
      model: "large",
      costMicros: 2_000,
    });
  });

  test("moves on only when nothing was charged", async () => {
    for (const code of ["not_configured", "model_unknown", "refused", "unavailable"] as const) {
      const { main, events, router } = setup();
      main.script(new AiProviderError(code));
      await router.complete(request);
      expect(events).toEqual([{ route: "writer", from: "main/small", to: "spare/large", code }]);
    }
    for (const code of ["timeout", "invalid_response"] as const) {
      const { main, spare, router } = setup();
      main.script(new AiProviderError(code));
      expect(router.complete(request)).rejects.toMatchObject({ code });
      expect(spare.calls).toHaveLength(0);
    }
  });

  test("the failure of the last target is the answer when none is left", async () => {
    const { main, spare, router } = setup();
    main.script(new AiProviderError("unavailable"));
    spare.script(new AiProviderError("refused"));
    expect(router.complete(request)).rejects.toMatchObject({ code: "refused" });
  });

  test("a target that failed is tried last until it has rested", async () => {
    const { main, spare, router, wait } = setup();
    main.script(new AiProviderError("unavailable"));
    await router.complete(request);
    await router.complete(request);
    expect([main.calls.length, spare.calls.length]).toEqual([1, 2]);
    wait(30_000);
    await router.complete(request);
    expect([main.calls.length, spare.calls.length]).toEqual([2, 2]);
  });

  test("what a provider left to be replayed never reaches another one", async () => {
    const seen: unknown[] = [];
    let isDown = false;
    const replaying = (name: string): AiProvider => ({
      defaultModel: name,
      async complete({ messages }) {
        if (name === "main" && isDown) throw new AiProviderError("unavailable");
        seen.push(messages.flatMap((message) => ("replay" in message ? [message.replay] : [])));
        return { content: "", model: name, inputTokens: 1, outputTokens: 1, replay: `of ${name}` };
      },
    });
    const router = createModelRouter({
      providers: { main: replaying("main"), spare: replaying("spare") },
      routes: {
        writer: [
          { provider: "main", model: "small" },
          { provider: "spare", model: "large" },
        ],
      },
      defaultRoute: "writer",
    });
    const { replay } = await router.complete(request);
    const next: CompletionRequest = {
      ...request,
      messages: [...request.messages, { role: "assistant", content: "", replay }],
    };
    await router.complete(next);
    isDown = true;
    await router.complete(next);
    expect(seen).toEqual([[], ["of main"], []]);
  });

  test("an assistant names its route, and the reservation covers the dearest model of it", async () => {
    const { main, spare, router } = setup();
    const helper = defineAssistant<{ reply: string }>({
      key: "helper",
      model: "writer",
      schemaName: "reply",
      instructions: "Help.",
      audience: "public",
      tools: [],
      output: {
        schema: { type: "object", required: ["reply"], properties: { reply: { type: "string" } } },
        validate: (raw) => ({ ok: true, value: JSON.parse(raw) as { reply: string } }),
      },
      limits: { maxSteps: 1, maxOutputTokens: 100, temperature: 0, historyLimit: 0 },
      defaults: {
        enabled: true,
        monthlyCeilingUsdMicros: 1_000_000,
        scopeCeilingUsdMicros: 1_000_000,
        subjectHourlyLimit: 10,
        subjectDailyLimit: 10,
      },
    });
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [helper]);
    main.script(new AiProviderError("unavailable"));
    spare.script({ reply: "Yes." });
    const result = await answer(
      helper,
      { provider: router, ledger, pricing: router.pricing },
      { reference: "m1", question: "Is it open?", context: { principal: null } },
    );
    expect(result).toMatchObject({ ok: true, usage: { model: "writer", costMicros: 2_000 } });
    expect(await ledger.monthSpentMicros("helper")).toBe(2_000);
    expect(router.pricing.estimateCostMicros("writer", 300, 100)).toBe(
      pricing.estimateCostMicros("large", 300, 100),
    );
  });
});
