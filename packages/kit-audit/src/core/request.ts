/**
 * Summarizes one HTTP call for the record: what was asked and what came back,
 * without the body (which may be huge and hold the whole document).
 *
 * Only **writes** and **failures** enter: a successful read is the usual
 * noise; a write, or any call that failed or took too long, is what explains
 * a defect.
 */
import { clipAuditText, type TextSanitizer } from "./event.ts";
import type { RequestLocale } from "./locale.ts";

/** A finished HTTP call, as reported by an adapter. Bodies and query strings are never recorded. */
export type AuditedRequest = {
  /** HTTP method, any case. */
  method: string;
  /** Request path; the query string and hash are dropped. */
  path: string;
  /** 0 when not even a response arrived (network, timeout). */
  status: number;
  /** Duration of the call in milliseconds. */
  ms: number;
  /** Message a person would read, when it failed. */
  failure?: string | undefined;
  /**
   * Parsed body, when known. Only its KEYS are ever recorded. Adapters expose
   * it as a lazy getter (`lazyBody`): it is read only for writes, so a
   * successful read never pays for a JSON parse.
   */
  body?: unknown;
  /** Correlation id, shown in the record only when present. */
  requestId?: string | undefined;
};

/** Options of `describeRequest`. */
export type RequestDescribeOptions = {
  /** Words used to write the sentences. */
  locale: RequestLocale;
  /**
   * Calls whose path (without the query) matches are never recorded
   * (heartbeats, the audit itself). Use it for routes whose path carries
   * personal data that no pattern can recognize. Default: none.
   */
  ignorePaths?: readonly RegExp[];
  /** `POST` calls that are really reads (big bodies): not something the user did. Default: none. */
  readByPost?: readonly RegExp[];
  /**
   * Opt-in. A call that did not fail but took at least this long becomes a
   * `warn` with only method, path and time (no body keys), write or read.
   * Default: off.
   */
  slowRequestMs?: number;
  /** A read slower than this, in milliseconds, becomes a line even without failure. Default: `DEFAULT_SLOW_READ_MS` (4000). */
  slowReadMs?: number;
  /**
   * Looks inside a body: a proxy that wraps the real request can name its
   * target and expose the inner object whose keys are listed. Only keys are
   * ever recorded, never values. Default: the body itself, no target.
   */
  inspectBody?: (body: unknown) => { target?: string; fields?: unknown };
  /** Maximum body keys listed per write. Default: 14. */
  maxBodyKeys?: number;
  /**
   * Long opaque path segments (hex, base64url, UUID, JWT, known token
   * prefixes; 24+ characters) are recorded as `:opaque`. On by default; `false`
   * keeps the path as it came.
   */
  maskOpaquePaths?: boolean | undefined;
  /** Redacts the failure message and the path BEFORE they are cut. Default: none here (adapters pass the default redactor). */
  sanitizeText?: TextSanitizer | undefined;
};

/** Duration in milliseconds above which a successful read is recorded (4000). */
export const DEFAULT_SLOW_READ_MS = 4_000;
const DEFAULT_MAX_BODY_KEYS = 14;
const WRITE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Adds a lazy `body` to a request summary: `read` runs on first use and the
 * result is cached. A throwing `read` yields `undefined`.
 */
export function withLazyBody<T extends object>(
  request: T,
  read: () => unknown,
): T & { body?: unknown } {
  let done = false;
  let value: unknown;
  Object.defineProperty(request, "body", {
    enumerable: true,
    get(): unknown {
      if (!done) {
        done = true;
        try {
          value = read();
        } catch {
          value = undefined;
        }
      }
      return value;
    },
  });
  return request;
}

/** The path with the query string and hash removed. */
export function pathWithoutQuery(path: string): string {
  const cut = path.search(/[?#]/);
  return cut < 0 ? path : path.slice(0, cut);
}

const OPAQUE_PLACEHOLDER = ":opaque";
const MIN_OPAQUE_LENGTH = 24;
const HEX_RUN = /^[0-9a-fA-F]+$/;
const BASE64_URL = /^[A-Za-z0-9_-]+$/;
const JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const TOKEN_PREFIX = /^(?:sk|pk|rk|ghp|gho|ghs|xox[abprs]|AKIA)[-_A-Za-z0-9]{12,}$/;

function isOpaqueSegment(segment: string): boolean {
  if (JWT.test(segment) || TOKEN_PREFIX.test(segment)) return true;
  if (segment.length < MIN_OPAQUE_LENGTH) return false;
  if (HEX_RUN.test(segment)) return true;
  // Words alone ("a-long-readable-slug") are not a secret: it needs a digit and a letter.
  return BASE64_URL.test(segment) && /\d/.test(segment) && /[A-Za-z]/.test(segment);
}

/** Replaces opaque segments of a path (ids and tokens) by a fixed placeholder. */
export function maskOpaqueSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => (isOpaqueSegment(segment) ? OPAQUE_PLACEHOLDER : segment))
    .join("/");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Keys of the body (never the values): shows what was written without dumping data. */
function describeBody(body: unknown, options: RequestDescribeOptions): string {
  const inspected = options.inspectBody?.(body) ?? {};
  const fields = "fields" in inspected ? inspected.fields : body;
  const keys = isPlainObject(fields)
    ? Object.keys(fields)
        .filter((key) => fields[key] !== undefined)
        .slice(0, options.maxBodyKeys ?? DEFAULT_MAX_BODY_KEYS)
    : [];
  return options.locale.requestFields(inspected.target ?? "", keys);
}

/** A cancellation by timeout shows up as a technical browser message. */
function humanFailure(message: string, locale: RequestLocale): string {
  return /abort/i.test(message) ? locale.abortedRequest : message;
}

/** An address escapes `@`, spaces and accents, which hides personal data from the redactor. */
function redactEncodedSegment(segment: string, sanitize: TextSanitizer): string {
  if (!segment.includes("%")) return segment;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return segment;
  }
  const redacted = sanitize(decoded);
  return redacted === decoded ? segment : redacted;
}

/**
 * A path as it may be recorded: opaque segments masked and personal data
 * redacted, percent-encoded or not. The query must already be gone (see
 * `pathWithoutQuery`).
 *
 * @example
 * recordablePath('/users/ana%40example.com', { sanitizeText: createTextRedactor() }) // '/users/[e-mail]'
 */
export function recordablePath(
  path: string,
  options: Pick<RequestDescribeOptions, "maskOpaquePaths" | "sanitizeText"> = {},
): string {
  const { sanitizeText } = options;
  const masked = options.maskOpaquePaths === false ? path : maskOpaqueSegments(path);
  if (!sanitizeText) return masked;
  try {
    return sanitizeText(
      masked
        .split("/")
        .map((segment) => redactEncodedSegment(segment, sanitizeText))
        .join("/"),
    );
  } catch {
    return OPAQUE_PLACEHOLDER;
  }
}

/**
 * Decides whether a call enters the record and writes its sentence; returns
 * `null` for ignored paths and for fast successful reads. Only body keys are
 * listed, never values.
 *
 * @example
 * describeRequest(
 *   { method: 'POST', path: '/orders', status: 500, ms: 120 },
 *   { locale: requestPtBR }
 * ) // { kind: 'error', text: 'POST /orders → 500 (120 ms)' }
 */
export function describeRequest(
  request: AuditedRequest,
  options: RequestDescribeOptions,
): { kind: "api" | "error" | "warn"; text: string } | null {
  const { locale } = options;
  const rawPath = pathWithoutQuery(request.path);
  if (options.ignorePaths?.some((pattern) => pattern.test(rawPath))) return null;
  const path = recordablePath(rawPath, options);
  const method = request.method.toUpperCase();
  const failed = request.status === 0 || request.status >= 400 || Boolean(request.failure);
  const slow = request.ms >= (options.slowReadMs ?? DEFAULT_SLOW_READ_MS);
  const write =
    WRITE_METHODS.has(method) &&
    !(method === "POST" && options.readByPost?.some((p) => p.test(path)));
  if (!failed && options.slowRequestMs !== undefined && request.ms >= options.slowRequestMs) {
    return {
      kind: "warn",
      text: locale.slowRequest(method, path, request.ms),
    };
  }
  if (!failed && !write && !slow) return null;

  const timing = `${request.ms} ms`;
  const keys = write ? describeBody(request.body, options) : "";
  const id = request.requestId ? locale.requestId(request.requestId) : "";
  const base = `${method} ${path}`;
  if (failed) {
    const reason = request.failure
      ? ` "${clipAuditText(humanFailure(request.failure, locale), 160, options.sanitizeText)}"`
      : "";
    const status = request.status === 0 ? locale.noResponse : String(request.status);
    return {
      kind: "error",
      text: `${base} → ${status}${reason} (${timing})${keys}${id}`,
    };
  }
  return {
    kind: "api",
    text: `${base} → ${request.status} (${timing})${keys}${id}`,
  };
}
