import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createBurst } from "./burst.ts";
import type { FieldChange } from "./field-diff.ts";
import { createFakeClock } from "./testing.ts";

const change = (index: number): FieldChange => ({
  key: `field${index}`,
  label: `field${index}`,
  before: "a",
  after: "b",
});

function setupBurst(quietMs = 1000) {
  const clock = createFakeClock(0);
  const record = vi.fn();
  const burst = createBurst({
    ...clock,
    kind: "remote",
    record,
    quietMs,
    describe: (entries, details, rest) => `${entries}|${details}|${rest}`,
  });
  return { clock, record, burst };
}

describe("createBurst", () => {
  it("closes after a quiet period counted from the last change", async () => {
    const { clock, record, burst } = setupBurst();
    burst.add("row1", [change(1)]);
    await clock.advance(600);
    burst.add("row2", [change(2)]);
    await clock.advance(600);
    expect(record).not.toHaveBeenCalled();
    await clock.advance(401);
    expect(record).toHaveBeenCalledTimes(1);
    // Stamped with the time the burst started.
    expect(record).toHaveBeenCalledWith("remote", "2|row1 field1 a → b; row2 field2 a → b|0", 0);
    expect(clock.pendingTimers).toBe(0);
  });

  it("keeps at most six details and counts the rest", () => {
    const { record, burst } = setupBurst();
    burst.add(
      "row",
      Array.from({ length: 9 }, (_, index) => change(index)),
    );
    burst.flush();
    const text = record.mock.calls[0]![1] as string;
    expect(text.split("; ")).toHaveLength(6);
    expect(text.endsWith("|3")).toBe(true);
  });

  it("does nothing on flush when empty, and starts over after a flush", () => {
    const { record, burst } = setupBurst();
    burst.flush();
    expect(record).not.toHaveBeenCalled();
    burst.add("a", [change(1)]);
    burst.flush();
    burst.add("b", [change(2)]);
    burst.flush();
    expect(record.mock.calls.map((call) => call[1])).toEqual([
      "1|a field1 a → b|0",
      "1|b field2 a → b|0",
    ]);
  });

  it("closes at once when it reaches 500 groups, not before", () => {
    const { record, burst } = setupBurst();
    for (let index = 0; index < 499; index += 1) {
      burst.add(`row${index}`, [change(index)]);
    }
    expect(record).not.toHaveBeenCalled();
    burst.add("row499", [change(499)]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![1]).toMatch(/^500\|/);
  });

  it("closes at once when the streak lasts more than five seconds, not exactly five", async () => {
    const { clock, record, burst } = setupBurst(10_000);
    burst.add("row0", [change(0)]);
    await clock.advance(5000);
    burst.add("row1", [change(1)]);
    expect(record).not.toHaveBeenCalled();
    await clock.advance(1);
    burst.add("row2", [change(2)]);
    expect(record).toHaveBeenCalledTimes(1);
  });
});
