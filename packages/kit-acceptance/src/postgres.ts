// The Postgres decision store. Tables: `kit_acceptance_deliveries` and `kit_acceptance_decisions` in `sql/acceptance.sql`
// (shipped in the package, idempotent).

import type { SQL } from "bun";

import type { AcceptanceDecision } from "./decision.ts";
import type { AcceptanceReview, AcceptanceStoreTarget, AcceptanceVersionedStore } from "./store.ts";
import {
  conflictOf,
  deliveryVersionOf,
  isSameDelivery,
  AcceptanceConflictError,
} from "./version.ts";

export interface PostgresAcceptanceStoreOptions {
  /** Clock used for `recordedAt` and `publishedAt`; the database's own by default, so several processes agree. */
  now?: () => Date;
}

type Row = Record<string, unknown>;

const instantOf = (value: unknown): string => new Date(value as string).toISOString();

const toDecision = (row: Row): AcceptanceDecision => ({
  decision: row.decision as AcceptanceDecision["decision"],
  reviewer: row.reviewer as string,
  comment: row.comment as string,
  recordedAt: instantOf(row.recorded_at),
  ...(row.version === null ? {} : { version: row.version as string }),
  ...(row.commit_hash === null ? {} : { commit: row.commit_hash as string }),
});

/** The delivery as it stands, read in one statement so its parts agree. */
async function read(db: SQL, target: AcceptanceStoreTarget) {
  const objectType = target.objectType ?? "";
  const rows = await db`
    SELECT delivery.version AS published_version, delivery.commit_hash AS published_commit, delivery.published_at,
      delivery.answers, standing.*
    FROM kit_acceptance_deliveries AS delivery
    LEFT JOIN LATERAL (
      SELECT * FROM kit_acceptance_decisions AS answer
      WHERE answer.slug = delivery.slug AND answer.object_type = delivery.object_type
        AND answer.record_id = delivery.record_id AND answer.revision = delivery.revision
      ORDER BY answer.recorded_at DESC, answer.sequence DESC LIMIT 1
    ) AS standing ON true
    WHERE delivery.slug = ${target.slug} AND delivery.object_type = ${objectType}
      AND delivery.record_id = ${target.recordId}`;
  const row = rows[0] as Row | undefined;
  const published: AcceptanceReview["published"] = row?.published_at
    ? {
        version: row.published_version as string,
        ...(row.published_commit === null ? {} : { commit: row.published_commit as string }),
        publishedAt: instantOf(row.published_at),
      }
    : null;
  const standing = row?.sequence ? { ...toDecision(row), sequence: Number(row.sequence) } : null;
  const review: AcceptanceReview = {
    status: (published && standing?.decision) || "pending",
    published,
    answer: published && row?.sequence ? toDecision(row) : null,
    answers: Number(row?.answers ?? 0),
  };
  return { review, standing };
}

/**
 * The decision store on Postgres, with history and versions. Answers and publications of one delivery are written one at
 * a time, whatever the number of processes, because each locks the row of the delivery first. Built on a transaction of
 * the application (`sql.begin`, READ COMMITTED), the store writes inside it, so an answer and what the application does
 * about it are kept or lost together.
 */
export function createPostgresAcceptanceStore(
  sql: SQL,
  options: PostgresAcceptanceStoreOptions = {},
): AcceptanceVersionedStore {
  const clock = (): Date | null => {
    const value = options.now?.() ?? null;
    if (value && Number.isNaN(value.getTime()))
      throw new Error("createPostgresAcceptanceStore: now() is a valid date.");
    return value;
  };
  const locked = <Result>(
    target: AcceptanceStoreTarget,
    write: (tx: SQL, objectType: string) => Promise<Result>,
  ): Promise<Result> => {
    const objectType = target.objectType ?? "";
    const run = async (tx: SQL) => {
      await tx`INSERT INTO kit_acceptance_deliveries (slug, object_type, record_id)
        VALUES (${target.slug}, ${objectType}, ${target.recordId})
        ON CONFLICT (slug, object_type, record_id) DO UPDATE SET slug = EXCLUDED.slug`;
      return write(tx, objectType);
    };
    // Only a transaction has savepoints: one keeps a refusal from recording anything and leaves the transaction usable.
    if ("savepoint" in sql) return (sql as Bun.TransactionSQL).savepoint(run) as Promise<Result>;
    // Under READ COMMITTED the statements after the lock see what the previous holder committed.
    return sql.begin("ISOLATION LEVEL READ COMMITTED", run) as Promise<Result>;
  };
  return {
    async latest(target) {
      // Before the first publication both revisions are 0, so every answer counts.
      const rows = await sql`
        SELECT answer.* FROM kit_acceptance_decisions AS answer
        JOIN kit_acceptance_deliveries AS delivery USING (slug, object_type, record_id)
        WHERE answer.slug = ${target.slug} AND answer.object_type = ${target.objectType ?? ""}
          AND answer.record_id = ${target.recordId} AND answer.revision = delivery.revision
        ORDER BY answer.recorded_at DESC, answer.sequence DESC LIMIT 1`;
      return rows[0] ? toDecision(rows[0] as Row) : null;
    },
    async history(target) {
      const rows = await sql`
        SELECT * FROM kit_acceptance_decisions
        WHERE slug = ${target.slug} AND object_type = ${target.objectType ?? ""}
          AND record_id = ${target.recordId}
        ORDER BY recorded_at, sequence`;
      return (rows as Row[]).map(toDecision);
    },
    async review(target) {
      return (await read(sql, target)).review;
    },
    async publish(target, next) {
      const delivery = deliveryVersionOf(next);
      return locked(target, async (tx, objectType) => {
        const { review } = await read(tx, target);
        if (isSameDelivery(review.published, delivery)) return review;
        await tx`UPDATE kit_acceptance_deliveries
          SET revision = revision + 1, version = ${delivery.version}, commit_hash = ${delivery.commit ?? null},
            published_at = COALESCE(${clock()}::timestamptz, date_trunc('milliseconds', clock_timestamp()))
          WHERE slug = ${target.slug} AND object_type = ${objectType} AND record_id = ${target.recordId}`;
        return (await read(tx, target)).review;
      });
    },
    async record(input) {
      return locked(input, async (tx, objectType) => {
        const { review, standing } = await read(tx, input);
        if (review.published) {
          const conflict = conflictOf(input, review.published, standing);
          // Thrown inside the transaction: nothing of it is kept.
          if (conflict) throw new AcceptanceConflictError(conflict, review);
        }
        const rows = await tx`
          WITH delivery AS (
            UPDATE kit_acceptance_deliveries SET answers = answers + 1
            WHERE slug = ${input.slug} AND object_type = ${objectType} AND record_id = ${input.recordId}
            RETURNING slug, object_type, record_id, answers, revision
          )
          INSERT INTO kit_acceptance_decisions
            (slug, object_type, record_id, sequence, revision, decision, reviewer, comment, version, commit_hash,
             recorded_at)
          SELECT slug, object_type, record_id, answers, revision, ${input.decision}, ${input.reviewer},
            ${input.comment}, ${input.version ?? null}, ${input.commit ?? null},
            COALESCE(${clock()}::timestamptz, date_trunc('milliseconds', clock_timestamp()))
          FROM delivery
          RETURNING *`;
        return toDecision(rows[0] as Row);
      });
    },
  };
}
