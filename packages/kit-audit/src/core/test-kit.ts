import { vi } from "../test-kit/vi.ts";
import type { AuditBatch } from "./event.ts";
import { createAuditRecorder, type AuditRecorderOptions } from "./recorder.ts";
import type { AuditSendResult, AuditTransport } from "./transport.ts";

/** Fake clock: timers fire only when `advance` moves time past them. */
export function setup(
  overrides: Partial<Omit<AuditRecorderOptions, "transport">> & {
    beacon?: AuditTransport["beacon"];
  } = {},
) {
  const { beacon, ...rest } = overrides;
  let time = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const sent: AuditBatch[] = [];
  const results: Array<AuditSendResult | Error> = [];
  const send = vi.fn(async (batch: AuditBatch) => {
    sent.push(structuredClone(batch));
    const next = results.length > 1 ? results.shift()! : (results[0] ?? { ok: true });
    if (next instanceof Error) throw next;
    return next as AuditSendResult;
  });
  const recorder = createAuditRecorder({
    sessionId: "s1",
    openedAt: 5,
    userId: () => "u1",
    version: "1.0.0",
    screen: () => "100x100",
    transport: { send, ...(beacon ? { beacon } : {}) },
    now: () => time,
    setTimer: (run, ms) => {
      seq += 1;
      timers.set(seq, { at: time + ms, run });
      return seq;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
    ...rest,
  });
  async function advance(ms: number) {
    time += ms;
    for (const [id, t] of timers) {
      if (t.at <= time) {
        timers.delete(id);
        t.run();
      }
    }
    await vi.advanceTimersByTimeAsync(0);
  }
  return { recorder, send, sent, results, timers, advance, now: () => time };
}
