// The answer a reviewer gives to a acceptance package: accepted or changes requested, who answered and why. The input
// check returns codes; each screen chooses its own words. The note format is plain text, one field a line, readable in a
// CRM timeline, with labels the consumer can localize.

export type AcceptanceDecisionKind = "approved" | "changes_requested";

export type AcceptanceField = "decision" | "reviewer" | "comment";

/** What a refused answer broke, field by field. The application maps each code to its own text. */
export const AcceptanceErrorCode = {
  DecisionRequired: "decision_required",
  ReviewerRequired: "reviewer_required",
  ReviewerTooLong: "reviewer_too_long",
  ReviewerNotAllowed: "reviewer_not_allowed",
  CommentRequired: "comment_required",
  CommentTooLong: "comment_too_long",
} as const;
export type AcceptanceErrorCode = (typeof AcceptanceErrorCode)[keyof typeof AcceptanceErrorCode];

export type AcceptanceDecisionFieldErrors = Partial<Record<AcceptanceField, AcceptanceErrorCode>>;

export interface AcceptanceDecisionInput {
  decision: AcceptanceDecisionKind;
  reviewer: string;
  comment: string;
}

export type AcceptanceDecisionInputResult =
  | { ok: true; value: AcceptanceDecisionInput }
  | { ok: false; fieldErrors: AcceptanceDecisionFieldErrors };

const MAX_REVIEWER = 120;
const MAX_COMMENT = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks the body of an answer: the decision is one of the two kinds, the reviewer has a name and a request for changes
 * carries a reason. Returns the normalized input or the codes to show under each field.
 */
export function validateAcceptanceDecisionInput(
  raw: unknown,
  options: { reviewers?: readonly string[] } = {},
): AcceptanceDecisionInputResult {
  const record = isRecord(raw) ? raw : {};
  const fieldErrors: AcceptanceDecisionFieldErrors = {};
  const decision = record.decision;
  if (decision !== "approved" && decision !== "changes_requested") {
    fieldErrors.decision = AcceptanceErrorCode.DecisionRequired;
  }
  const reviewer = typeof record.reviewer === "string" ? record.reviewer.trim() : "";
  if (reviewer.length < 2) {
    fieldErrors.reviewer = AcceptanceErrorCode.ReviewerRequired;
  } else if (reviewer.length > MAX_REVIEWER) {
    fieldErrors.reviewer = AcceptanceErrorCode.ReviewerTooLong;
  } else {
    const allowed = (options.reviewers ?? [])
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);
    if (allowed.length > 0 && !allowed.includes(reviewer.toLowerCase())) {
      fieldErrors.reviewer = AcceptanceErrorCode.ReviewerNotAllowed;
    }
  }
  const comment = typeof record.comment === "string" ? record.comment.trim() : "";
  if (comment.length > MAX_COMMENT) {
    fieldErrors.comment = AcceptanceErrorCode.CommentTooLong;
  } else if (decision === "changes_requested" && comment.length < 3) {
    fieldErrors.comment = AcceptanceErrorCode.CommentRequired;
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    value: { decision: decision as AcceptanceDecisionKind, reviewer, comment },
  };
}

/** One recorded answer. `recordedAt` is an ISO instant; the store sets it. */
export interface AcceptanceDecision extends AcceptanceDecisionInput {
  recordedAt: string;
  version?: string;
  commit?: string;
}

export interface AcceptanceNoteLabels {
  /** The marker line is `<markerPrefix><slug>]`. */
  markerPrefix: string;
  decision: string;
  approved: string;
  changesRequested: string;
  reviewer: string;
  comment: string;
  noComment: string;
  version: string;
  notInformed: string;
  commit: string;
  recordedAt: string;
  /** IANA time zone used to write the human date in the note. */
  timeZone: string;
}

/** English defaults. Override any label (for example, to Portuguese) when formatting and parsing notes. */
export const DEFAULT_ACCEPTANCE_NOTE_LABELS: Readonly<AcceptanceNoteLabels> = {
  markerPrefix: "[acceptance:",
  decision: "Decision",
  approved: "Approved",
  changesRequested: "Changes requested",
  reviewer: "Reviewer",
  comment: "Comment",
  noComment: "No comment",
  version: "Version",
  notInformed: "not informed",
  commit: "commit",
  recordedAt: "Recorded at",
  timeZone: "UTC",
};

function resolveLabels(labels: Partial<AcceptanceNoteLabels> | undefined): AcceptanceNoteLabels {
  return { ...DEFAULT_ACCEPTANCE_NOTE_LABELS, ...labels };
}

function oneLine(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The human date in the note, `dd/mm/yyyy hh:mm`, in the configured time zone. */
export function formatAcceptanceDate(value: string | number | Date, timeZone = "UTC"): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

/** The marker line that identifies a note of this package. */
export function acceptanceNoteMarker(
  slug: string,
  labels: Partial<AcceptanceNoteLabels> = {},
): string {
  const resolved = resolveLabels(labels);
  return `${resolved.markerPrefix}${slug}]`;
}

export interface AcceptanceNoteInput extends AcceptanceDecisionInput {
  slug: string;
  recordedAt: string;
  version?: string;
  commit?: string;
}

/**
 * Builds the plain-text note recorded in the destination: the package marker, the decision, the reviewer, the comment,
 * the app version and commit, and the date in the configured time zone.
 */
export function formatAcceptanceDecisionNote(
  input: AcceptanceNoteInput,
  options: { labels?: Partial<AcceptanceNoteLabels> } = {},
): string {
  const labels = resolveLabels(options.labels);
  const decisionLabel = input.decision === "approved" ? labels.approved : labels.changesRequested;
  const version = input.version?.trim();
  const commit = input.commit?.trim();
  const versionLine =
    version && commit
      ? `${oneLine(version, 40)} (${labels.commit} ${oneLine(commit, 12)})`
      : version
        ? oneLine(version, 40)
        : commit
          ? `${labels.commit} ${oneLine(commit, 12)}`
          : labels.notInformed;
  return [
    acceptanceNoteMarker(input.slug, labels),
    `${labels.decision}: ${decisionLabel}`,
    `${labels.reviewer}: ${oneLine(input.reviewer, MAX_REVIEWER)}`,
    `${labels.comment}: ${
      input.comment.trim() ? oneLine(input.comment, MAX_COMMENT) : labels.noComment
    }`,
    `${labels.version}: ${versionLine}`,
    `${labels.recordedAt}: ${formatAcceptanceDate(input.recordedAt, labels.timeZone)} (${
      labels.timeZone
    })`,
  ].join("\n");
}

/**
 * Reads a note written by `formatAcceptanceDecisionNote`. Returns null when the note is not for this package, has no
 * decision or has no reviewer. `recordedAt` comes from the record metadata of the destination.
 */
export function parseAcceptanceDecisionNote(
  slug: string,
  body: string | null | undefined,
  recordedAt: string,
  options: { labels?: Partial<AcceptanceNoteLabels> } = {},
): AcceptanceDecision | null {
  if (!body) return null;
  const labels = resolveLabels(options.labels);
  const lines = body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim());
  if (lines[0] !== acceptanceNoteMarker(slug, labels)) return null;
  const read = (label: string) => {
    const prefix = `${label}:`;
    const line = lines.find((candidate) => candidate.startsWith(prefix));
    return line ? line.slice(prefix.length).trim() : "";
  };
  const decisionLabel = read(labels.decision);
  const decision: AcceptanceDecisionKind | null =
    decisionLabel === labels.approved
      ? "approved"
      : decisionLabel === labels.changesRequested
        ? "changes_requested"
        : null;
  if (!decision) return null;
  const reviewer = read(labels.reviewer);
  if (!reviewer) return null;
  const rawComment = read(labels.comment);
  const comment = rawComment === labels.noComment ? "" : rawComment;
  const rawVersion = read(labels.version);
  let version: string | undefined;
  let commit: string | undefined;
  if (rawVersion && rawVersion !== labels.notInformed) {
    const commitPrefix = `${labels.commit} `;
    if (rawVersion.startsWith(commitPrefix)) {
      const hash = rawVersion.slice(commitPrefix.length).trim();
      if (hash) commit = hash;
    } else {
      const match = rawVersion.match(
        new RegExp(`^(.*?)\\s+\\(${escapeRegExp(labels.commit)}\\s+([A-Za-z0-9]+)\\)$`),
      );
      if (match) {
        const before = match[1]?.trim();
        if (before) version = before;
        if (match[2]) commit = match[2];
      } else {
        version = rawVersion;
      }
    }
  }
  return {
    decision,
    reviewer,
    comment,
    recordedAt,
    ...(version === undefined ? {} : { version }),
    ...(commit === undefined ? {} : { commit }),
  };
}
