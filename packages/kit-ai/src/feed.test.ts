// What is shown of an answer while it is written reaches its store often enough to look alive and rarely enough not to flood it.
import { describe, expect, test } from "bun:test";
import { createTextFeed } from "./feed.ts";

/** A clock and timers the test moves by hand. */
function clock() {
  let at = 0;
  const waiting = new Map<number, { due: number; run(): void }>();
  let next = 0;
  return {
    now: () => at,
    timers: {
      set(run: () => void, ms: number) {
        next += 1;
        waiting.set(next, { due: at + ms, run });
        return next;
      },
      clear: (handle: unknown) => void waiting.delete(handle as number),
    },
    /** Moves time forward, running what falls due on the way; lets the writes in flight end after each one. */
    async advance(ms: number) {
      const end = at + ms;
      for (;;) {
        const [id, entry] = [...waiting.entries()].sort((a, b) => a[1].due - b[1].due)[0] ?? [];
        if (!entry || entry.due > end) break;
        waiting.delete(id as number);
        at = Math.max(at, entry.due);
        entry.run();
        await Promise.resolve();
        await Promise.resolve();
      }
      at = end;
    },
  };
}

function feedOf(refreshMs = 5_000) {
  const time = clock();
  const wrote: { at: number; text: string }[] = [];
  const feed = createTextFeed({
    write: async (text) => void wrote.push({ at: time.now(), text }),
    intervalMs: 150,
    refreshMs,
    now: time.now,
    timers: time.timers,
  });
  return { time, wrote, feed };
}

describe("the text of an answer on its way to the store", () => {
  test("the first text goes at once, and what follows goes at most every interval, the last one winning", async () => {
    const { time, wrote, feed } = feedOf();

    feed.push("Hello");
    await time.advance(0);
    for (const text of ["Hello, all", "Hello, all well", "Hello, all well with"]) {
      await time.advance(40);
      feed.push(text);
    }
    await time.advance(200);
    feed.push("Hello, all well with you");
    await time.advance(300);

    expect(wrote).toEqual([
      { at: 0, text: "Hello" },
      { at: 150, text: "Hello, all well with" },
      { at: 320, text: "Hello, all well with you" },
    ]);
  });

  test("a text that stops changing is said again after the refresh time, and a new one does not wait for it", async () => {
    const { time, wrote, feed } = feedOf(1_000);

    feed.push("First");
    await time.advance(0);
    // The refresh is waiting for 1 s when the text changes: the change goes out at the interval, not at the refresh.
    await time.advance(100);
    feed.push("First and second");
    await time.advance(100);
    await time.advance(1_100);

    expect(wrote.map(({ at, text }) => [at, text])).toEqual([
      [0, "First"],
      [150, "First and second"],
      [1_150, "First and second"],
    ]);
  });

  test("tells the newest text pushed before it is written, and an empty one after a take back", async () => {
    const { time, wrote, feed } = feedOf();

    feed.push("Hello");
    await time.advance(0);
    feed.push("Hello again");

    expect(feed.latest()).toBe("Hello again");
    expect(wrote.map(({ text }) => text)).toEqual(["Hello"]);

    feed.push("");
    await time.advance(150);
    expect(feed.latest()).toBe("");
    expect(wrote.map(({ text }) => text)).toEqual(["Hello", ""]);
  });

  test("a write that fails is told, not repeated, and the next text goes as usual", async () => {
    const time = clock();
    const errors: unknown[] = [];
    const wrote: string[] = [];
    const feed = createTextFeed({
      write: async (text) => {
        wrote.push(text);
        if (text === "bad") throw new Error("store down");
      },
      intervalMs: 150,
      onError: (error) => errors.push(error),
      now: time.now,
      timers: time.timers,
    });

    feed.push("bad");
    await time.advance(0);
    feed.push("good");
    await time.advance(150);

    expect(wrote).toEqual(["bad", "good"]);
    expect(errors).toHaveLength(1);
  });

  test("writes nothing once closed", async () => {
    const { time, wrote, feed } = feedOf();
    feed.push("One");
    await time.advance(0);
    feed.push("Two");

    await feed.close();
    await time.advance(1_000);

    expect(wrote.map(({ text }) => text)).toEqual(["One"]);
  });
});
