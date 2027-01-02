// Where the answers live. The package only knows this interface: the application gives it a store backed by HubSpot, a
// demand system, a database or the in-memory fake of tests.

import type {
  AcceptanceDecision,
  AcceptanceDecisionInput,
  AcceptanceDecisionKind,
} from "./decision.ts";
import {
  conflictOf,
  deliveryVersionOf,
  isSameDelivery,
  AcceptanceConflictError,
} from "./version.ts";

/**
 * The package and the record that receives its decision. `recordId` is opaque to the base; `objectType` lets a store
 * that keeps several record types apart, such as HubSpot, know which one it addresses.
 */
export interface AcceptanceStoreTarget {
  slug: string;
  recordId: string;
  objectType?: string;
}

export interface AcceptanceStoreRecordInput extends AcceptanceStoreTarget, AcceptanceDecisionInput {
  version?: string;
  commit?: string;
  /**
   * `review().answers` when the reviewer's screen was drawn. Only a published delivery reads it: an approval needs it to
   * override a request for changes the reviewer saw.
   */
  seenAnswers?: number;
}

/** A destination for decisions: reads the latest answer of a package and records a new one. */
export interface AcceptanceDecisionStore {
  latest(target: AcceptanceStoreTarget): Promise<AcceptanceDecision | null>;
  record(input: AcceptanceStoreRecordInput): Promise<AcceptanceDecision>;
}

/** A decision store that also reads back every answer it kept. */
export interface AcceptanceHistoryStore extends AcceptanceDecisionStore {
  /** Every answer of the package on the record, replaced versions included, oldest first. */
  history(target: AcceptanceStoreTarget): Promise<AcceptanceDecision[]>;
}

/** What is being reviewed: a release number, a commit or a build id, and optionally the commit behind it. */
export interface AcceptanceDeliveryVersion {
  version: string;
  commit?: string;
}

/** `pending` until an answer is given to the published version. */
export type AcceptanceReviewStatus = "pending" | AcceptanceDecisionKind;

/** How a delivery stands. Only an answer given to the published version counts. */
export interface AcceptanceReview {
  status: AcceptanceReviewStatus;
  /** The published version, or null before the first publication. */
  published: (AcceptanceDeliveryVersion & { publishedAt: string }) | null;
  /** The answer that holds for the published version. */
  answer: AcceptanceDecision | null;
  /** Answers ever recorded for the delivery, replaced versions included: pass it back as `seenAnswers`. */
  answers: number;
}

/**
 * A history store that binds answers to a published version. Once a version is published, `latest` and `review` only
 * count answers given to it, and `record` refuses with `AcceptanceConflictError` an answer for another version or an
 * approval over a request for changes the reviewer did not see. Until then the store behaves as a history store.
 */
export interface AcceptanceVersionedStore extends AcceptanceHistoryStore {
  /**
   * Makes a version the one under review. Publishing the same version and commit again changes nothing; anything else
   * leaves the earlier answers in the history and no longer holding, even when an earlier version comes back.
   */
  publish(
    target: AcceptanceStoreTarget,
    delivery: AcceptanceDeliveryVersion,
  ): Promise<AcceptanceReview>;
  review(target: AcceptanceStoreTarget): Promise<AcceptanceReview>;
}

export interface MemoryAcceptanceStoreOptions {
  /** Clock used for `recordedAt`, so a test controls the order of answers. */
  now?: () => Date | string;
}

function stampOf(now: () => Date | string): string {
  const value = now();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new Error("createMemoryAcceptanceStore: now() is a valid date.");
  return date.toISOString();
}

interface MemoryAnswer {
  decision: AcceptanceDecision;
  /** The publication it answered, 0 before the first one. */
  revision: number;
  /** Its position among the answers of the delivery, from 1. */
  sequence: number;
}

interface MemoryDelivery {
  revision: number;
  published: AcceptanceReview["published"];
  answers: MemoryAnswer[];
}

const byTime = (a: MemoryAnswer, b: MemoryAnswer) =>
  Date.parse(a.decision.recordedAt) - Date.parse(b.decision.recordedAt) || a.sequence - b.sequence;

/** The newest answer given to the current publication. */
function standingOf(delivery: MemoryDelivery): MemoryAnswer | undefined {
  return delivery.answers
    .filter((answer) => answer.revision === delivery.revision)
    .sort(byTime)
    .at(-1);
}

function reviewOf(delivery: MemoryDelivery): AcceptanceReview {
  const standing = delivery.published ? standingOf(delivery) : undefined;
  return {
    status: standing?.decision.decision ?? "pending",
    published: delivery.published ? { ...delivery.published } : null,
    answer: standing ? { ...standing.decision } : null,
    answers: delivery.answers.length,
  };
}

/**
 * The in-memory store: answers kept per package and record in the process, with an injectable clock. Used by tests, by
 * local development and as the reference implementation of the conformance suites.
 */
export function createMemoryAcceptanceStore(
  options: MemoryAcceptanceStoreOptions = {},
): AcceptanceVersionedStore {
  const now = options.now ?? (() => new Date());
  const keyOf = (target: AcceptanceStoreTarget) =>
    `${target.slug}\u0000${target.objectType ?? ""}\u0000${target.recordId}`;
  const deliveries = new Map<string, MemoryDelivery>();
  const read = (target: AcceptanceStoreTarget): MemoryDelivery =>
    deliveries.get(keyOf(target)) ?? { revision: 0, published: null, answers: [] };
  // No method awaits between reading a delivery and writing it, so answers given at once are judged one at a time.
  return {
    async latest(target) {
      const standing = standingOf(read(target));
      return standing ? { ...standing.decision } : null;
    },
    async history(target) {
      return [...read(target).answers].sort(byTime).map((answer) => ({ ...answer.decision }));
    },
    async review(target) {
      return reviewOf(read(target));
    },
    async publish(target, next) {
      const version = deliveryVersionOf(next);
      const delivery = read(target);
      if (!isSameDelivery(delivery.published, version)) {
        delivery.published = { ...version, publishedAt: stampOf(now) };
        delivery.revision += 1;
        deliveries.set(keyOf(target), delivery);
      }
      return reviewOf(delivery);
    },
    async record(input) {
      const delivery = read(input);
      if (delivery.published) {
        const standing = standingOf(delivery);
        const conflict = conflictOf(
          input,
          delivery.published,
          standing ? { decision: standing.decision.decision, sequence: standing.sequence } : null,
        );
        if (conflict) throw new AcceptanceConflictError(conflict, reviewOf(delivery));
      }
      const answer: AcceptanceDecision = {
        decision: input.decision,
        reviewer: input.reviewer,
        comment: input.comment,
        recordedAt: stampOf(now),
        ...(input.version === undefined ? {} : { version: input.version }),
        ...(input.commit === undefined ? {} : { commit: input.commit }),
      };
      delivery.answers.push({
        decision: answer,
        revision: delivery.revision,
        sequence: delivery.answers.length + 1,
      });
      deliveries.set(keyOf(input), delivery);
      return { ...answer };
    },
  };
}
