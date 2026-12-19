/**
 * Test helper for the code that CONSUMES the audit: starts a real browser
 * audit over an in-memory transport and a fake clock, so a test can assert
 * "this action produced this line" without a network or real timers.
 *
 * Import from `@tropicalhub/kit-audit/browser/testing`; never from app code.
 */
import type { AuditEvent, AuditKind } from "../core/index.ts";
import {
  createCollectingTransport,
  createFakeClock,
  type CollectingTransport,
  type FakeClock,
} from "../core/testing.ts";
import { startBrowserAudit, type BrowserAudit, type BrowserAuditOptions } from "./browser-audit.ts";

/** A delivered event together with the session that produced it. */
export type TestAuditRecord = AuditEvent & { sessionId: string };

/** Read side of a test audit: what reached the in-memory transport. Only delivered lines show up; call `flush()` first. */
export type TestAuditReader = {
  /** Every delivered event, in delivery order, across sessions. A fresh array on each read. */
  readonly records: TestAuditRecord[];
  /** Ids of the sessions that delivered something, in order of first delivery. */
  sessions: () => string[];
  /** Text of every delivered event, in delivery order. */
  lines: () => string[];
  /** Last delivered event of your own, optionally of one kind; the automatic session-opening line is skipped. */
  last: (kind?: AuditKind) => TestAuditRecord | undefined;
  /** Delivered events of one kind. */
  findByKind: (kind: AuditKind) => TestAuditRecord[];
  /** Delivers what is buffered now (the session-opening line included). Await it before reading. */
  flush: () => Promise<void>;
  /** Forgets what was delivered so far; the session keeps recording. */
  clear: () => void;
  /** The in-memory transport behind the audit. */
  transport: CollectingTransport;
  /** The fake clock driving the recorder; `advance` fires its timers. */
  clock: FakeClock;
};

/** Options of `createTestAudit`; everything has a default. The transport and the clock are the helper's. */
export type TestAuditOptions = Partial<
  Omit<BrowserAuditOptions, "transport" | "userId" | "version">
> & {
  /** Declared user id. Default: `test-user`. */
  userId?: string;
  /** App version. Default: `0.0.0-test`. */
  version?: string;
};

/** A running test audit: the reader plus the audit itself. */
export type TestAudit = TestAuditReader & {
  /** The real browser audit; call `record`, `span`, or `stop` on it. */
  audit: BrowserAudit;
};

/** Reads sessions, lines and events out of a collecting transport. Shared by the framework wrappers. */
export function createTestAuditReader(parts: {
  transport: CollectingTransport;
  clock: FakeClock;
  flush: () => Promise<void>;
}): TestAuditReader {
  const { transport, clock } = parts;
  const records = (): TestAuditRecord[] =>
    transport.batches.flatMap((batch) =>
      batch.events.map((event) => ({ ...event, sessionId: batch.sessionId })),
    );
  return {
    get records() {
      return records();
    },
    sessions: () => [...new Set(transport.batches.map((b) => b.sessionId))],
    lines: () => records().map((record) => record.text),
    last: (kind) => {
      const opened = new Set<string>();
      const own = records().filter((record) => {
        if (record.kind !== "open" || opened.has(record.sessionId)) return true;
        opened.add(record.sessionId);
        return false;
      });
      return own.findLast((record) => !kind || record.kind === kind);
    },
    findByKind: (kind) => records().filter((record) => record.kind === kind),
    flush: async () => {
      // The session-opening line is written on the next tick; wait for it.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await parts.flush();
    },
    clear: () => {
      transport.batches.length = 0;
    },
    transport,
    clock,
  };
}

/**
 * Starts one browser audit session whose output stays in memory.
 *
 * @example
 * const test = createTestAudit()
 * test.audit.record('click', 'Salvar')
 * await test.flush()
 * expect(test.last()?.text).toBe('Salvar')
 */
export function createTestAudit(options: TestAuditOptions = {}): TestAudit {
  const transport = createCollectingTransport();
  const clock = createFakeClock();
  const { userId = "test-user", version = "0.0.0-test", ...rest } = options;
  const audit = startBrowserAudit({
    captures: { fetch: false, xhr: false, navigation: false },
    ...rest,
    ...clock,
    userId: () => userId,
    version,
    transport,
  });
  const reader = createTestAuditReader({
    transport,
    clock,
    flush: () => audit.recorder.flush(),
  });
  // defineProperty keeps the live `records` getter (Object.assign would freeze it).
  return Object.defineProperty(reader, "audit", {
    value: audit,
    enumerable: true,
  }) as TestAudit;
}
