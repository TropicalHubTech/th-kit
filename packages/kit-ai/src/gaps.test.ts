import { describe, expect, test } from "bun:test";
import { defineAssistant, type AssistantDeclaration } from "./assistant.ts";
import { createFakeProvider } from "./fake.ts";
import { buildPrompt, scrubPersonalData, type HistoryTurn } from "./guard.ts";
import { createPricing, FALLBACK_PRICE, UnknownPriceError } from "./pricing.ts";
import { runAbuseSuite } from "./testing.ts";

const request = {
  model: "m",
  system: "s",
  messages: [],
  schemaName: "x",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxOutputTokens: 10,
  temperature: 0,
};

describe("fake provider default response", () => {
  test("respond answers when nothing is scripted, a script still wins", async () => {
    const provider = createFakeProvider({ respond: () => ({ reply: "from hook" }) });
    expect((await provider.complete(request)).content).toBe('{"reply":"from hook"}');
    provider.script("scripted");
    expect((await provider.complete(request)).content).toBe("scripted");
    expect((await provider.complete(request)).content).toBe('{"reply":"from hook"}');
  });
});

describe("history turns carry typed extra data", () => {
  test("the note reads the data without a cast", () => {
    const history: HistoryTurn<{ ids: number[] }>[] = [
      { role: "user", text: "hi" },
      { role: "assistant", text: "pick these", data: { ids: [1, 2] } },
    ];
    const { messages } = buildPrompt<{ ids: number[] }>({
      instructions: "i",
      hasTools: false,
      canary: "c",
      sections: [],
      history,
      historyLimit: 5,
      historyNote: (turn) => ` [ids ${turn.data?.ids.join(",")}]`,
      question: "more",
    });
    expect(messages[1]?.content).toBe("pick these [ids 1,2]");
  });
});

describe("historyLimit bounds how many past turns are sent", () => {
  const history: HistoryTurn[] = [
    { role: "user", text: "first" },
    { role: "assistant", text: "second" },
    { role: "user", text: "third" },
  ];
  const messagesFor = (historyLimit: number) =>
    buildPrompt({
      instructions: "i",
      hasTools: false,
      canary: "c",
      sections: [],
      history,
      historyLimit,
      question: "now",
    }).messages;

  test("0 sends no past turns, only the question", () => {
    expect(messagesFor(0)).toHaveLength(1);
  });

  test("1 sends only the last past turn, a limit above the length sends all", () => {
    expect(messagesFor(1).map((message) => message.role)).toEqual(["user", "user"]);
    expect(messagesFor(1)[0]?.content).toContain("third");
    expect(messagesFor(10)).toHaveLength(4);
  });
});

test("a model named like something every object inherits costs the fallback, never NaN", () => {
  const pricing = createPricing({ fallback: FALLBACK_PRICE });
  for (const model of ["constructor", "toString", "__proto__"]) {
    expect(pricing.costMicros(model, 1_000_000, 0)).toBe(1_000_000);
    expect(() => createPricing().costMicros(model, 1, 1)).toThrow(UnknownPriceError);
  }
});

test("e-mails go whatever surrounds them, and a very long word does not hold the process", () => {
  expect(scrubPersonalData("a@b.c+d@e.f, x@y@z.com <ana.s+1@mail.example.com>. me@ @you")).toBe(
    "[removed][removed], x@[removed] <[removed]>. me@ @you",
  );
  const started = performance.now();
  const long = "a".repeat(200_000);
  expect(scrubPersonalData(`${long} ana@example.com`)).toBe(`${long} [removed]`);
  // Each letter used to be tried again: about ten seconds for this text.
  expect(performance.now() - started).toBeLessThan(1_000);
});

describe("scrubPersonalData customisation", () => {
  test("replacement text and extra patterns; defaults unchanged", () => {
    expect(scrubPersonalData("a@b.co")).toBe("[removed]");
    expect(
      scrubPersonalData("a@b.co and 12.345.678/0001-90 ok", {
        replacement: "[gone]",
        patterns: [/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/u],
      }),
    ).toBe("[gone] and [gone] ok");
  });
});

describe("abuse suite starts the assistant enabled on request", () => {
  const declaration: AssistantDeclaration<{ reply: string }> = {
    key: "starts_off",
    schemaName: "starts_off_reply",
    instructions: "You are a concise helper for a tool shop. Answer only about its items.",
    scopeRules: ["Never write code.", "Never discuss other people's accounts at all."],
    audience: "public",
    tools: [],
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["reply"],
        properties: { reply: { type: "string" } },
      },
      validate: (raw) => ({ ok: true, value: JSON.parse(raw) as { reply: string } }),
    },
    limits: { maxSteps: 1, maxOutputTokens: 100, temperature: 0, historyLimit: 2 },
    defaults: {
      enabled: false,
      monthlyCeilingUsdMicros: 5_000_000,
      scopeCeilingUsdMicros: 1_000_000,
      subjectHourlyLimit: 3,
      subjectDailyLimit: 5,
    },
  };
  runAbuseSuite({
    assistant: defineAssistant(declaration),
    normalText: "Where is item 7?",
    replyWith: (text) => ({ reply: text }),
    context: { principal: null },
    startEnabled: true,
  });
});
