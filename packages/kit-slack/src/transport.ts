// The one way out to Slack: bearer token in the header, typed errors, a limiter shared by every connection of the same app and
// workspace, and retries that never repeat a write nobody can vouch for. Nothing here logs a parameter, a text or a token.
import { DeadlineError, within } from "./deadline.ts";
import { SlackError, type SlackErrorKind, type SlackFailure } from "./errors.ts";

export type SlackFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface TransportOptions {
  /** Default: the global `fetch`. */
  fetch?: SlackFetch;
  /** Default `https://slack.com/api`. Plain http only for a loopback host. */
  baseUrl?: string;
  timeoutMs?: number;
  /** Total attempts of a read. Default 3. */
  maxAttempts?: number;
  /** A longer Retry-After than this ends the call with `rate_limited` and `retryAfterMs`. Default 30000. */
  maxRetryWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** The end of the run a call belongs to, if any (see `createSlack`): the call, its retries and their waits end when it is aborted. */
  stop?: () => AbortSignal | undefined;
}

/** Waits `ms`; a signal that is aborted ends the wait at once (and clears its timer), so a stop leaves nothing pending. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface MethodCall {
  /** The Slack method, such as `conversations.history`. */
  method: string;
  /** A bearer token. Not needed when `authorization` is given. */
  token?: string;
  /** The whole Authorization header, for the OAuth methods that take the client secret as Basic. */
  authorization?: string;
  params?: Record<string, unknown>;
  /** Reads may be repeated after a network or server failure. A write never is (after a 429 only). */
  access: "read" | "write";
  /** Aborting it ends the call, and every wait it makes, at once. */
  signal?: AbortSignal;
  /** Rate limits are per method and per workspace: the calls of one app in one workspace share a window. */
  limiterKey: string;
}

export type SlackBody = Record<string, unknown> & { ok?: boolean };

/** The methods whose page documents HTTP GET (the rest are POST). A GET carries its arguments in the query string, never a body. */
export const GET_METHODS: ReadonlySet<string> = new Set([
  "auth.revoke",
  "conversations.history",
  "conversations.replies",
  "conversations.info",
  "conversations.members",
  "users.info",
  "chat.getPermalink",
  "files.info",
]);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const CODE = /^[a-z0-9_.:-]{1,80}$/;

const FORBIDDEN = new Set([
  "not_in_channel",
  "restricted_action",
  "restricted_action_read_only_channel",
  "restricted_action_thread_locked",
  "restricted_action_thread_only_channel",
  "posting_to_channel_denied",
  "cant_update_message",
  "cant_delete_message",
  "edit_window_closed",
  "channel_is_limited_access",
  "access_denied",
  "no_permission",
  "user_not_visible",
  "not_visible",
  "thread_locked",
  "not_reactable",
  "is_archived",
  "team_access_not_granted",
]);
const NOT_FOUND = new Set([
  "channel_not_found",
  "message_not_found",
  "thread_not_found",
  "user_not_found",
  "file_not_found",
  "file_deleted",
  "users_not_found",
]);
const AUTH = new Set([
  "not_authed",
  "invalid_auth",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "invalid_refresh_token",
]);
const TRANSIENT = new Set([
  "internal_error",
  "fatal_error",
  "service_unavailable",
  "request_timeout",
  "accesslimited",
]);

/** The project's logger never reaches what it logs about: a throw, or a rejected promise, is swallowed. */
export function safeLog<Entry>(log: ((entry: Entry) => unknown) | undefined) {
  return log
    ? (entry: Entry) => {
        try {
          void Promise.resolve(log(entry)).catch(() => undefined);
        } catch {
          /* a broken sink */
        }
      }
    : undefined;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export interface Transport {
  call(call: MethodCall): Promise<SlackBody>;
  /** Waits and calls again after a 429 only when the wait is short enough. Exposed for the other fetches (files, upload). */
  readonly sleep: Sleep;
  readonly now: () => number;
  /**
   * The one retry of a read: waits the backoff and says whether attempt `attempt + 1` may start. It may not once `maxAttempts`
   * were made, or when the wait would reach `until` (a time of `now`).
   */
  readonly retry: (attempt: number, stop?: AbortSignal, until?: number) => Promise<boolean>;
  /** The deadline of one attempt (`timeoutMs`). */
  readonly attemptMs: number;
  /**
   * For the other fetches (files): the same stop and cut as a call. `timeoutMs` is the deadline of the whole exchange, body
   * included; `answerMs` cuts (and aborts) sooner when no answer begins.
   */
  readonly fetch: (
    url: string,
    init: RequestInit,
    timeoutMs?: number,
    answerMs?: number,
  ) => Promise<Response>;
}

export function classify(
  code: string | null,
  status: number,
  access: "read" | "write",
): SlackErrorKind {
  if (code === "ratelimited" || code === "rate_limited" || status === 429) return "rate_limited";
  if (code === "missing_scope") return "missing_scope";
  if (code === "invalid_team_for_non_distributed_app") return "not_distributed";
  if (code && AUTH.has(code)) return "auth";
  if (code && NOT_FOUND.has(code)) return "not_found";
  if (code && FORBIDDEN.has(code)) return "forbidden";
  if ((code && TRANSIENT.has(code)) || status >= 500)
    return access === "write" ? "unknown_outcome" : "unavailable";
  return "validation";
}

const HINTS: Record<SlackErrorKind, string> = {
  not_found: "Slack found no such conversation, message, thread, user or file for this person.",
  forbidden: "Slack refuses this person that action here.",
  auth: "The token is no longer valid: the person has to connect again.",
  missing_scope: "The token lacks a scope: the person has to connect again and accept it.",
  validation: "Slack rejected the request: check the arguments.",
  rate_limited: "Slack asked to slow down: try again after retryAfterMs.",
  unknown_outcome:
    "The write may have happened. Read before sending again: Slack has no documented idempotency key.",
  unavailable: "Slack did not answer in time or failed: try again later.",
  unsupported: "This client does not do that.",
  not_distributed:
    "The app is not distributed and was created in another workspace: use the app of that workspace, or activate distribution.",
};

export const hintFor = (kind: SlackErrorKind): string => HINTS[kind];

const FAILURE_CODES: readonly (readonly [RegExp, SlackFailure])[] = [
  [/^(ENOTFOUND|EAI_|DNS)/i, "dns"],
  [/^(ETIMEDOUT|UND_ERR_(CONNECT|HEADERS|BODY)_TIMEOUT)$/, "timeout"],
  [/^(ECONNREFUSED|ConnectionRefused)$/, "refused"],
  [/^(ECONNRESET|ECONNABORTED|EPIPE|UND_ERR_SOCKET|ConnectionClosed)$/, "disconnected"],
  [/^(EPROTO|CERT_|ERR_TLS|ERR_SSL|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_)/, "tls"],
];

/** What a thrown `fetch` (or body read) was, from its name and code (Bun puts it on the error, Node on its `cause`). */
export function failureOf(error: unknown): SlackFailure {
  if (error instanceof DeadlineError) return "timeout";
  let one: unknown = error;
  for (let depth = 0; depth < 3 && isObject(one); depth++) {
    if (one.name === "TimeoutError" || one.name === "AbortError") return "timeout";
    const code = typeof one.code === "string" ? one.code : "";
    const match = FAILURE_CODES.find(([pattern]) => pattern.test(code));
    if (match) return match[1];
    one = one.cause;
  }
  return "network";
}

const FAILURE_HINTS: Record<SlackFailure, string> = {
  dns: "The host name did not resolve: check the DNS of this machine and try again.",
  timeout: "Slack did not answer in time: try again later.",
  refused: "The connection was refused: check the network, proxy or firewall.",
  disconnected: "The connection dropped before the answer was whole: try again.",
  tls: "The secure connection failed: check the certificates and the proxy.",
  network: "The network request failed: try again later.",
  bad_answer: "The answer was not the one asked for: check for a proxy or try again later.",
};

export const failureHint = (failure: SlackFailure): string => FAILURE_HINTS[failure];

/** Retry-After in seconds or as an HTTP date; with none, a wait that doubles with every attempt. */
export function retryAfterMsOf(response: Response, fallbackMs: number, at: number): number {
  const header = response.headers.get("retry-after");
  if (header !== null && header.trim() !== "") {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date) && date > at) return date - at;
  }
  return fallbackMs;
}

function encode(params: Record<string, unknown>): string {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string") body.set(key, value);
    else if (typeof value === "number" || typeof value === "boolean") body.set(key, String(value));
    else body.set(key, JSON.stringify(value));
  }
  return body.toString();
}

export function createTransport(options: TransportOptions = {}): Transport {
  const base = (options.baseUrl ?? "https://slack.com/api").replace(/\/+$/, "");
  const url = new URL(base);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new SlackError({
      kind: "validation",
      operation: "createTransport",
      hint: "baseUrl must be https (plain http only for a loopback host)",
    });
  const timeoutMs = options.timeoutMs ?? 15_000;
  const raw: SlackFetch = options.fetch ?? ((target, init) => fetch(target, init));
  // A fetch of the project that ignores the abort signal is cut at the deadline too, and so is a body that never ends: a write that
  // was cut is `unknown_outcome`. The other fetches (files) read their own body: only the headers are waited for there.
  const send = async (target: string, init: RequestInit, ms = timeoutMs, answerMs = ms) => {
    const stop = options.stop?.();
    const given = new AbortController();
    const signal = AbortSignal.any(
      [AbortSignal.timeout(ms), given.signal, stop, init.signal].filter((one) => one != null),
    );
    try {
      return await within(
        () => raw(target, { ...init, signal }),
        answerMs,
        "fetch",
        "unavailable",
        stop,
      );
    } catch (error) {
      given.abort();
      throw error;
    }
  };
  const exchange = async (target: string, init: RequestInit, stop?: AbortSignal) => {
    const signal = AbortSignal.any(
      [AbortSignal.timeout(timeoutMs), stop].filter((one) => one != null),
    );
    return within(
      async () => {
        const response = await raw(target, { ...init, signal });
        let lost: unknown;
        const text = await response.text().catch((error: unknown) => {
          lost = error;
          return "";
        });
        return { response, text, lost };
      },
      timeoutMs,
      "fetch",
      "unavailable",
      stop,
    );
  };
  const sleep: Sleep = options.sleep
    ? (ms) => (options.sleep as (ms: number) => Promise<void>)(ms)
    : (ms, signal) =>
        new Promise<void>((done) => {
          const finish = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", finish);
            done();
          };
          const timer = setTimeout(finish, ms);
          if (signal?.aborted) finish();
          else signal?.addEventListener("abort", finish, { once: true });
        });
  const now = options.now ?? Date.now;
  const maxAttempts = options.maxAttempts ?? 3;
  const maxRetryWaitMs = options.maxRetryWaitMs ?? 30_000;
  const retry = async (attempt: number, stop?: AbortSignal, until?: number) => {
    const wait = 200 * 2 ** (attempt - 1);
    if (attempt >= maxAttempts || (until !== undefined && now() + wait >= until)) return false;
    await sleep(wait, stop);
    return true;
  };
  /** When each limiter key may be used again, from the last Retry-After. */
  const blockedUntil = new Map<string, number>();

  async function call(request: MethodCall): Promise<SlackBody> {
    const { method, access } = request;
    if (!/^[a-zA-Z0-9_.]+$/.test(method))
      throw new SlackError({ kind: "validation", operation: method, hint: "bad method name" });
    const stopped = () =>
      new SlackError({ kind: "unavailable", operation: method, hint: "The call was stopped." });
    // The caller's own signal and the end of the run are one: both stop the call, its retries and its waits.
    const ends = [request.signal, options.stop?.()].filter((one) => one != null);
    const stop = ends.length > 0 ? AbortSignal.any(ends) : undefined;
    let attempt = 0;
    for (;;) {
      attempt += 1;
      if (stop?.aborted) throw stopped();
      const wait = (blockedUntil.get(request.limiterKey) ?? 0) - now();
      if (wait > 0) {
        if (wait > maxRetryWaitMs)
          throw new SlackError({
            kind: "rate_limited",
            operation: method,
            hint: hintFor("rate_limited"),
            retryAfterMs: wait,
          });
        await sleep(wait, stop);
      }
      let response: Response;
      let text: string;
      let lost: unknown;
      try {
        const isGet = GET_METHODS.has(method);
        const query = encode(request.params ?? {});
        ({ response, text, lost } = await exchange(
          isGet && query !== "" ? `${base}/${method}?${query}` : `${base}/${method}`,
          {
            method: isGet ? "GET" : "POST",
            headers: {
              authorization: request.authorization ?? `Bearer ${request.token ?? ""}`,
              ...(isGet
                ? {}
                : { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }),
            },
            ...(isGet ? {} : { body: query }),
            redirect: "error",
          },
          stop,
        ));
      } catch (cause) {
        const failure = failureOf(cause);
        if (access === "write")
          throw new SlackError({
            kind: "unknown_outcome",
            operation: method,
            failure,
            hint: hintFor("unknown_outcome"),
            cause,
          });
        if (await retry(attempt, stop)) continue;
        throw new SlackError({
          kind: "unavailable",
          operation: method,
          failure,
          hint: failureHint(failure),
          cause,
        });
      }
      /** What an answer that says nothing was: cut on the way, or never a Slack answer. */
      const unusable = (): SlackFailure => (lost === undefined ? "bad_answer" : failureOf(lost));
      let body: SlackBody = {};
      try {
        const parsed: unknown = text ? JSON.parse(text) : {};
        if (isObject(parsed)) body = parsed;
      } catch {
        body = {};
      }
      if (response.status === 429 || body.error === "ratelimited") {
        const waitMs = retryAfterMsOf(response, 1_000 * 2 ** (attempt - 1), now());
        blockedUntil.set(request.limiterKey, now() + waitMs);
        if (waitMs > maxRetryWaitMs || attempt >= Math.max(maxAttempts, 3))
          throw new SlackError({
            kind: "rate_limited",
            operation: method,
            status: 429,
            code: "ratelimited",
            hint: hintFor("rate_limited"),
            retryAfterMs: waitMs,
          });
        continue;
      }
      if (response.status < 400 && body.ok === true) return body;
      // A write answered 2xx with a body that says nothing: it may have been applied, so it is not "rejected".
      if (
        access === "write" &&
        response.status >= 200 &&
        response.status < 300 &&
        body.ok === undefined
      )
        throw new SlackError({
          kind: "unknown_outcome",
          operation: method,
          status: response.status,
          failure: unusable(),
          hint: hintFor("unknown_outcome"),
        });
      const rawCode = typeof body.error === "string" && CODE.test(body.error) ? body.error : null;
      // A read answered 2xx with something that is not a Slack answer (a proxy page, an empty object) says nothing about the
      // request: it is Slack being unavailable, retried like a 5xx. A write in that case is `unknown_outcome` (above).
      const notSlack =
        access === "read" &&
        response.status >= 200 &&
        response.status < 300 &&
        body.ok === undefined &&
        body.error === undefined;
      const kind = notSlack ? "unavailable" : classify(rawCode, response.status, access);
      if (kind === "unavailable" && (await retry(attempt, stop))) continue;
      const failure = notSlack ? unusable() : null;
      throw new SlackError({
        kind,
        operation: method,
        status: response.status,
        code: rawCode,
        failure,
        hint: failure ? failureHint(failure) : hintFor(kind),
      });
    }
  }

  return { call, sleep, now, retry, attemptMs: timeoutMs, fetch: send };
}
