import { reasonText } from "./errors.ts";
import {
  systemClock,
  type Clock,
  type EnqueueResult,
  type JobInspection,
  type JobRecord,
  type NewJob,
  type QueueConnection,
  type QueueDriver,
  type QueueStore,
  type RecoveredJob,
  type SqlRunner,
} from "./types.ts";

/** A clock the test moves by hand. */
export interface FakeClock extends Clock {
  advance(ms: number): void;
  set(time: Date): void;
}

export function createFakeClock(start: Date = new Date("2030-01-01T00:00:00.000Z")): FakeClock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms) {
      current += ms;
    },
    set(time) {
      current = time.getTime();
    },
  };
}

interface Row extends JobInspection {
  priority: number;
  lockedAt: Date | null;
  sequence: number;
}

const noSql: SqlRunner = {
  async query() {
    throw new Error(
      "The in-memory queue has no SQL. Pass { db } to createMemoryQueue if a handler needs one.",
    );
  },
};

export interface MemoryQueue extends QueueDriver {
  /** One store shared by every worker of the test: several workers in one process contend like several processes do. */
  readonly store: QueueStore;
  readonly clock: Clock;
}

/** The fake driver: same semantics as Postgres (guarded state changes, idempotency, leases), in memory, driven by a clock. */
export function createMemoryQueue(options: { clock?: Clock; db?: SqlRunner } = {}): MemoryQueue {
  const clock = options.clock ?? systemClock;
  const rows = new Map<string, Row>();
  const keys = new Map<string, string>();
  const listeners = new Set<(queue: string) => void>();
  let sequence = 0;

  const toRecord = (row: Row): JobRecord => ({
    id: row.id,
    queue: row.queue,
    kind: row.kind,
    payload: structuredClone(row.payload),
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
  });
  const owned = (id: string, workerId: string): Row | null => {
    const row = rows.get(id);
    return row && row.status === "running" && row.lockedBy === workerId ? row : null;
  };
  const unlock = (row: Row) => {
    row.lockedBy = null;
    row.lockedAt = null;
  };
  const dead = (row: Row, error: string, clearPayload: boolean) => {
    row.status = "failed";
    row.finishedAt = clock.now();
    row.lastError = error;
    unlock(row);
    if (clearPayload) row.payload = {};
  };

  const store: QueueStore = {
    async enqueue(job: NewJob): Promise<EnqueueResult> {
      const key = job.idempotencyKey ? `${job.queue}\u0000${job.idempotencyKey}` : null;
      const existing = key ? keys.get(key) : undefined;
      if (existing) return { id: existing, created: false };
      if (job.dedupe) {
        const pending = [...rows.values()].find(
          (row) =>
            row.queue === job.queue &&
            row.concurrencyKey === job.concurrencyKey &&
            (row.status === "queued" || (job.dedupe === "active" && row.status === "running")),
        );
        if (pending) return { id: pending.id, created: false };
      }
      const id = String(++sequence);
      rows.set(id, {
        id,
        queue: job.queue,
        kind: job.kind,
        payload: structuredClone(job.payload),
        priority: job.priority ?? 0,
        status: "queued",
        runAt: job.runAt ?? clock.now(),
        attempts: 0,
        maxAttempts: job.maxAttempts,
        lockedAt: null,
        lockedBy: null,
        idempotencyKey: job.idempotencyKey ?? null,
        concurrencyKey: job.concurrencyKey ?? null,
        lastError: null,
        finishedAt: null,
        sequence,
      });
      if (key) keys.set(key, id);
      for (const wake of listeners) wake(job.queue);
      return { id, created: true };
    },
    async claim({ queue, workerId, kinds, limit }) {
      const now = clock.now().getTime();
      const kindSet = new Set(kinds);
      // Keys taken: by a job already running, and then by each job this claim takes.
      const busy = new Set(
        [...rows.values()]
          .filter((row) => row.queue === queue && row.status === "running")
          .map((row) => row.concurrencyKey),
      );
      busy.delete(null);
      const picked = [...rows.values()]
        .filter(
          (row) =>
            row.queue === queue &&
            row.status === "queued" &&
            row.runAt.getTime() <= now &&
            kindSet.has(row.kind),
        )
        .sort(
          (a, b) =>
            a.priority - b.priority ||
            a.runAt.getTime() - b.runAt.getTime() ||
            a.sequence - b.sequence,
        )
        .filter((row) => {
          if (row.concurrencyKey === null) return true;
          if (busy.has(row.concurrencyKey)) return false;
          busy.add(row.concurrencyKey);
          return true;
        })
        .slice(0, Math.max(0, limit));
      for (const row of picked) {
        row.status = "running";
        row.lockedAt = clock.now();
        row.lockedBy = workerId;
        row.attempts += 1;
      }
      return picked.map(toRecord);
    },
    async renewLeases(ids, workerId) {
      const kept: string[] = [];
      for (const id of ids) {
        const row = owned(id, workerId);
        if (!row) continue;
        row.lockedAt = clock.now();
        kept.push(id);
      }
      return kept;
    },
    async complete(id, workerId, { clearPayload }) {
      const row = owned(id, workerId);
      if (!row) return false;
      row.status = "succeeded";
      row.finishedAt = clock.now();
      row.lastError = null;
      unlock(row);
      if (clearPayload) row.payload = {};
      return true;
    },
    async requeue(id, workerId, delayMs, error) {
      const row = owned(id, workerId);
      if (!row) return false;
      row.status = "queued";
      row.runAt = new Date(clock.now().getTime() + Math.max(0, Math.round(delayMs)));
      row.lastError = error;
      unlock(row);
      return true;
    },
    async fail(id, workerId, error, { clearPayload }) {
      const row = owned(id, workerId);
      if (!row) return false;
      dead(row, error, clearPayload);
      return true;
    },
    async release(id, workerId) {
      const row = owned(id, workerId);
      if (!row) return false;
      row.status = "queued";
      row.attempts = Math.max(row.attempts - 1, 0);
      row.runAt = clock.now();
      unlock(row);
      return true;
    },
    async recoverStale(leaseMs, sensitiveKinds = [], attemptLimits = {}) {
      const cutoff = clock.now().getTime() - leaseMs;
      const recovered: RecoveredJob[] = [];
      for (const row of rows.values()) {
        if (row.status !== "running" || !row.lockedAt || row.lockedAt.getTime() >= cutoff) continue;
        if (row.attempts < (attemptLimits[row.kind] ?? row.maxAttempts)) {
          row.status = "queued";
          row.runAt = clock.now();
          row.lastError = reasonText("lease_expired");
          unlock(row);
          recovered.push({ id: row.id, kind: row.kind, outcome: "requeued" });
        } else {
          dead(row, reasonText("lease_expired"), sensitiveKinds.includes(row.kind));
          recovered.push({ id: row.id, kind: row.kind, outcome: "dead" });
        }
      }
      return recovered;
    },
    async retryDead(id) {
      const row = rows.get(id);
      if (!row || row.status !== "failed") return false;
      row.status = "queued";
      row.attempts = 0;
      row.finishedAt = null;
      row.runAt = clock.now();
      row.lastError = null;
      return true;
    },
    async countUnhandled(handledKinds) {
      const handled = new Set(handledKinds);
      const counts = new Map<string, { kind: string; queue: string; count: number }>();
      for (const row of rows.values()) {
        if (row.status !== "queued" || handled.has(row.kind)) continue;
        const key = `${row.queue}\u0000${row.kind}`;
        const entry = counts.get(key) ?? { kind: row.kind, queue: row.queue, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
      }
      return [...counts.values()];
    },
    async purgeFinished({ succeededDays, failedDays }) {
      const now = clock.now().getTime();
      let removed = 0;
      for (const [id, row] of rows) {
        if (!row.finishedAt) continue;
        const days =
          row.status === "succeeded" ? succeededDays : row.status === "failed" ? failedDays : null;
        if (days === null || row.finishedAt.getTime() >= now - days * 86_400_000) continue;
        rows.delete(id);
        if (row.idempotencyKey) keys.delete(`${row.queue}\u0000${row.idempotencyKey}`);
        removed += 1;
      }
      return removed;
    },
    async inspect(id) {
      const row = rows.get(id);
      return row
        ? {
            ...toRecord(row),
            status: row.status,
            runAt: row.runAt,
            finishedAt: row.finishedAt,
            lockedBy: row.lockedBy,
            lastError: row.lastError,
            idempotencyKey: row.idempotencyKey,
            concurrencyKey: row.concurrencyKey,
          }
        : null;
    },
    async listen(onWake) {
      listeners.add(onWake);
      return { close: () => void listeners.delete(onWake) };
    },
  };
  const connection: QueueConnection = { store, db: options.db ?? noSql };
  return {
    store,
    clock,
    openQueue: () => connection,
    openSystem: () => connection,
    close: async () => {},
  };
}
