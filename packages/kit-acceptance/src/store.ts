// Where the answers live. The package only knows this interface: the application gives it a store backed by HubSpot, a
// demand system, a database or the in-memory fake of tests.

import type {
  AcceptanceDecision,
  AcceptanceDecisionInput,
  AcceptanceDecisionKind,
} from "./decision.ts";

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
}

/** A destination for decisions: reads the latest answer of a package and records a new one. */
export interface AcceptanceDecisionStore {
  latest(target: AcceptanceStoreTarget): Promise<AcceptanceDecision | null>;
  record(input: AcceptanceStoreRecordInput): Promise<AcceptanceDecision>;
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

/**
 * The in-memory store: answers kept per package and record in the process, with an injectable clock. Used by tests, by
 * local development and as the reference implementation of the conformance suite.
 */
export function createMemoryAcceptanceStore(
  options: MemoryAcceptanceStoreOptions = {},
): AcceptanceDecisionStore {
  const now = options.now ?? (() => new Date());
  const keyOf = (target: AcceptanceStoreTarget) =>
    `${target.slug}\u0000${target.objectType ?? ""}\u0000${target.recordId}`;
  const answers = new Map<string, AcceptanceDecision[]>();
  return {
    async latest(target) {
      const list = answers.get(keyOf(target)) ?? [];
      let best: AcceptanceDecision | null = null;
      for (const answer of list) {
        if (!best || Date.parse(answer.recordedAt) >= Date.parse(best.recordedAt)) best = answer;
      }
      return best ? { ...best } : null;
    },
    async record(input) {
      const recordedAt = stampOf(now);
      const decision: AcceptanceDecisionKind = input.decision;
      const answer: AcceptanceDecision = {
        decision,
        reviewer: input.reviewer,
        comment: input.comment,
        recordedAt,
        ...(input.version === undefined ? {} : { version: input.version }),
        ...(input.commit === undefined ? {} : { commit: input.commit }),
      };
      const key = keyOf(input);
      const list = answers.get(key) ?? [];
      list.push(answer);
      answers.set(key, list);
      return { ...answer };
    },
  };
}
