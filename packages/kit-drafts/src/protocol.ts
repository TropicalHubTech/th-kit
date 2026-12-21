// The protocol of drafts, shared by the server and the browser: the shape of a draft, its key, how long it lives and the body of the
// routes. Nothing here knows about an app: the app names its forms and where it mounts the routes. No dependency.

/** A draft not written for this long is gone, in the account and in the browser. */
export const DRAFT_LIFETIME_DAYS = 30;
/** What one draft may weigh as JSON: a long text with its formatting fits. */
export const MAX_DRAFT_BYTES = 256 * 1024;
/** Where the routes live unless the app says otherwise. */
export const DEFAULT_DRAFT_PATH = "/drafts";

/** The codes a refusal of a draft carries, field by field. */
export const DraftErrorCode = {
  InvalidValue: "invalid_value",
  TooLong: "too_long",
  InvalidJson: "invalid_json",
  Unauthenticated: "unauthenticated",
  NotFound: "not_found",
  Unavailable: "unavailable",
} as const;
export type DraftErrorCode = (typeof DraftErrorCode)[keyof typeof DraftErrorCode];

/** What a refusal looks like on the wire. */
export interface DraftErrorBody {
  error: { code: DraftErrorCode; fields?: Record<string, string> };
}

/**
 * `form:subject`, or `form:subject:part`. The form says what is typed ("invoice", "description"); the subject is the record that is
 * edited or the one it is created in, `new` when there is none; the part names one of several in the same place (an answer).
 */
export const DRAFT_KEY_PATTERN =
  /^[a-z][a-z0-9-]{0,39}:(?:new|[A-Za-z0-9][A-Za-z0-9._-]{0,79})(?::[a-z0-9-]{1,80})?$/;

export const isDraftKey = (value: unknown): value is string =>
  typeof value === "string" && DRAFT_KEY_PATTERN.test(value);

export type FieldValues = Record<string, unknown>;

export interface Draft {
  key: string;
  /** What was typed, by field. What a form leaves out (secrets, files) never gets here. */
  values: FieldValues;
  /**
   * For a change: the record as it was when the writing started, by the same fields. What somebody else changed meanwhile is shown
   * field by field. Null for what creates.
   */
  base: FieldValues | null;
  /** When it was last written, as the browser that wrote it saw it. The newer one wins. */
  savedAt: string;
}

/** The body of a write to the account: the key goes in the path. */
export type PutDraftInput = Omit<Draft, "key">;

export type ParseResult<Value> =
  | { ok: true; value: Value }
  | { ok: false; fields: Record<string, string> };

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const isInstant = (value: unknown): value is string =>
  typeof value === "string" && INSTANT.test(value) && !Number.isNaN(Date.parse(value));
const isRecord = (value: unknown): value is FieldValues =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Checks the body of a write: `values` an object, `base` an object or null, `savedAt` an instant with its offset. */
export function parsePutDraft(body: unknown): ParseResult<PutDraftInput> {
  const input = isRecord(body) ? body : {};
  const fields: Record<string, string> = {};
  if (!isRecord(input.values)) fields.values = DraftErrorCode.InvalidValue;
  if (input.base !== null && !isRecord(input.base)) fields.base = DraftErrorCode.InvalidValue;
  if (!isInstant(input.savedAt)) fields.savedAt = DraftErrorCode.InvalidValue;
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: {
      values: input.values as FieldValues,
      base: input.base as FieldValues | null,
      savedAt: input.savedAt as string,
    },
  };
}

/** Checks a draft that came back from the account. */
export function parseDraft(body: unknown): ParseResult<Draft> {
  const key = isRecord(body) ? body.key : undefined;
  const put = parsePutDraft(body);
  if (!put.ok) return put;
  if (!isDraftKey(key)) return { ok: false, fields: { key: DraftErrorCode.InvalidValue } };
  return { ok: true, value: { key, ...put.value } };
}

/** The addresses of the routes of the account, for the browser. */
export interface DraftAddresses {
  /** GET: `{ drafts: Draft[] }`. */
  list: string;
  /** PUT `{ values, base, savedAt }` answers `{ draft }`; DELETE answers 204, or 404 when there was none. */
  one: (key: string) => string;
}

/** The addresses the routes of `createDraftRoutes` answer at, for a given path. */
export const draftAddressesAt = (path: string = DEFAULT_DRAFT_PATH): DraftAddresses => {
  const base = path.replace(/\/+$/, "");
  return { list: base, one: (key) => `${base}/${encodeURIComponent(key)}` };
};
