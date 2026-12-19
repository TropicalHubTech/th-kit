import { describe, expect, it } from "bun:test";
import { browserPtBR } from "./locale.ts";
import { installLongTaskObserver } from "./long-task.ts";

function fakeObserver(supported: readonly string[] = ["longtask"]) {
  let callback: (list: { getEntries: () => Array<{ duration: number }> }) => void;
  const state = { observed: undefined as object | undefined, disconnected: 0 };
  class FakeObserver {
    static supportedEntryTypes = supported;
    constructor(cb: typeof callback) {
      callback = cb;
    }
    observe(init: object) {
      state.observed = init;
    }
    disconnect() {
      state.disconnected += 1;
    }
  }
  return {
    FakeObserver,
    state,
    emit: (...durations: number[]) =>
      callback({
        getEntries: () => durations.map((duration) => ({ duration })),
      }),
  };
}

describe("long task observer (opt-in)", () => {
  it("records only tasks at or above the threshold, as warn with the duration", () => {
    const { FakeObserver, state, emit } = fakeObserver();
    const records: Array<[string, string]> = [];
    const stop = installLongTaskObserver({
      record: (kind, text) => records.push([kind, text]),
      locale: browserPtBR,
      thresholdMs: 150,
      observer: FakeObserver,
    });
    expect(state.observed).toEqual({ type: "longtask", buffered: true });
    emit(60, 149, 150.4, 800);
    expect(records).toEqual([
      ["warn", "tarefa longa bloqueou a tela por 150 ms"],
      ["warn", "tarefa longa bloqueou a tela por 800 ms"],
    ]);
    stop();
    expect(state.disconnected).toBe(1);
  });

  it("does nothing when the host has no longtask entry type or no observer", () => {
    const { FakeObserver, state } = fakeObserver(["paint"]);
    installLongTaskObserver({
      record: () => undefined,
      locale: browserPtBR,
      observer: FakeObserver,
    });
    expect(state.observed).toBeUndefined();
    expect(() =>
      installLongTaskObserver({
        record: () => undefined,
        locale: browserPtBR,
      })(),
    ).not.toThrow();
  });

  it("caps the lines of one session", () => {
    const { FakeObserver, emit } = fakeObserver();
    let lines = 0;
    installLongTaskObserver({
      record: () => (lines += 1),
      locale: browserPtBR,
      observer: FakeObserver,
    });
    emit(...Array.from({ length: 80 }, () => 300));
    expect(lines).toBe(50);
  });
});
