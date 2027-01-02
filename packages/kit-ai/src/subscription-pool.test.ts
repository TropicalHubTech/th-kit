import { describe, expect, test } from "bun:test";
import { coveredProvider, createSubscriptionPool, type SubscriptionRest } from "./connections.ts";
import { createModelRouter } from "./router.ts";
import { fakeUsageLimit } from "./testing.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const request: CompletionRequest = {
  model: "claude-sonnet-5-6",
  system: "rules",
  messages: [{ role: "user", content: "hi" }],
  schemaName: "answer",
  schema: { type: "object" },
  maxOutputTokens: 100,
  temperature: 0,
};
const opus = { ...request, model: "claude-opus-5" };

interface Entry {
  id: string;
  version: string;
  rest?: SubscriptionRest | null;
}

const ignore = () => {};
const must = <Value>(value: Value | undefined): Value => {
  if (value === undefined) throw new Error("missing");
  return value;
};

/** Subscriptions whose answers the test decides, one by one. */
function setUp(entries: Entry[] = ["one", "two"].map((id) => ({ id, version: "v1" }))) {
  const clock = { now: Date.UTC(2027, 0, 2) };
  const listed = { entries };
  const asked: string[] = [];
  const closed: string[] = [];
  const rests: [string, SubscriptionRest | null][] = [];
  /** What the next call of a subscription does; answering when empty. */
  const next = new Map<string, (() => Promise<void>)[]>();
  const pool = createSubscriptionPool({
    list: async () => listed.entries,
    connect: ({ id, version }: Entry) => ({
      defaultModel: "claude-sonnet-5-6",
      close: () => void closed.push(`${id}@${version}`),
      async complete({ model }: CompletionRequest) {
        asked.push(`${id}@${version}`);
        await next.get(id)?.shift()?.();
        return { content: "{}", model, inputTokens: 1, outputTokens: 1 };
      },
    }),
    onRest: ({ id }, rest) => void rests.push([id, rest]),
    now: () => clock.now,
  });
  const plan = (id: string, step: () => Promise<void>) =>
    void next.set(id, [...(next.get(id) ?? []), step]);
  const fails = (id: string, error: Error) =>
    plan(id, async () => {
      throw error;
    });
  /** A call that waits: `end` answers it, or fails it with the error given. */
  const held = (id: string) => {
    let end: (error?: Error) => void = ignore;
    plan(
      id,
      () =>
        new Promise<void>((resolve, reject) => {
          end = (error) => (error ? reject(error) : resolve());
        }),
    );
    return (error?: Error) => end(error);
  };
  const ids = async (model?: string) => (await pool.usable(model)).map(({ id }) => id);
  const provider = async (id: string): Promise<AiProvider> =>
    must((await pool.usable()).find((one) => one.id === id)).provider;
  const fail = async (id: string, error: Error, asks: CompletionRequest = request) => {
    const one = await provider(id);
    fails(id, error);
    await expect(one.complete(asks)).rejects.toBe(error);
  };
  return { pool, clock, listed, asked, closed, rests, fails, held, ids, provider, fail };
}

describe("a pool of subscriptions", () => {
  test("gives them in order with their entry and their connection", async () => {
    const { pool, listed } = setUp();
    const [first, second] = await pool.usable();
    expect([first?.id, second?.id]).toEqual(["one", "two"]);
    expect(first?.source).toBe(must(listed.entries[0]));
    expect(typeof first?.connection.close).toBe("function");
    // The same objects while nothing changed, so a router built on them can be kept.
    expect((await pool.usable())[0]?.provider).toBe(must(first).provider);
  });

  test("one that reached its limit leaves until its hour, and is back when it answers", async () => {
    const { clock, rests, ids, fail, provider } = setUp();
    const retryAt = clock.now + 3 * HOUR;
    await fail("one", fakeUsageLimit({ retryAt, limitWindow: "five_hour" }));
    expect(await ids()).toEqual(["two"]);
    expect(rests).toEqual([["one", { reason: "limit", until: retryAt }]]);
    clock.now = retryAt;
    expect(await ids()).toEqual(["one", "two"]);
    await (await provider("one")).complete(request);
    expect(rests.at(-1)).toEqual(["one", null]);
    expect(rests).toHaveLength(2);
  });

  test("a refused one leaves for the hour that is assumed; a passing failure rests nobody", async () => {
    const { clock, rests, ids, fail } = setUp();
    for (const code of ["unavailable", "timeout", "invalid_response", "model_unknown"] as const)
      await fail("one", new AiProviderError(code));
    expect(rests).toEqual([]);
    await fail("one", new AiProviderError("refused"));
    expect(rests).toEqual([["one", { reason: "refused", until: clock.now + HOUR }]]);
    // Refused after a tool already ran: the kit wraps it so that no other connection repeats the tool.
    await fail(
      "two",
      new AiProviderError("invalid_response", "x", { cause: new AiProviderError("refused") }),
    );
    expect(await ids()).toEqual([]);
  });

  test("the window of a family rests only the models of that family", async () => {
    const { clock, rests, ids, fail, provider, asked } = setUp();
    const retryAt = clock.now + DAY;
    await fail("one", fakeUsageLimit({ retryAt, limitWindow: "seven_day_opus" }), opus);
    expect(rests).toEqual([["one", { reason: "limit", until: retryAt, family: "opus" }]]);
    expect(await ids(opus.model)).toEqual(["two"]);
    expect(await ids("opus")).toEqual(["two"]);
    expect(await ids(request.model)).toEqual(["one", "two"]);
    expect(await ids()).toEqual(["one", "two"]);
    // A provider held from before does not ask for what is known to be out.
    asked.length = 0;
    const one = await provider("one");
    await expect(one.complete(opus)).rejects.toMatchObject({
      code: "unavailable",
      isUsageLimit: true,
      retryAt,
    });
    expect(asked).toEqual([]);
    await one.complete(request);
    expect(asked).toEqual(["one@v1"]);
    expect(rests).toHaveLength(1);
    // A limit of the whole subscription is told over the one of a family.
    await fail("one", fakeUsageLimit({ retryAt: retryAt - HOUR, limitWindow: "five_hour" }));
    expect(rests.at(-1)).toEqual(["one", { reason: "limit", until: retryAt - HOUR }]);
    expect(await ids()).toEqual(["two"]);
  });

  test("the limit of a family holds under every name that says the family", async () => {
    const { clock, ids, fail } = setUp();
    await fail(
      "one",
      fakeUsageLimit({ retryAt: clock.now + DAY, limitWindow: "seven_day_opus" }),
      opus,
    );
    for (const name of [
      "claude-opus-5-fast",
      "claude-opus-5[1m]",
      "anthropic/claude-opus-4.5",
      "us.anthropic.claude-opus-4-20250514-v1:0",
      "Claude-Opus-5",
    ])
      expect(await ids(name)).toEqual(["two"]);
    // Names that do not say which model answers: asked once, not held back on a guess.
    for (const name of ["default", "best", "opusplan"])
      expect(await ids(name)).toEqual(["one", "two"]);
  });

  test("a name that was told of a limit is not asked again, whatever family the window names", async () => {
    const cases = [
      ["default", "seven_day_opus"],
      ["best", "seven_day_opus"],
      ["opusplan", "seven_day_opus"],
      ["claude-opus-5", "seven_day_sonnet"],
    ] as const;
    for (const [model, limitWindow] of cases) {
      const { clock, ids, fail, rests } = setUp();
      const limit = () => fakeUsageLimit({ retryAt: clock.now + DAY, limitWindow });
      await fail("one", limit(), { ...request, model });
      expect(await ids(model)).toEqual(["two"]);
      expect(rests).toHaveLength(1);
    }
  });

  test("two names that are told of the same window are both held back", async () => {
    const { clock, ids, held, provider } = setUp();
    const one = await provider("one");
    const ends = [held("one"), held("one")];
    const calls = ["default", "best"].map((model) =>
      one.complete({ ...request, model }).catch(ignore),
    );
    for (const end of ends)
      end(fakeUsageLimit({ retryAt: clock.now + DAY, limitWindow: "seven_day_opus" }));
    await Promise.all(calls);
    expect([await ids("default"), await ids("best")]).toEqual([["two"], ["two"]]);
  });

  test("an hour that cannot be true is not believed", async () => {
    const cases = [
      [-HOUR, HOUR],
      [0, HOUR],
      [Number.NaN, HOUR],
      [1000 * DAY, 8 * DAY],
    ] as const;
    for (const [said, rested] of cases) {
      const { clock, rests, fail } = setUp();
      await fail("one", fakeUsageLimit({ retryAt: clock.now + said }));
      expect(rests).toEqual([["one", { reason: "limit", until: clock.now + rested }]]);
    }
  });

  test("a rest the app had stored holds after a restart, bounded, and is cleared once it answers", async () => {
    const now = Date.UTC(2027, 0, 2);
    const { clock, rests, ids, provider } = setUp([
      { id: "one", version: "v1", rest: { reason: "limit", until: now + 1000 * DAY } },
      { id: "two", version: "v1", rest: { reason: "limit", until: now - HOUR } },
    ]);
    expect(await ids()).toEqual(["two"]);
    await (await provider("two")).complete(request);
    expect(rests).toEqual([["two", null]]);
    clock.now = now + 8 * DAY;
    await (await provider("one")).complete(request);
    expect(rests.at(-1)).toEqual(["one", null]);
    // The app has not written it yet: what was already cleared does not come back.
    clock.now = now;
    expect(await ids()).toEqual(["one", "two"]);
  });

  test("a new version clears the rest, and what left the list is closed", async () => {
    const { clock, listed, closed, rests, ids, fail, asked, provider } = setUp();
    const retryAt = clock.now + HOUR;
    await fail("one", fakeUsageLimit({ retryAt }));
    await (await provider("two")).complete(request);
    // The stored rest is still the old one when the new credential is listed.
    listed.entries = [{ id: "one", version: "v2", rest: { reason: "limit", until: retryAt } }];
    expect(await ids()).toEqual(["one"]);
    expect(await ids()).toEqual(["one"]);
    expect(rests.at(-1)).toEqual(["one", null]);
    expect(closed.sort()).toEqual(["one@v1", "two@v1"]);
    asked.length = 0;
    await (await provider("one")).complete(request);
    expect(asked).toEqual(["one@v2"]);
  });
});

describe("calls of a pool that cross each other", () => {
  test("several failing together tell one rest", async () => {
    const { clock, rests, ids, held, provider } = setUp();
    const one = await provider("one");
    const ends = [held("one"), held("one"), held("one")];
    const calls = ends.map(() => one.complete(request).catch(ignore));
    for (const end of ends) {
      end(fakeUsageLimit());
      clock.now += 1000;
    }
    await Promise.all(calls);
    expect(rests).toHaveLength(1);
    expect(await ids()).toEqual(["two"]);
  });

  test("an hour that is said replaces an assumed one, even when it is earlier", async () => {
    const { clock, rests, held, provider } = setUp();
    const one = await provider("one");
    const [blind, told] = [held("one"), held("one")];
    const calls = [one.complete(request).catch(ignore), one.complete(request).catch(ignore)];
    blind(fakeUsageLimit());
    await calls[0];
    told(fakeUsageLimit({ retryAt: clock.now + 60_000 }));
    await calls[1];
    expect(rests.at(-1)).toEqual(["one", { reason: "limit", until: clock.now + 60_000 }]);
  });

  test("a success of a call that began before the limit does not clear it", async () => {
    const { rests, ids, held, provider, fail } = setUp();
    const one = await provider("one");
    const end = held("one");
    const early = one.complete(request);
    await fail("one", fakeUsageLimit());
    end();
    await early;
    expect(await ids()).toEqual(["two"]);
    expect(rests).toHaveLength(1);
  });

  test("nor one that another process stored while it was under way", async () => {
    const { clock, listed, rests, ids, held, provider } = setUp();
    const one = await provider("one");
    const end = held("one");
    const early = one.complete(request);
    const rest = { reason: "limit" as const, until: clock.now + HOUR };
    listed.entries = [{ id: "one", version: "v1", rest }];
    expect(await ids()).toEqual([]);
    end();
    await early;
    expect(await ids()).toEqual([]);
    expect(rests).toEqual([]);
  });

  test("a late failure of a limit that already ended adds no rest", async () => {
    const { clock, rests, ids, held, provider, fail } = setUp();
    const one = await provider("one");
    const end = held("one");
    const late = one.complete(request).catch(ignore);
    const retryAt = clock.now + HOUR;
    await fail("one", fakeUsageLimit({ retryAt }));
    clock.now = retryAt + 1;
    end(fakeUsageLimit({ retryAt }));
    await late;
    expect(await ids()).toEqual(["one", "two"]);
    expect(rests).toHaveLength(1);
    // A call made after that hour which still says it is another matter: it is not asked in a loop.
    await fail("one", fakeUsageLimit({ retryAt }));
    expect(await ids()).toEqual(["two"]);
  });

  test("a late failure of an old version, or of one that left the list, rests nothing", async () => {
    const { listed, rests, ids, held, provider } = setUp();
    const [one, two] = [await provider("one"), await provider("two")];
    const [endOne, endTwo] = [held("one"), held("two")];
    const calls = [one.complete(request).catch(ignore), two.complete(request).catch(ignore)];
    listed.entries = [{ id: "one", version: "v2" }];
    expect(await ids()).toEqual(["one"]);
    endOne(fakeUsageLimit());
    endTwo(new AiProviderError("refused"));
    await Promise.all(calls);
    expect(await ids()).toEqual(["one"]);
    expect(rests).toEqual([]);
  });

  test("an older list that arrives after a newer one changes nothing", async () => {
    const answers: ((entries: Entry[]) => void)[] = [];
    const connected: string[] = [];
    const pool = createSubscriptionPool({
      list: () => new Promise<Entry[]>((resolve) => void answers.push(resolve)),
      connect: ({ version }: Entry) => {
        connected.push(version);
        return { defaultModel: "m", complete: () => Promise.reject(new Error("not asked")) };
      },
    });
    const first = pool.usable();
    const second = pool.usable();
    answers[1]?.([{ id: "one", version: "new" }]);
    await second;
    answers[0]?.([{ id: "one", version: "old" }]);
    expect((await first).map(({ source }) => source.version)).toEqual(["new"]);
    expect(connected).toEqual(["new"]);
  });

  test("an app that fails to store a rest does not break the call", async () => {
    const reported: unknown[] = [];
    const pool = createSubscriptionPool({
      list: async () => [{ id: "one", version: "v1" }],
      connect: () => ({
        defaultModel: "m",
        complete: () => Promise.reject(fakeUsageLimit()),
      }),
      onRest: async () => {
        throw new Error("the database is down");
      },
      onRestError: (error) => void reported.push(error),
    });
    const [one] = await pool.usable();
    await expect(must(one).provider.complete(request)).rejects.toMatchObject({
      isUsageLimit: true,
    });
    expect(await pool.usable()).toEqual([]);
    // The write, and the one tried again by the `usable` after it.
    expect(reported).toHaveLength(2);
  });
});

describe("a store shared by two processes", () => {
  test("keeps the rest the other one stored for the new credential", async () => {
    for (const hasOwnRest of [false, true]) {
      const { clock, listed, rests, ids, fail } = setUp([{ id: "one", version: "v1" }]);
      if (hasOwnRest) await fail("one", fakeUsageLimit({ retryAt: clock.now + HOUR }));
      else await ids();
      const told = rests.length;
      const rest = { reason: "limit" as const, until: clock.now + 5 * HOUR };
      listed.entries = [{ id: "one", version: "v2", rest }];
      expect(await ids()).toEqual([]);
      expect(rests).toHaveLength(told);
    }
  });

  test("writes nothing over a new credential that has no rest stored", async () => {
    const { clock, listed, rests, ids, fail } = setUp([{ id: "one", version: "v1" }]);
    await fail("one", fakeUsageLimit({ retryAt: clock.now + HOUR }));
    listed.entries = [{ id: "one", version: "v2", rest: null }];
    expect(await ids()).toEqual(["one"]);
    expect(rests).toHaveLength(1);
  });
});

describe("what a pool stores", () => {
  /** A pool of one whose store the test holds back or breaks. */
  function stored() {
    const clock = { now: Date.UTC(2027, 0, 2) };
    const listed: { entries: Entry[] } = { entries: [{ id: "one", version: "v1" }] };
    const landed: (SubscriptionRest | null)[] = [];
    const store = { next: [] as (() => Promise<void>)[], reported: 0 };
    let failure: Error | null = null;
    const pool = createSubscriptionPool({
      list: async () => listed.entries,
      connect: () => ({
        defaultModel: "m",
        complete: async ({ model }: CompletionRequest) => {
          if (failure) throw failure;
          return { content: "{}", model, inputTokens: 1, outputTokens: 1 };
        },
      }),
      onRest: async (_entry: Entry, rest) => {
        await store.next.shift()?.();
        landed.push(rest);
      },
      onRestError: () => void store.reported++,
      now: () => clock.now,
    });
    let provider: AiProvider | undefined;
    const ask = async (error: Error | null = null) => {
      provider ??= must((await pool.usable())[0]).provider;
      failure = error;
      await provider.complete(request).catch(ignore);
      await settled();
    };
    const usable = async () => {
      const found = await pool.usable();
      await settled();
      return found.length;
    };
    const breaks = () => void store.next.push(() => Promise.reject(new Error("down")));
    const holds = () => {
      let release = ignore;
      store.next.push(() => new Promise<void>((resolve) => void (release = resolve)));
      return async () => {
        release();
        await settled();
      };
    };
    const limit = () => fakeUsageLimit({ retryAt: clock.now + HOUR });
    const rest = () => ({ reason: "limit", until: clock.now + HOUR }) as const;
    return { clock, listed, landed, store, ask, usable, breaks, holds, limit, rest };
  }
  /** Lets the writes that wait for each other run. */
  const settled = () => Bun.sleep(0);

  test("a slow rest never lands after the word that it is back", async () => {
    const { clock, landed, ask, holds, limit, rest } = stored();
    const expected = rest();
    const release = holds();
    await ask(limit());
    clock.now += HOUR;
    await ask();
    expect(landed).toEqual([]);
    await release();
    expect(landed).toEqual([expected, null]);
  });

  test("a rest that could not be stored is written at the next question", async () => {
    const { landed, store, ask, usable, breaks, limit, rest } = stored();
    const expected = rest();
    breaks();
    await ask(limit());
    expect([landed, store.reported]).toEqual([[], 1]);
    expect(await usable()).toBe(0);
    expect(await usable()).toBe(0);
    expect(landed).toEqual([expected]);
  });

  test("a return that could not be stored is written at the next answer", async () => {
    const { clock, landed, ask, breaks, limit, rest } = stored();
    const expected = rest();
    await ask(limit());
    clock.now += HOUR;
    breaks();
    await ask();
    await ask();
    await ask();
    expect(landed).toEqual([expected, null]);
  });

  test("a rest that could not be stored and is over is not written", async () => {
    const { clock, landed, ask, usable, breaks, limit } = stored();
    breaks();
    await ask(limit());
    clock.now += HOUR;
    await usable();
    await ask();
    expect(landed).toEqual([]);
  });

  test("a rest still on its way when the credential is replaced is cleared after it", async () => {
    const { listed, landed, ask, usable, holds, limit, rest } = stored();
    const expected = rest();
    const release = holds();
    await ask(limit());
    listed.entries = [{ id: "one", version: "v2" }];
    expect(await usable()).toBe(1);
    await release();
    expect(landed).toEqual([expected, null]);
  });
});

test("a connection wrapped to cost zero is still closed when it leaves the list", async () => {
  let entries: Entry[] = [{ id: "one", version: "v1" }];
  let closed = 0;
  const pool = createSubscriptionPool({
    list: async () => entries,
    connect: () =>
      coveredProvider({
        defaultModel: "m",
        close: () => void closed++,
        complete: () => Promise.reject(new Error("not asked")),
      }),
  });
  await pool.usable();
  entries = [];
  await pool.usable();
  expect(closed).toBe(1);
});

test("the next subscription answers the same question through the router", async () => {
  const { pool, asked, fails, ids } = setUp();
  const ask = async () => {
    const subscriptions = await pool.usable(request.model);
    const router = createModelRouter({
      providers: Object.fromEntries(subscriptions.map(({ id, provider }) => [id, provider])),
      routes: {
        main: subscriptions.map(({ id }) => ({ provider: id, model: request.model })),
      },
      defaultRoute: "main",
    });
    return router.complete({ ...request, model: "main" });
  };
  fails("one", fakeUsageLimit());
  await ask();
  expect(asked).toEqual(["one@v1", "two@v1"]);
  expect(await ids()).toEqual(["two"]);
});
