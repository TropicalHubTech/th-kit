/**
 * Deterministic driver shared by the golden generator (which runs it against
 * the reference implementation) and the golden test (which runs it against
 * this library). Same steps in, same batches out.
 */

export type GoldenEvent = { n: number; at: number; kind: string; text: string };
export type GoldenBatch = {
  sessionId: string;
  sentAt: number;
  openedAt: number;
  userId: string;
  userName?: string;
  version: string;
  screen: string;
  events: GoldenEvent[];
};

export type SendResult = { ok: true } | { ok: false; retry: boolean; fatal?: boolean };

type Line = { code?: string };

export type Step =
  | { op: "record"; kind: string; text: string; at?: number }
  | { op: "advance"; ms: number }
  | { op: "flush" }
  | { op: "finalize"; force?: boolean }
  | { op: "results"; values: SendResult[] }
  | {
      op: "itemUpdate";
      item: Line & { id: string };
      index: number;
      patch: object;
      source?: "local" | "remote";
    }
  | {
      op: "fieldsUpdate";
      scope: string;
      before: object;
      patch: object;
      source?: "local" | "remote";
    }
  | {
      op: "linesAppended";
      items: Line[];
      existing: unknown[];
      source?: "local" | "remote";
    }
  | {
      op: "lineInsertedAfter";
      afterId: string;
      item: Line;
      existing: Array<Line & { id: string }>;
    }
  | {
      op: "linesInsertedBefore";
      targetId: string;
      items: Line[];
      existing: Array<Line & { id: string }>;
    }
  | {
      op: "lineRemoved";
      itemId: string;
      existing: Array<Line & { id: string }>;
    }
  | {
      op: "linesRemoved";
      lines: Array<{ item: Line; index: number }>;
      how: "removed" | "deleted";
      reason?: string;
    }
  | { op: "documentReplaced"; lineCount: number; source?: "local" | "remote" };

export type Scenario = {
  name: string;
  /** `true`: the beacon accepts everything; `false`: it refuses; absent: no beacon. */
  beacon?: boolean;
  steps: Step[];
};

export type Clock = {
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

export type Adapter = {
  createRecorder: (options: {
    sessionId: string;
    openedAt: number;
    userId: () => string;
    version: string;
    screen: () => string;
    send: (batch: GoldenBatch, options?: { keepalive?: boolean }) => Promise<SendResult>;
    beacon?: (batch: GoldenBatch) => boolean;
    clock: Clock;
  }) => {
    record: (kind: string, text: string, at?: number) => void;
    flush: () => Promise<void>;
    finalize: (options?: { force?: boolean }) => void;
    onBeforeFlush: (hook: () => void) => void;
  };
  createMutations: (options: {
    record: (kind: string, text: string, at?: number) => void;
    clock: Clock;
  }) => Record<string, (...args: never[]) => unknown> & { flushAll: () => void };
};

const START = 1_000_000;

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function createClock() {
  let time = START;
  let seq = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: Clock = {
    now: () => time,
    setTimer: (run, ms) => {
      seq += 1;
      timers.set(seq, { at: time + ms, run });
      return seq;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
  };
  async function advance(ms: number) {
    const target = time + ms;
    for (;;) {
      let nextId = -1;
      let nextAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextId = id;
          nextAt = timer.at;
        }
      }
      if (nextId < 0) break;
      const timer = timers.get(nextId)!;
      timers.delete(nextId);
      time = Math.max(time, timer.at);
      timer.run();
      await settle();
    }
    time = target;
    await settle();
  }
  return { clock, advance };
}

export async function runScenario(
  adapter: Adapter,
  scenario: Scenario,
): Promise<{ sent: GoldenBatch[]; beacons: GoldenBatch[] }> {
  const { clock, advance } = createClock();
  const sent: GoldenBatch[] = [];
  const beacons: GoldenBatch[] = [];
  let results: SendResult[] = [];
  const recorder = adapter.createRecorder({
    sessionId: "sess-golden01",
    openedAt: START - 500,
    userId: () => "123",
    version: "1.0.0",
    screen: () => "1366x650",
    send: async (batch) => {
      sent.push(structuredClone(batch));
      const next = results.length > 1 ? results.shift()! : (results[0] ?? { ok: true });
      return next as SendResult;
    },
    ...(scenario.beacon === undefined
      ? {}
      : {
          beacon: (batch: GoldenBatch) => {
            beacons.push(structuredClone(batch));
            return scenario.beacon === true;
          },
        }),
    clock,
  });
  const mutations = adapter.createMutations({
    record: recorder.record,
    clock,
  });
  recorder.onBeforeFlush(mutations.flushAll);
  const call = mutations as unknown as Record<string, (...args: unknown[]) => void>;

  for (const step of scenario.steps) {
    switch (step.op) {
      case "record":
        recorder.record(step.kind, step.text, step.at);
        break;
      case "advance":
        await advance(step.ms);
        break;
      case "flush":
        await recorder.flush();
        await settle();
        break;
      case "finalize":
        recorder.finalize(step.force ? { force: true } : {});
        await settle();
        break;
      case "results":
        results = [...step.values];
        break;
      case "itemUpdate":
        call.itemUpdate!({
          item: step.item,
          index: step.index,
          patch: step.patch,
          source: step.source,
        });
        break;
      case "fieldsUpdate":
        call.fieldsUpdate!(step.scope, step.before, step.patch, step.source);
        break;
      case "linesAppended":
        call.linesAppended!(step.items, step.existing, step.source);
        break;
      case "lineInsertedAfter":
        call.lineInsertedAfter!(step.afterId, step.item, step.existing);
        break;
      case "linesInsertedBefore":
        call.linesInsertedBefore!(step.targetId, step.items, step.existing);
        break;
      case "lineRemoved":
        call.lineRemoved!(step.itemId, step.existing);
        break;
      case "linesRemoved":
        call.linesRemoved!(step.lines, step.how, "local", step.reason);
        break;
      case "documentReplaced":
        call.documentReplaced!(step.lineCount, step.source);
        break;
    }
  }
  return { sent, beacons };
}
