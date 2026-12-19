import { describe, expect, it } from "bun:test";
import { browserPtBR } from "./locale.ts";
import { createSpan } from "./span.ts";

function setup() {
  let time = 1_000;
  const records: Array<[string, string]> = [];
  const span = createSpan({
    record: (kind, text) => records.push([kind, text]),
    locale: browserPtBR,
    now: () => time,
  });
  return { span, records, tick: (ms: number) => (time += ms) };
}

describe("span", () => {
  it("records start, end and duration of a sync function and returns its value", () => {
    const { span, records, tick } = setup();
    const value = span("save", () => {
      tick(40);
      return 7;
    });
    expect(value).toBe(7);
    expect(records).toEqual([
      ["info", "início: save"],
      ["info", "fim: save (40 ms)"],
    ]);
  });

  it("records an async function after it settles", async () => {
    const { span, records, tick } = setup();
    const value = await span("load", async () => {
      await Promise.resolve();
      tick(120);
      return "done";
    });
    expect(value).toBe("done");
    expect(records.at(-1)).toEqual(["info", "fim: load (120 ms)"]);
  });

  it("rethrows a sync error intact and records the failure", () => {
    const { span, records } = setup();
    const failure = new Error("boom");
    let caught: unknown;
    try {
      span("x", () => {
        throw failure;
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect(records.at(-1)).toEqual(["error", "falhou: x (0 ms) · boom"]);
  });

  it("rejects with the same error object for an async failure", async () => {
    const { span, records } = setup();
    const failure = new TypeError("late");
    await expect(span("y", () => Promise.reject(failure))).rejects.toBe(failure);
    expect(records.at(-1)?.[0]).toBe("error");
  });

  it("does not break the call when recording throws", () => {
    const span = createSpan({
      record: () => {
        throw new Error("sink down");
      },
      locale: browserPtBR,
      now: () => 0,
    });
    expect(span("z", () => 5)).toBe(5);
  });
});
