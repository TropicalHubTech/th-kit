// What binds an answer to the published version of a delivery. The memory and Postgres stores judge with these rules, so
// an answer comes to the same on both.

import type { AcceptanceDecisionKind } from "./decision.ts";
import type {
  AcceptanceDeliveryVersion,
  AcceptanceReview,
  AcceptanceStoreRecordInput,
} from "./store.ts";

/** Why a published delivery refused an answer. The application maps each code to its own text. */
export const AcceptanceConflictCode = {
  VersionChanged: "version_changed",
  ChangesRequestedUnseen: "changes_requested_unseen",
} as const;
export type AcceptanceConflictCode =
  (typeof AcceptanceConflictCode)[keyof typeof AcceptanceConflictCode];

const CONFLICT_MESSAGES: Record<AcceptanceConflictCode, string> = {
  version_changed:
    "The answer is not for the published version. Draw the screen again from `error.review` and record with its `published.version` and `published.commit`.",
  changes_requested_unseen:
    "A request for changes stands that the reviewer did not see. Show `error.review.answer` and, if they still approve, record with `seenAnswers: error.review.answers`.",
};

/** An answer refused by a published delivery: nothing was recorded, and `review` is how the delivery stands now. */
export class AcceptanceConflictError extends Error {
  readonly code: AcceptanceConflictCode;
  readonly review: AcceptanceReview;

  constructor(code: AcceptanceConflictCode, review: AcceptanceReview) {
    super(CONFLICT_MESSAGES[code]);
    this.name = "AcceptanceConflictError";
    this.code = code;
    this.review = review;
  }
}

/** The trimmed version and commit of a publication; refused without a version. */
export function deliveryVersionOf(delivery: AcceptanceDeliveryVersion): AcceptanceDeliveryVersion {
  const version = delivery.version?.trim();
  if (!version) {
    throw new Error(
      "AcceptanceStore.publish: version is a non-empty string (a release number, a commit or a build id).",
    );
  }
  const commit = delivery.commit?.trim();
  return { version, ...(commit ? { commit } : {}) };
}

/** True when a publication names what is already published, so the answers given to it keep holding. */
export function isSameDelivery(
  published: AcceptanceDeliveryVersion | null,
  next: AcceptanceDeliveryVersion,
): boolean {
  return published?.version === next.version && published.commit === next.commit;
}

/**
 * Why an answer to a published delivery is refused, or null to record it. `standing` is the answer that holds for the
 * published version and its position among the answers of the delivery. A request for the published version is always
 * recorded, so it is never lost to an approval given at the same time.
 */
export function conflictOf(
  input: AcceptanceStoreRecordInput,
  published: AcceptanceDeliveryVersion,
  standing: { decision: AcceptanceDecisionKind; sequence: number } | null,
): AcceptanceConflictCode | null {
  const sameVersion =
    input.version?.trim() === published.version &&
    (published.commit === undefined || input.commit?.trim() === published.commit);
  if (!sameVersion) return AcceptanceConflictCode.VersionChanged;
  if (input.decision !== "approved" || standing?.decision !== "changes_requested") return null;
  const seen = (input.seenAnswers ?? 0) >= standing.sequence;
  return seen ? null : AcceptanceConflictCode.ChangesRequestedUnseen;
}
