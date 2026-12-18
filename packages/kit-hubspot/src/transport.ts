// The one way out to HubSpot: bearer token, typed errors, and retries that never repeat a write nobody can vouch for. Every
// operation module builds its calls from the operation catalog and sends them here.
import { HubspotDeclarationError, HubspotError } from "./errors.ts";
import type { Page } from "./help-desk-types.ts";
import { HUBSPOT_OPERATIONS, type HubspotOperationName } from "./operations.ts";
import type { RawRequest } from "./types.ts";
import { describeEnd, endsWithin, versionEnd, WARN_MONTHS } from "./versions.ts";

export type HubspotFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface HubspotOptions {
  /**
   * A service key (recommended), or any other HubSpot bearer token. Pass a function to read it at each call, so a rotated key
   * needs no restart. What it throws comes back through `error.tokenFailure()`.
   */
  token: string | (() => string | Promise<string>);
  /** Default: the global `fetch`. */
  fetch?: HubspotFetch;
  /** Default `https://api.hubapi.com`. Plain http is accepted for a loopback host only. */
  baseUrl?: string;
  /** Per attempt. Default 10000. */
  timeoutMs?: number;
  /** Total attempts of a call that may be repeated. Default 4. */
  maxAttempts?: number;
  /** A longer wait than this ends the call with `rate_limited` and `retryAfterMs`, for a queue to reschedule. Default 30000. */
  maxRetryWaitMs?: number;
  /** True: a longer 429 wait is cut to `maxRetryWaitMs` and the call tried again, instead of ending. Default false. */
  shouldCapRetryWait?: boolean;
  /**
   * False: a read that met a network or server failure ends at once with `unavailable`, for a caller that retries itself. A
   * 429 is still waited for. Default true.
   */
  shouldRetryReads?: boolean;
  /**
   * How long to wait on a 429 that brings neither `Retry-After` nor the interval header, on every path. Default: 1000 on a path
   * ending in `/search`, 10000 on the others.
   */
  rateWindowMs?: number;
  /** Where deprecation warnings go, once per boot each. Default `console`. */
  logger?: { warn(message: string): void };
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const DEFAULT_BASE = "https://api.hubapi.com";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** A listing this long (500000 associations) never ends for practical purposes. */
export const PAGES_MAX = 1_000;
/** The window of the search limit is one second and it sends no header; the others roll over ten seconds. */
const SEARCH_WINDOW_MS = 1_000;
const RATE_WINDOW_MS = 10_000;

export interface Call {
  operation: string;
  method: RawRequest["method"];
  url: URL;
  body?: unknown;
  /** A multipart body, sent as is. */
  form?: FormData;
  /** A read may be repeated after a network or server failure; a write may not. */
  read: boolean;
}

export interface Answer {
  status: number;
  /** Parsed JSON; undefined when there is no body or it is not JSON. */
  body: unknown;
  text: string;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Fixed codes and identifiers only: anything else from HubSpot may carry personal data. */
export const code = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : null;

export function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Property names of a rejected write and the scopes a 403 asks for. */
function detailsOf(body: unknown): string[] {
  const found = new Set<string>();
  const add = (value: unknown) => {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      const safe = code(item);
      if (safe) found.add(safe);
    }
  };
  if (!isObject(body)) return [];
  if (Array.isArray(body.errors))
    for (const error of body.errors) {
      if (!isObject(error) || !isObject(error.context)) continue;
      add(error.context.propertyName);
      add(error.context.requiredGranularScopes);
      add(error.context.requiredScopes);
    }
  // Property validation also arrives as a JSON list inside the message; only the property names are read from it.
  const list = typeof body.message === "string" ? /\[\{.*\}\]/s.exec(body.message)?.[0] : null;
  const entries = list ? parseJson(list) : null;
  if (Array.isArray(entries)) for (const entry of entries) if (isObject(entry)) add(entry.name);
  return [...found].slice(0, 20);
}

/**
 * The scopes a 403 says are missing. Per error of the body, `context.missingScopes`, else `context.requiredGranularScopes`, else
 * `context.requiredScopes`; all joined, without repeats, in the order given. Pure: an odd body gives an empty list.
 */
export function missingScopesOf(body: unknown): string[] {
  const found = new Set<string>();
  if (!isObject(body) || !Array.isArray(body.errors)) return [];
  for (const error of body.errors) {
    if (!isObject(error) || !isObject(error.context)) continue;
    const { missingScopes, requiredGranularScopes, requiredScopes } = error.context;
    const listed = missingScopes ?? requiredGranularScopes ?? requiredScopes;
    if (!Array.isArray(listed)) continue;
    for (const scope of listed) {
      const safe = code(scope);
      if (safe) found.add(safe);
    }
  }
  return [...found];
}

export function failure(call: Call, answer: Answer): HubspotError {
  const body = isObject(answer.body) ? answer.body : {};
  const category = code(body.category);
  const details = detailsOf(answer.body);
  const base = {
    operation: call.operation,
    status: answer.status,
    category,
    correlationId: code(body.correlationId),
    details,
  };
  const listed = details.length > 0 ? ` (${details.join(", ")})` : "";
  if (answer.status === 401)
    return new HubspotError({
      ...base,
      kind: "auth",
      hint: "the token was rejected: check that the service key is the current one of this account",
    });
  if (answer.status === 403)
    return new HubspotError({
      ...base,
      missingScopes: missingScopesOf(answer.body),
      kind: "auth",
      hint: `the token may not do this: add the missing scope to the service key${listed}`,
    });
  if (answer.status === 404)
    return new HubspotError({
      ...base,
      kind: "not_found",
      hint: "no record with that id (or idProperty value) in this account",
    });
  if (answer.status === 423)
    return new HubspotError({
      ...base,
      kind: "unavailable",
      hint: "the resource is locked: try again later",
    });
  if (answer.status === 501)
    return new HubspotError({ ...base, kind: "unsupported", hint: "the endpoint is not served" });
  if (category === "CONFLICT")
    return new HubspotError({
      ...base,
      kind: "validation",
      hint: "a record with that unique value already exists: use upsert or update",
    });
  return new HubspotError({
    ...base,
    kind: "validation",
    hint: `HubSpot rejected the request${listed}`,
  });
}

function retryAfterMs(headers: Headers, now: number): number | null {
  const header = headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  // Zero or less says nothing about when to try again: the window of the limit is waited instead.
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function rateWaitMs(
  pathname: string,
  headers: Headers,
  now: number,
  rateWindowMs: number | undefined,
): number {
  const asked = retryAfterMs(headers, now);
  if (asked !== null) return asked;
  const window = Number(headers.get("x-hubspot-ratelimit-interval-milliseconds"));
  if (window > 0) return window;
  return rateWindowMs ?? (pathname.endsWith("/search") ? SEARCH_WINDOW_MS : RATE_WINDOW_MS);
}

/** A call sent as its caller built it, for a channel that wants the status back instead of a typed error. */
export interface RawCall {
  method: RawRequest["method"];
  /** Starts with `/` (not `//`) and stays on the origin of the base URL. */
  path: string;
  body?: { contentType: string; text: string };
  form?: FormData;
}

export interface RawAnswer {
  status: number;
  contentType: string | null;
  text: string;
}

/** `get contacts`: the object type is repeated only when it looks like one. */
export const label = (operation: string, ...types: string[]): string =>
  [operation, ...types.map((type) => (/^[\w-]{1,60}$/.test(type) ? type : "?"))].join(" ");

/** A path with only its fixed words: ids and e-mail addresses become `{}`. */
export const redactedPath = (segments: readonly string[]): string =>
  `/${segments.map((part) => (/^([a-z_-]+|v\d+|\d{4}-\d\d)$/i.test(part) ? part : "{}")).join("/")}`;

/** Only the name and code of what failed: a runtime keeps the whole URL, which can hold an e-mail, on its errors. */
export function causeOf(error: unknown): { name: string; code: string | null } {
  const thrown = isObject(error) ? error : {};
  const nested = isObject(thrown.cause) ? thrown.cause : {};
  return { name: code(thrown.name) ?? "Error", code: code(thrown.code) ?? code(nested.code) };
}

export const invalid = (operation: string, hint: string, details: string[] = []) =>
  new HubspotError({ kind: "validation", operation, hint, details });

export function segment(value: string, operation: string): string {
  // "." and ".." would be folded by URL parsing into another endpoint.
  if (!value || value === "." || value === "..")
    throw invalid(operation, "an id must be a non-empty value other than . and ..");
  return encodeURIComponent(value);
}

export function objectType(value: string, operation: string): string {
  if (!/^[\w-]+$/.test(value))
    throw invalid(operation, "an object type has letters, digits, _ and - only");
  return value;
}

/** A response that is not the shape of its endpoint: a read may be repeated, a write already happened or did not. */
export function unreadable(call: Call, status: number): HubspotError {
  return new HubspotError({
    kind: call.read ? "unavailable" : "unknown_outcome",
    operation: call.operation,
    status,
    hint: call.read
      ? "HubSpot answered something this client cannot read"
      : "HubSpot answered something this client cannot read: check the record before repeating the write",
  });
}

export const nextCursor = (body: unknown): string | null => {
  if (!isObject(body) || !isObject(body.paging) || !isObject(body.paging.next)) return null;
  const { after } = body.paging.next;
  return typeof after === "string" || typeof after === "number" ? String(after) : null;
};

/** An object with an id, kept as HubSpot sent it, minus the nulls: only the id is required, so one odd item breaks nothing. */
export function toEntity<T extends { id: string }>(value: unknown, call: Call, status: number): T {
  if (!isObject(value)) throw unreadable(call, status);
  const { id } = value;
  if (!(typeof id === "string" && id) && !Number.isFinite(id)) throw unreadable(call, status);
  const kept = Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null));
  return { ...kept, id: String(id) } as T;
}

/** Stops a listing whose next page is one already read, or that goes on for too many pages. */
export function cursorGuard(operation: string, maxPages = PAGES_MAX): (after: string) => void {
  const seen = new Set<string>();
  const endless = (kind: "validation" | "unavailable", hint: string) =>
    new HubspotError({ kind, operation, hint, isEndlessListing: true });
  return (after) => {
    if (seen.size + 1 >= maxPages)
      throw endless("validation", `the listing passed ${maxPages} pages: use request()`);
    if (seen.has(after))
      throw endless(
        "unavailable",
        "HubSpot repeated a page cursor, so the listing would never end",
      );
    seen.add(after);
  };
}

/** Plain http only for this machine: anything else carries a credential in clear. */
const isSafeProtocol = (url: URL): boolean =>
  url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));

function baseOf(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HubspotDeclarationError(`createHubspot: baseUrl is not a URL`);
  }
  if (!isSafeProtocol(url))
    throw new HubspotDeclarationError(
      "createHubspot: baseUrl must be https (http only for localhost): the token travels in a header",
    );
  return url;
}

export type Query = Readonly<Record<string, string | number | boolean | undefined>>;

export interface OperationInput {
  /** Values of the `{name}` parameters of the operation's path. */
  params?: Readonly<Record<string, string>>;
  query?: Query;
  body?: unknown;
  form?: FormData;
  /** The label of the errors. Default: the operation name. */
  label?: string;
  /** Another path of the same operation, such as the default association. */
  path?: string;
}

export function createTransport(options: HubspotOptions) {
  if (typeof options.token !== "function" && !options.token?.trim())
    throw new HubspotDeclarationError(
      "createHubspot: token is missing. Pass a HubSpot service key (or a function that reads it).",
    );
  const base = baseOf(options.baseUrl ?? DEFAULT_BASE);
  const prefix = base.pathname.replace(/\/+$/, "");
  const doFetch: HubspotFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => void setTimeout(done, ms)));
  const now = options.now ?? Date.now;
  const logger = options.logger ?? console;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxAttempts = options.maxAttempts ?? 4;
  const maxRetryWaitMs = options.maxRetryWaitMs ?? 30_000;
  const { rateWindowMs } = options;
  if (rateWindowMs !== undefined && !(Number.isFinite(rateWindowMs) && rateWindowMs > 0))
    throw new HubspotDeclarationError(
      "createHubspot: rateWindowMs must be a number above zero (milliseconds to wait on a 429 without headers)",
    );
  const shouldRetryReads = options.shouldRetryReads ?? true;
  const warned = new Set<string>();

  function warnOnce(key: string, message: () => string): void {
    if (warned.has(key)) return;
    warned.add(key);
    logger.warn(`kit-hubspot: ${message()}`);
  }

  function warnIfEnding(version: string, what: string, fix: string): void {
    const end = versionEnd(version);
    if (end && endsWithin(end, WARN_MONTHS, now()))
      warnOnce(`ending:${version}`, () => `${what}. ${describeEnd(end, now())}. Fix: ${fix}.`);
  }

  const urlOf = (path: string, query: Query = {}): URL => {
    const url = new URL(`${prefix}${path}`, base.origin);
    for (const [name, value] of Object.entries(query))
      if (value !== undefined) url.searchParams.set(name, String(value));
    return url;
  };

  /** The call of a catalogued operation: its method, its path and whether it may be repeated come from the catalog. */
  function prepare(name: HubspotOperationName, input: OperationInput = {}): Call {
    const spec = HUBSPOT_OPERATIONS[name];
    const operation = input.label ?? name;
    const path = (input.path ?? spec.path).replace(/\{(\w+)\}/g, (_, key: string) => {
      const value = input.params?.[key] ?? "";
      return key.endsWith("Type") ? objectType(value, operation) : segment(value, operation);
    });
    return {
      operation,
      method: spec.method,
      url: urlOf(path, input.query),
      read: spec.access === "read",
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.form === undefined ? {} : { form: input.form }),
    };
  }

  async function token(operation: string): Promise<string> {
    let value: string;
    try {
      value = typeof options.token === "function" ? await options.token() : options.token;
    } catch (error) {
      throw new HubspotError({
        kind: "unavailable",
        operation,
        hint: "the token function failed: nothing was sent",
        cause: causeOf(error),
        tokenFailure: error,
      });
    }
    const trimmed = value?.trim() ?? "";
    if (!/^[\x21-\x7e]+$/.test(trimmed))
      throw new HubspotError({
        kind: "auth",
        operation,
        hint: "the token is empty or has spaces or odd characters: nothing was sent",
      });
    return trimmed;
  }

  /** The failure of a call that reached the network and got no usable verdict. */
  const lost = (call: Call, status: number | null, cause?: unknown): HubspotError =>
    new HubspotError({
      kind: call.read ? "unavailable" : "unknown_outcome",
      operation: call.operation,
      status,
      ...(cause === undefined ? {} : { cause: causeOf(cause) }),
      hint: call.read
        ? "HubSpot did not answer"
        : "the write may or may not have happened: read the record before repeating it",
    });

  /** Serialized before the first attempt: a body that cannot be is a mistake of the caller, not a lost write. */
  function serialized(call: Call): string | undefined {
    if (call.body === undefined) return undefined;
    try {
      return JSON.stringify(call.body);
    } catch {
      throw invalid(call.operation, "the body is not JSON: nothing was sent");
    }
  }

  /** What a 429 asks for, and whether to wait for it and try again: not on the daily policy, nor on the last attempt. */
  function rateLimit(pathname: string, response: Response, body: unknown, attempt: number) {
    const policy = isObject(body) ? code(body.policyName) : null;
    const isDaily = policy === "DAILY";
    const waitMs = rateWaitMs(pathname, response.headers, now(), rateWindowMs);
    const isWaitable = waitMs <= maxRetryWaitMs || options.shouldCapRetryWait === true;
    return {
      policy,
      isDaily,
      waitMs,
      pauseMs: Math.min(waitMs, maxRetryWaitMs),
      shouldWait: !isDaily && attempt < maxAttempts && isWaitable,
    };
  }

  async function send(call: Call): Promise<Answer> {
    const json = serialized(call);
    const payload = call.form ?? json;
    for (let attempt = 1; ; attempt++) {
      const bearer = await token(call.operation);
      const backoff = () => sleep(Math.min(5_000, 250 * 2 ** (attempt - 1)));
      const mayRepeat = call.read && shouldRetryReads && attempt < maxAttempts;
      let response: Response;
      let text: string;
      try {
        response = await doFetch(call.url.href, {
          method: call.method,
          headers: {
            authorization: `Bearer ${bearer}`,
            accept: "application/json",
            // A multipart body brings its own content type, with the boundary.
            ...(json === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(payload === undefined ? {} : { body: payload }),
          // Following a redirect could hand the token to another host.
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await response.text();
      } catch (error) {
        if (mayRepeat) {
          await backoff();
          continue;
        }
        throw lost(call, null, error);
      }
      const answer: Answer = { status: response.status, body: parseJson(text), text };
      // A 429 is refused before being processed, so repeating it is safe for a write too.
      if (answer.status === 429) {
        const limit = rateLimit(call.url.pathname, response, answer.body, attempt);
        if (limit.shouldWait) {
          await sleep(limit.pauseMs);
          continue;
        }
        throw new HubspotError({
          kind: "rate_limited",
          operation: call.operation,
          status: 429,
          policyName: limit.policy,
          correlationId: isObject(answer.body) ? code(answer.body.correlationId) : null,
          retryAfterMs: limit.isDaily ? null : limit.waitMs,
          hint: limit.isDaily
            ? "the daily limit of the account is spent: try again after it resets"
            : "rate limit: wait retryAfterMs before repeating",
        });
      }
      if (response.ok) return answer;
      const hasCategory = isObject(answer.body) && code(answer.body.category) !== null;
      const unsure =
        (answer.status >= 500 && answer.status !== 501) ||
        answer.status === 408 ||
        (answer.status === 409 && !hasCategory);
      if (!unsure) throw failure(call, answer);
      if (mayRepeat) {
        const asked = retryAfterMs(response.headers, now());
        if (asked !== null && asked <= maxRetryWaitMs) await sleep(asked);
        else await backoff();
        continue;
      }
      throw lost(call, answer.status);
    }
  }

  /**
   * Sends a call as built and gives the status back, whatever it is: only a 429 is waited for, and a lost connection is the one
   * thing that throws. A redirect comes back as an answer, never followed.
   */
  async function sendRaw(raw: RawCall): Promise<RawAnswer> {
    const operation = "raw";
    const { method, path, body, form } = raw;
    if (!path.startsWith("/") || path.startsWith("//"))
      throw invalid(operation, "the path must start with a single /: nothing was sent");
    if (body !== undefined && form !== undefined)
      throw invalid(operation, "give a body or a form, not both: nothing was sent");
    const target = `${prefix}${path}`;
    const url = URL.canParse(target, base.origin) ? new URL(target, base.origin) : null;
    if (!url || url.origin !== base.origin)
      throw invalid(operation, "the path leaves the API host: nothing was sent");
    const call: Call = { operation, method, url, read: method === "GET" };
    for (let attempt = 1; ; attempt++) {
      const bearer = await token(operation);
      let response: Response;
      let text: string;
      try {
        response = await doFetch(url.href, {
          method,
          headers: {
            authorization: `Bearer ${bearer}`,
            ...(body === undefined ? {} : { "content-type": body.contentType }),
          },
          ...(body === undefined ? {} : { body: body.text }),
          ...(form === undefined ? {} : { body: form }),
          // A redirect is an answer of its own, and following it could hand the token to another host.
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await response.text();
      } catch (error) {
        throw lost(call, null, error);
      }
      if (response.status === 429) {
        const limit = rateLimit(url.pathname, response, parseJson(text), attempt);
        if (limit.shouldWait) {
          await sleep(limit.pauseMs);
          continue;
        }
      }
      return { status: response.status, contentType: response.headers.get("content-type"), text };
    }
  }

  /** Sends a catalogued operation and returns the JSON object of the answer, which must be one. */
  async function object(
    name: HubspotOperationName,
    input: OperationInput = {},
  ): Promise<{ call: Call; status: number; body: Record<string, unknown> }> {
    const call = prepare(name, input);
    const answer = await send(call);
    if (!isObject(answer.body)) throw unreadable(call, answer.status);
    return { call, status: answer.status, body: answer.body };
  }

  /** One page of a listing, each result read by `toResult`. */
  async function page<T>(
    name: HubspotOperationName,
    input: OperationInput,
    toResult: (value: unknown, call: Call, status: number) => T,
  ): Promise<Page<T>> {
    const { call, status, body } = await object(name, input);
    if (!Array.isArray(body.results)) throw unreadable(call, status);
    return {
      results: body.results.map((value) => toResult(value, call, status)),
      nextAfter: nextCursor(body),
    };
  }

  return {
    page,
    base,
    prefix,
    now,
    doFetch,
    warnOnce,
    warnIfEnding,
    urlOf,
    prepare,
    send,
    sendRaw,
    object,
  };
}

export type Transport = ReturnType<typeof createTransport>;

/** Every result of a paged listing, one request per page. */
export async function* everyResult<T>(
  operation: string,
  after: string | undefined,
  fetchPage: (after: string | undefined) => Promise<Page<T>>,
): AsyncGenerator<T, void, void> {
  const guardCursor = cursorGuard(operation);
  let cursor = after;
  do {
    const found = await fetchPage(cursor);
    yield* found.results;
    cursor = found.nextAfter ?? undefined;
    if (cursor !== undefined) guardCursor(cursor);
  } while (cursor !== undefined);
}
