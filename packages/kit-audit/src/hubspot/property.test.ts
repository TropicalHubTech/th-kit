import fc from "fast-check";
import { describe, expect, it } from "bun:test";
import {
  DEFAULT_FORMAT_PROFILE as profile,
  appendAuditBatch,
  decodeAuditValue,
  encodeAuditValue,
  parseAuditLog,
  type AuditSession,
  type NormalizedAuditBatch,
} from "./index.ts";
import { pruneAuditLog } from "./prune.ts";
import { renderAuditLog, sessionsOf, type AuditLog } from "./model.ts";

/** Fixed seed: a failure in CI reproduces locally. */
const FAST = { numRuns: 60, seed: 20_261_103 };
const SLOW = { numRuns: 6, seed: 20_261_103 };

const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);

const kindArb = fc.constantFrom("open", "click", "edit", "api", "error", "warn", "info");

/** One batch of a plan: which session it belongs to and what it carries. */
type Step = {
  session: number;
  texts: Array<{ kind: string; text: string }>;
};

function stepsArb(maxTextLength: number, maxEvents: number) {
  return fc.array(
    fc.record({
      session: fc.integer({ min: 0, max: 5 }),
      texts: fc.array(
        fc.record({
          kind: kindArb,
          text: fc.string({
            unit: "grapheme-ascii",
            minLength: 1,
            maxLength: maxTextLength,
          }),
        }),
        { minLength: 1, maxLength: maxEvents },
      ),
    }),
    { minLength: 1, maxLength: 40 },
  );
}

function batchFor(session: number, firstN: number, texts: Step["texts"]): NormalizedAuditBatch {
  return {
    sessionId: `sess-${session}-abcdef`,
    openedAt: T0 + session * 1000,
    userId: "1",
    userName: "",
    version: "1.0.0",
    screen: "1366x650",
    events: texts.map((entry, index) => ({
      n: firstN + index,
      at: T0 + session * 1000 + firstN + index,
      kind: entry.kind as NormalizedAuditBatch["events"][number]["kind"],
      // A letter in front keeps the text from being cleaned down to nothing.
      text: `x${entry.text}`,
    })),
  };
}

/** Replays a plan against one record and checks `check` after every append. */
function replay(
  steps: Step[],
  budget: number,
  check: (value: string, sessionId: string) => void,
): string {
  const next = new Map<number, number>();
  let value = "";
  for (const step of steps) {
    const firstN = next.get(step.session) ?? 1;
    next.set(step.session, firstN + step.texts.length);
    const batch = batchFor(step.session, firstN, step.texts);
    value = appendAuditBatch(value, batch, { now: T0 + 5000, env: "test", budget }, profile).value;
    check(value, batch.sessionId);
  }
  return value;
}

function sessionIdsIn(value: string): string[] {
  const text = decodeAuditValue(value, profile) ?? "";
  return sessionsOf(parseAuditLog(text, profile)).map((s) => s.id);
}

describe("property: append and prune with a small budget", () => {
  it("never writes more than the property accepts nor an empty value", () => {
    fc.assert(
      fc.property(stepsArb(300, 30), fc.integer({ min: 1500, max: 9000 }), (steps, budget) => {
        replay(steps, budget, (value) => {
          expect(value.length).toBeGreaterThan(0);
          expect(value.length).toBeLessThanOrEqual(budget);
          expect(value.length).toBeLessThanOrEqual(profile.propertyMaxCharacters);
        });
      }),
      FAST,
    );
  });

  it("never loses the session that just received the batch", () => {
    fc.assert(
      fc.property(stepsArb(300, 30), fc.integer({ min: 1500, max: 9000 }), (steps, budget) => {
        replay(steps, budget, (value, sessionId) => {
          expect(sessionIdsIn(value)).toContain(sessionId);
        });
      }),
      FAST,
    );
  });

  it("encode then decode is the identity for any text", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "binary", maxLength: 4000 }),
        fc.integer({ min: 10, max: 5000 }),
        (text, budget) => {
          const encoded = encodeAuditValue(text, profile, budget);
          fc.pre(encoded.value !== "");
          expect(decodeAuditValue(encoded.value, profile)).toBe(text);
        },
      ),
      FAST,
    );
  });

  it("encode then decode is the identity for repetitive text that compresses", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme", minLength: 1, maxLength: 30 }),
        fc.integer({ min: 100, max: 3000 }),
        (piece, repeat) => {
          const text = piece.repeat(repeat);
          const encoded = encodeAuditValue(text, profile, 500);
          expect(decodeAuditValue(encoded.value, profile)).toBe(text);
        },
      ),
      FAST,
    );
  });
});

describe("property: prune order", () => {
  /** A record with `count` sessions, some of them with errors. */
  function buildLog(count: number, errorFlags: boolean[], eventsPerSession: number): AuditLog {
    let value = "";
    for (let session = 0; session < count; session += 1) {
      const texts = Array.from({ length: eventsPerSession }, (_, index) => ({
        kind: errorFlags[session] && index % 7 === 0 ? "error" : "click",
        text: `event ${session}-${index} ${"z".repeat(index % 40)}`,
      }));
      value = appendAuditBatch(
        value,
        batchFor(session, 1, texts),
        { now: T0, env: "test", budget: 5_000_000 },
        profile,
      ).value;
    }
    return parseAuditLog(decodeAuditValue(value, profile), profile);
  }

  it("the first session and the two most recent are the last to go", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 4, max: 6 }),
        fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        fc.integer({ min: 300, max: 12_000 }),
        (count, errorFlags, budget) => {
          const log = buildLog(count, errorFlags, 60);
          const ids = sessionsOf(log).map((s) => s.id);
          const first = ids[0]!;
          const recent = ids.slice(-2);
          const middle = ids.slice(1, -2);
          const { log: pruned } = pruneAuditLog(log, profile, budget);
          const kept = new Set(sessionsOf(pruned).map((s) => s.id));
          const guarded = [first, ...recent];
          const middleGone = middle.every((id) => !kept.has(id));
          // A guarded session may only be missing once every middle one is.
          if (guarded.some((id) => !kept.has(id))) {
            expect(middleGone).toBe(true);
          }
        },
      ),
      FAST,
    );
  });

  it("the protected session outlives every other session", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 6 }),
        fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        fc.integer({ min: 300, max: 12_000 }),
        fc.integer({ min: 0, max: 5 }),
        (count, errorFlags, budget, pick) => {
          const log = buildLog(count, errorFlags, 60);
          const ids = sessionsOf(log).map((s) => s.id);
          const protectedSessionId = ids[pick % ids.length]!;
          const { log: pruned } = pruneAuditLog(log, profile, budget, {
            protectedSessionId,
          });
          const kept = sessionsOf(pruned).map((s) => s.id);
          if (kept.length > 0 && !kept.includes(protectedSessionId)) {
            // Only the last-resort empty record may lose it.
            expect(kept).toHaveLength(0);
          }
          expect(encodeAuditValue(renderAuditLog(pruned, profile), profile, budget).fits).toBe(
            true,
          );
        },
      ),
      FAST,
    );
  });
});

describe("property: append with the default budget", () => {
  it("stays under 65,536 characters with heavy random payloads", () => {
    fc.assert(
      fc.property(stepsArb(320, 200), (steps) => {
        replay(steps.slice(0, 12), profile.storedBudget, (value, id) => {
          expect(value.length).toBeGreaterThan(0);
          expect(value.length).toBeLessThanOrEqual(profile.propertyMaxCharacters);
          expect(sessionIdsIn(value)).toContain(id);
        });
      }),
      SLOW,
    );
  });
});

describe("property: resend is idempotent", () => {
  it("sending the same batch twice changes nothing", () => {
    fc.assert(
      fc.property(stepsArb(80, 10), fc.integer({ min: 2000, max: 60_000 }), (steps, budget) => {
        const next = new Map<number, number>();
        let value = "";
        for (const step of steps) {
          const firstN = next.get(step.session) ?? 1;
          next.set(step.session, firstN + step.texts.length);
          const batch = batchFor(step.session, firstN, step.texts);
          const options = { now: T0 + 5000, env: "test", budget };
          const once = appendAuditBatch(value, batch, options, profile);
          const twice = appendAuditBatch(once.value, batch, options, profile);
          expect(twice.duplicate).toBe(true);
          expect(twice.value).toBe(once.value);
          value = once.value;
        }
      }),
      FAST,
    );
  });

  it("a larger resend only adds what is new", () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: "grapheme-ascii", minLength: 1 }), {
          minLength: 2,
          maxLength: 20,
        }),
        fc.nat(),
        (texts, cut) => {
          const entries = texts.map((text) => ({ kind: "click", text }));
          const split = 1 + (cut % (entries.length - 1));
          const options = { now: T0, env: "test", budget: 5_000_000 };
          const partial = appendAuditBatch(
            "",
            batchFor(0, 1, entries.slice(0, split)),
            options,
            profile,
          );
          const resend = appendAuditBatch(partial.value, batchFor(0, 1, entries), options, profile);
          const whole = appendAuditBatch("", batchFor(0, 1, entries), options, profile);
          expect(resend.appended).toBe(entries.length - split);
          expect(resend.value).toBe(whole.value);
        },
      ),
      FAST,
    );
  });
});

describe("property: session header counters", () => {
  it("seq follows the highest event number seen", () => {
    fc.assert(
      fc.property(stepsArb(60, 8), (steps) => {
        const value = replay(steps, 5_000_000, () => undefined);
        const expected = new Map<string, number>();
        const next = new Map<number, number>();
        for (const step of steps) {
          const firstN = next.get(step.session) ?? 1;
          next.set(step.session, firstN + step.texts.length);
          expected.set(`sess-${step.session}-abcdef`, firstN + step.texts.length - 1);
        }
        const sessions = sessionsOf(
          parseAuditLog(decodeAuditValue(value, profile), profile),
        ) as AuditSession[];
        for (const session of sessions) {
          expect(session.seq).toBe(expected.get(session.id) as number);
        }
      }),
      FAST,
    );
  });
});
