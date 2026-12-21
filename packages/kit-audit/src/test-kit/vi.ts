/**
 * What these tests need and `bun:test` does not have: globals put in place for one test, and fake timers that let promises run
 * between two timers (`@sinonjs/fake-timers`).
 */
import FakeTimers from "@sinonjs/fake-timers";
import { mock, spyOn } from "bun:test";

const realSetTimeout = globalThis.setTimeout;
let clock: ReturnType<typeof FakeTimers.install> | undefined;
const replaced = new Map<string, PropertyDescriptor | undefined>();

const installed = () => {
  if (!clock) throw new Error("call vi.useFakeTimers() first");
  return clock;
};

export const vi = {
  fn: mock,
  spyOn,
  restoreAllMocks: () => mock.restore(),
  useFakeTimers() {
    clock?.uninstall();
    clock = FakeTimers.install({
      now: Date.now(),
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "Date",
        "performance",
      ],
    });
  },
  useRealTimers() {
    clock?.uninstall();
    clock = undefined;
  },
  setSystemTime: (time: number | Date) => installed().setSystemTime(time),
  advanceTimersByTime: (ms: number) => void installed().tick(ms),
  advanceTimersByTimeAsync: async (ms: number) => void (await installed().tickAsync(ms)),
  getTimerCount: () => installed().countTimers(),
  stubGlobal(name: string, value: unknown) {
    if (!replaced.has(name)) replaced.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  },
  unstubAllGlobals() {
    for (const [name, descriptor] of replaced) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    replaced.clear();
  },
  /** Waits, in real time, until an `import()` that already started has finished. */
  dynamicImportSettled: async () => {
    // The only module loaded on demand: a busy machine may take long to read it.
    await import("../browser/device/collector.ts");
    for (let turn = 0; turn < 5; turn++)
      await new Promise<void>((resolve) => realSetTimeout(resolve, 1));
  },
};
