/**
 * The session recorder: keeps the events, decides when to send them and makes
 * sure none gets lost or duplicated.
 *
 * Outside any framework on purpose: this is where the decisions with time
 * live (interval, an error goes soon, retry with wait) and they need tests
 * with a fake clock.
 *
 * Guarantees:
 *
 * - **Every event has an order number (`n`)** the destination uses not to
 *   duplicate: resending a batch whose answer was lost repeats no line, and
 *   what really vanished shows up there as "N events did not arrive".
 * - **The in-flight batch does not change.** If the send fails, the next
 *   attempt carries exactly the same batch; what arrived meanwhile waits.
 * - **Never bothers the screen**: does not throw, does not make anyone wait,
 *   and gives up for good when the destination says the route does not exist.
 */
import {
  dropCovered,
  REPEATABLE_KINDS,
  takeEvents,
  trimBuffer,
  type AuditBufferState,
  type PendingEvent,
} from "./batching.ts";
import {
  AUDIT_BUSY_THRESHOLD,
  AUDIT_LIMITS,
  AUDIT_SCHEMA_VERSION,
  AUDIT_TIMING,
  clipAuditText,
  type AuditBatch,
  type AuditEvent,
  type AuditKind,
} from "./event.ts";
import type { AuditLocale } from "./locale.ts";
import { ptBR } from "./locale/pt-br.ts";
import { isSessionSampled } from "./sampling.ts";
import { resolveTextSanitizer, type SanitizeTextOption } from "./redact.ts";
import { resolveTimers, type AuditTimers } from "./timers.ts";
import type { AuditSendResult, AuditTransport } from "./transport.ts";

/** Options of `createAuditRecorder`; timers may be overridden (see `AuditTimers`). */
export type AuditRecorderOptions = Partial<AuditTimers> & {
  /** Identifier of the session; also the default sampling seed. */
  sessionId: string;
  /** When the session was opened, in epoch milliseconds. */
  openedAt: number;
  /** Declared by the host app, never verified; read at each batch. A throwing function yields an empty id. */
  userId: () => string;
  /** Display name of the user, read at each batch; send it only outside production. Default: omitted. */
  userName?: (() => string) | undefined;
  /** Version of the host app, copied into every batch. */
  version: string;
  /** Window size such as `1366x650`, read at each batch. Default: empty. */
  screen?: (() => string) | undefined;
  /** Where the events come from. Default: omitted. */
  source?: "browser" | "node" | undefined;
  /** Destination of the batches. */
  transport: AuditTransport;
  /** Words used for generated sentences. Default: `ptBR`. */
  locale?: AuditLocale | undefined;
  /**
   * Applied to every text before it enters the buffer (privacy hook). If it
   * throws, the event is dropped (counted as dropped) rather than leaked.
   * Default: the default redactor (e-mail, CPF, CNPJ, phone); `false` turns it off.
   */
  sanitizeText?: SanitizeTextOption;
  /**
   * Share of sessions that are recorded, `0..1` (default 1). Decided once,
   * from `sampleSeed`; a session left out records and sends nothing.
   */
  sampleRate?: number | undefined;
  /** Seed of the sampling decision (default: the session id). */
  sampleSeed?: string | undefined;
  /**
   * Remote switch, asked before every send. `false` pauses delivery without
   * losing what is buffered (up to the buffer limit); it resumes when it
   * answers `true` again. A switch that throws counts as `true`. Default: always on.
   */
  enabled?: (() => boolean) | undefined;
};

/** A running session recorder, as returned by `createAuditRecorder`. */
export type AuditRecorder = {
  /** Records an event; the text is redacted and capped first. Never throws; ignored after `stop` or when not sampled. `at` defaults to now. */
  record: (kind: AuditKind, text: string, at?: number) => void;
  /** Whoever holds not-yet-closed events (typing) releases them before each batch. */
  onBeforeFlush: (hook: () => void) => void;
  /** Sends what is buffered now, in one batch; never rejects. */
  flush: () => Promise<void>;
  /** The page will vanish or went to the background: delivers what there is, without waiting. `force` skips the 2 s minimum gap between calls (default: false). */
  finalize: (options?: { force?: boolean }) => void;
  /** Stops recording for good and discards what is buffered. */
  stop: () => void;
  /** `true` after `stop` or after the destination gave up. */
  readonly stopped: boolean;
  /** `false` when the session was left out by `sampleRate`. */
  readonly sampled: boolean;
  /** Number of events waiting to be sent, including an unfinished batch. */
  readonly buffered: number;
};

/** Consecutive final failures that make the session give up recording. */
const MAX_CONSECUTIVE_REFUSALS = 3;

/** Consecutive passing failures after which the in-flight batch is abandoned (the destination shows the gap). */
const MAX_CONSECUTIVE_RETRIES = 6;

/** Background/foreground flips do not send on every one. */
const FINALIZE_MIN_GAP_MS = 2_000;

/**
 * Creates the session recorder: buffers events, redacts them, and sends them
 * in batches to the transport with retry and no duplicates.
 *
 * @example
 * const recorder = createAuditRecorder({
 *   sessionId: 's1',
 *   openedAt: Date.now(),
 *   userId: () => 'u1',
 *   version: '1.0.0',
 *   transport: createConsoleTransport()
 * })
 * recorder.record('info', 'opened the order screen')
 * await recorder.flush()
 */
export function createAuditRecorder(options: AuditRecorderOptions): AuditRecorder {
  const { now, setTimer, clearTimer } = resolveTimers(options);
  const locale = options.locale ?? ptBR;
  const { transport } = options;

  const state: AuditBufferState = { buffer: [], counter: 0, dropped: 0 };
  let pending: AuditBatch | null = null;
  let inFlight = false;
  let flushAgain = false;
  let stopped = false;
  let failures = 0;
  let refusals = 0;
  let timer: unknown;
  let timerDueAt = Infinity;
  let lastFinalizeAt = 0;
  /** Nothing is sent before this time after a failure (the backoff is a floor). */
  let retryNotBefore = 0;
  let lastErrorFlushAt = -Infinity;
  const hooks: Array<() => void> = [];
  /** Base text and count of each event that may become "×N". */
  const repeats = new WeakMap<PendingEvent, { base: string; count: number }>();

  function schedule(delayMs: number): void {
    if (stopped) return;
    // Activity must not shorten a retry wait: it would exhaust the retries.
    const dueAt = Math.max(now() + delayMs, retryNotBefore);
    if (timer !== undefined && timerDueAt <= dueAt) return;
    if (timer !== undefined) clearTimer(timer);
    timerDueAt = dueAt;
    timer = setTimer(() => {
      timer = undefined;
      timerDueAt = Infinity;
      void flush();
    }, dueAt - now());
  }

  const sanitize = resolveTextSanitizer(options.sanitizeText);
  const sampled = isSessionSampled(options.sampleSeed ?? options.sessionId, options.sampleRate);

  function isEnabled(): boolean {
    try {
      return options.enabled?.() !== false;
    } catch {
      return true;
    }
  }

  function cleanText(text: string): string | null {
    // Redact first, cut after: a value split by the limit cannot escape.
    if (!sanitize) return clipAuditText(text) || null;
    let value: string;
    try {
      value = sanitize(text);
    } catch {
      state.dropped += 1;
      return null;
    }
    return clipAuditText(value) || null;
  }

  function record(kind: AuditKind, text: string, at: number = now()): void {
    if (stopped || !sampled) return;
    const clean = cleanText(text);
    if (!clean) return;

    const last = state.buffer[state.buffer.length - 1];
    if (last && last.kind === kind && REPEATABLE_KINDS.has(kind)) {
      const known = repeats.get(last) ?? { base: last.text, count: 1 };
      if (known.base === clean && Math.abs(at - last.at) <= AUDIT_TIMING.repeatWindowMs) {
        known.count += 1;
        last.at = Math.max(last.at, at);
        last.text = clipAuditText(locale.repeated(known.base, known.count));
        repeats.set(last, known);
        return;
      }
    }

    const event: PendingEvent = { at, kind, text: clean };
    if (REPEATABLE_KINDS.has(kind)) {
      repeats.set(event, { base: clean, count: 1 });
    }
    // Almost always goes at the end; typing closed later enters at the right time.
    let index = state.buffer.length;
    while (index > 0 && state.buffer[index - 1]!.at > at) index -= 1;
    state.buffer.splice(index, 0, event);
    trimBuffer(state);

    if (kind === "error") {
      // An error goes soon, but a storm of them writes once per interval.
      const spaced = Math.max(
        AUDIT_TIMING.errorFlushDelayMs,
        lastErrorFlushAt + AUDIT_TIMING.errorFlushMinGapMs - now(),
      );
      schedule(spaced);
    } else if (state.buffer.length >= AUDIT_BUSY_THRESHOLD) {
      schedule(AUDIT_TIMING.busyFlushDelayMs);
    } else schedule(AUDIT_TIMING.flushIntervalMs);
  }

  function runHooks(): void {
    for (const hook of hooks) {
      try {
        hook();
      } catch {
        // A faulty hook must not prevent the batch.
      }
    }
  }

  function buildBatch(events: AuditEvent[]): AuditBatch {
    // Host callbacks may throw: the batch still goes out with a safe fallback.
    const safe = (read: (() => string) | undefined): string => {
      try {
        return read?.() ?? "";
      } catch {
        return "";
      }
    };
    const userName = safe(options.userName);
    return {
      schemaVersion: AUDIT_SCHEMA_VERSION,
      sessionId: options.sessionId,
      sentAt: now(),
      openedAt: options.openedAt,
      userId: safe(options.userId),
      ...(userName ? { userName } : {}),
      version: options.version,
      screen: safe(options.screen),
      ...(options.source ? { source: options.source } : {}),
      events,
    };
  }

  async function flush(): Promise<void> {
    if (stopped) return;
    if (inFlight) {
      flushAgain = true;
      return;
    }
    runHooks();
    if (!isEnabled()) {
      // Paused: keep everything and look again at the next interval.
      if (state.buffer.length > 0 || pending) {
        schedule(AUDIT_TIMING.flushIntervalMs);
      }
      return;
    }
    if (!pending) {
      if (state.buffer.length === 0) return;
      pending = buildBatch(takeEvents(state, locale));
    }
    const batch = { ...pending, sentAt: now() };
    lastErrorFlushAt = now();
    inFlight = true;
    let result: AuditSendResult;
    try {
      result = await transport.send(batch);
    } catch {
      result = { ok: false, retry: true };
    }
    inFlight = false;
    if (stopped) return;

    if (result.ok) {
      retryNotBefore = 0;
      pending = dropCovered(pending, batch);
      failures = 0;
      refusals = 0;
    } else if (result.retry) {
      failures += 1;
      if (failures >= MAX_CONSECUTIVE_RETRIES) {
        pending = dropCovered(pending, batch);
        failures = 0;
        if (state.buffer.length > 0 || pending) {
          schedule(AUDIT_TIMING.retryMaxMs);
        }
        return;
      }
      const wait = Math.min(
        AUDIT_TIMING.retryMaxMs,
        AUDIT_TIMING.retryBaseMs * 2 ** (failures - 1),
      );
      retryNotBefore = now() + wait;
      schedule(wait);
      return;
    } else {
      pending = dropCovered(pending, batch);
      refusals += 1;
      if (result.fatal || refusals >= MAX_CONSECUTIVE_REFUSALS) {
        stop();
        return;
      }
    }
    if (flushAgain || state.buffer.length > 0 || pending) {
      const again = flushAgain;
      flushAgain = false;
      schedule(again ? AUDIT_TIMING.busyFlushDelayMs : AUDIT_TIMING.flushIntervalMs);
    }
  }

  function finalize(finalizeOptions: { force?: boolean } = {}): void {
    if (stopped) return;
    const at = now();
    // The page vanishes and returns many times (tab switch): do not send on each.
    // `force` (leaving the screen) does not wait: there is no other chance.
    if (!finalizeOptions.force && at - lastFinalizeAt < FINALIZE_MIN_GAP_MS) {
      return;
    }
    runHooks();
    if (!pending && state.buffer.length === 0) return;
    // Paused: nothing leaves the device, nothing is dropped either.
    if (!isEnabled()) return;
    lastFinalizeAt = at;
    // Joins the in-flight batch (uncertain result) with what is new: the
    // destination drops by order number what had already entered.
    const resent = pending?.events ?? [];
    // The in-flight batch counts against the 64 KiB a beacon/keepalive accepts.
    const resentCharacters = resent.reduce((total, event) => total + event.text.length + 48, 0);
    const events = [
      ...resent,
      ...takeEvents(
        state,
        locale,
        Math.max(0, AUDIT_LIMITS.batchEvents - resent.length),
        resentCharacters,
      ),
    ];
    pending = null;
    if (events.length === 0) return;
    const batch = buildBatch(events);
    // Leaving for the background is not leaving for good: keep the batch so
    // the next flush resends it (the destination dedups by `n`) if the beacon was lost.
    if (!finalizeOptions.force) {
      pending = batch;
      void deliverOnExit(batch);
      return;
    }
    // There is no next flush: what does not fit one batch goes in others.
    const batches = [batch];
    while (state.buffer.length > 0) {
      const more = takeEvents(state, locale);
      if (more.length === 0) break;
      batches.push(buildBatch(more));
    }
    void deliverAllOnExit(batches);
  }

  /** Beacon when the environment takes it, `send` when not. Best effort: never rejects. */
  function deliverOnExit(batch: AuditBatch): Promise<AuditSendResult | undefined> | undefined {
    try {
      if (transport.beacon?.(batch) === true) return undefined;
    } catch {
      // Falls to `send`.
    }
    try {
      return Promise.resolve(transport.send(batch, { keepalive: true })).catch(() => undefined);
    } catch {
      return undefined;
    }
  }

  /**
   * A dying page runs nothing later, so with a beacon all of them leave now.
   * A host without one (a server) stays alive: one after the other, since the
   * destination drops an order number lower than what it already has.
   */
  async function deliverAllOnExit(batches: AuditBatch[]): Promise<void> {
    if (!transport.beacon) {
      for (const batch of batches) await deliverOnExit(batch);
      return;
    }
    const sends = batches.map((batch) => ({ batch, sent: deliverOnExit(batch) }));
    // The browser takes 64 KiB at once on the way out and refuses the rest. Leaving a screen is not closing the page: if it is still
    // here, what was refused goes again as a normal send, in order.
    for (const { batch, sent } of sends) {
      const result = await sent;
      if (result && !result.ok && result.retry)
        await Promise.resolve(transport.send(batch)).catch(() => undefined);
    }
  }

  function stop(): void {
    stopped = true;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    state.buffer = [];
    pending = null;
  }

  return {
    record,
    onBeforeFlush: (hook) => {
      hooks.push(hook);
    },
    flush,
    finalize,
    stop,
    get stopped() {
      return stopped;
    },
    sampled,
    get buffered() {
      return state.buffer.length + (pending?.events.length ?? 0);
    },
  };
}
