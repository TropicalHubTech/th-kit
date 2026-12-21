/**
 * Server side of the audit: for every request that carries the client's
 * session header it records writes, failures and slow calls under a **sibling
 * session** (`<clientSession>-srv`), so the client's timeline and the
 * server's can be read as one (the client's order numbers are never reused).
 *
 * Same rules as the browser: only path (no query), method, NAMES of body
 * fields and status; never a value. It never throws and never waits.
 */
import {
  createAuditRecorder,
  describeRequest,
  resolveTimers,
  type AuditKind,
  type AuditLocale,
  type AuditRecorder,
  type AuditTimers,
  type AuditTransport,
  type RequestDescribeOptions,
  type RequestLocale,
  isSessionSampled,
  resolveTextSanitizer,
  withLazyBody,
  type SanitizeTextOption,
} from "../core/index.ts";
import { ptBR, requestPtBR } from "../core/locale/pt-br.ts";
import {
  currentAuditContext,
  runOutsideAuditContext,
  runWithAuditContext,
  type AuditRequestContext,
} from "./context.ts";

/** Default (lowercase) name of the header that carries the client's audit session id. */
export const DEFAULT_SESSION_HEADER = "x-audit-session";
/** Default (lowercase) name of the header that carries the request id. */
export const DEFAULT_REQUEST_HEADER = "x-request-id";
/** Suffix appended to the client session id to name the server's sibling session. */
export const SERVER_SESSION_SUFFIX = "-srv";
/** Default limit of new sessions accepted per minute. */
export const DEFAULT_MAX_NEW_SESSIONS_PER_MINUTE = 120;

const SESSION_ID = /^[A-Za-z0-9_-]{6,60}$/;
const REQUEST_ID = /^[A-Za-z0-9_.-]{1,64}$/;

type Emitter = {
  once: (event: string, listener: () => void) => unknown;
};

/** The slice of an HTTP request this module reads (Express, Fastify raw, Node `http`). */
export type AuditHttpRequest = {
  /** HTTP method. Default when missing: `GET`. */
  method?: string | undefined;
  /** Request URL; only the path is recorded, never the query. */
  url?: string | undefined;
  /** Original URL (Express); preferred over `url` when present. */
  originalUrl?: string | undefined;
  /** Request headers, with lowercase names. */
  headers: Record<string, string | string[] | undefined>;
  /** Parsed body; only the NAMES of its fields are recorded, never values. */
  body?: unknown;
};

/** The slice of an HTTP response this module reads and writes. */
export type AuditHttpResponse = Emitter & {
  /** Status code, read when the response finishes. */
  statusCode: number;
  /** True once headers were sent; the request id header is then not added. */
  headersSent?: boolean;
  /** Sets a response header (used to echo the request id). */
  setHeader: (name: string, value: string) => unknown;
  /** False when the connection closed before the response ended (recorded as a failure). */
  writableFinished?: boolean;
};

/** Options of `createServerAudit`; also accepts injectable timers (`now`, `setTimer`, `clearTimer`) for tests. */
export type ServerAuditOptions = Partial<AuditTimers> & {
  /** Version of the host app, stamped on every batch. */
  version: string;
  /** Where the batch of a session goes; `null` skips the request. */
  resolveTransport: (info: {
    sessionId: string;
    request: AuditHttpRequest;
  }) => AuditTransport | null;
  /** Returns the user id of a request; declared by the caller and never verified. Default: empty. */
  resolveUserId?: (request: AuditHttpRequest) => string;
  /** Language of the lines written by the core. Default: pt-BR. */
  locale?: AuditLocale;
  /** Language of the request lines. Default: pt-BR. */
  requestLocale?: RequestLocale;
  /** Rules for describing HTTP calls (ignored paths, slow calls, body keys). Only path, method, status and body field names are recorded; never values or the query. */
  request?: Omit<RequestDescribeOptions, "locale">;
  /** Redacts every text before it is cut; `false` turns redaction off. Default: the built-in redaction. */
  sanitizeText?: SanitizeTextOption;
  /** Name of the header that carries the client session id. Default: `x-audit-session`. */
  sessionHeader?: string;
  /** Name of the header that carries the request id. Default: `x-request-id`. */
  requestHeader?: string;
  /** Creates a request id when the client sent none (or an invalid one). Default: a short random id. */
  createRequestId?: () => string;
  /**
   * Share of sessions audited, `0..1`. Default: 1. Decided from the client
   * session id, so a browser session and its server twin are kept or dropped
   * together when both use the same rate.
   */
  sampleRate?: number;
  /** Remote switch asked before each send; `false` pauses delivery without losing events. Default: always on. */
  enabled?: () => boolean;
  /**
   * Asked before a recorder is created for a session the server has not seen
   * yet. `false` (or a throw) skips the session: the header is declared by
   * the client and anyone can invent one, so this is where a deployment ties
   * the session to a logged-in user. Not asked again for a known session.
   * Default: every session is accepted.
   */
  authorizeSession?: (sessionId: string, request: AuditHttpRequest) => boolean;
  /**
   * New sessions accepted per minute (default 120; `Infinity` turns the
   * limit off). Beyond it the request passes through unaudited, so invented
   * session ids cannot grow memory or the number of writes without bound.
   */
  maxNewSessionsPerMinute?: number;
  /** Idle time (ms) after which a session's recorder is finalized and released. Default: 5 minutes. */
  idleMs?: number;
  /** Sessions kept in memory at once; the least recently used one is finalized. Default: 500. */
  maxSessions?: number;
};

type Entry = { recorder: AuditRecorder; openedAt: number; idleTimer: unknown };

let idCounter = 0;
function defaultRequestId(): string {
  idCounter += 1;
  return `${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function headerValue(request: AuditHttpRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Creates the server audit: a middleware, a request-scoped `record` and an outgoing `fetch` capture.
 * Only path, method, status and body field names are recorded, never values.
 *
 * @example
 * ```ts
 * const audit = createServerAudit({
 *   version: '1.0.0',
 *   resolveTransport: ({ sessionId }) => myTransportFor(sessionId)
 * })
 * app.use(audit.middleware)
 * ```
 */
export function createServerAudit(options: ServerAuditOptions) {
  const timers = resolveTimers(options);
  const locale = options.locale ?? ptBR;
  const sessionHeader = options.sessionHeader ?? DEFAULT_SESSION_HEADER;
  const requestHeader = options.requestHeader ?? DEFAULT_REQUEST_HEADER;
  const idleMs = options.idleMs ?? 5 * 60_000;
  const maxSessions = options.maxSessions ?? 500;
  const maxNewPerMinute = options.maxNewSessionsPerMinute ?? DEFAULT_MAX_NEW_SESSIONS_PER_MINUTE;
  let windowStartedAt = -Infinity;
  let newInWindow = 0;
  const describeOptions: RequestDescribeOptions = {
    sanitizeText: resolveTextSanitizer(options.sanitizeText),
    ...options.request,
    locale: options.requestLocale ?? requestPtBR,
  };
  const entries = new Map<string, Entry>();

  function release(sessionId: string): void {
    const entry = entries.get(sessionId);
    if (!entry) return;
    entries.delete(sessionId);
    timers.clearTimer(entry.idleTimer);
    entry.recorder.finalize({ force: true });
    entry.recorder.stop();
  }

  function touch(sessionId: string, entry: Entry): void {
    timers.clearTimer(entry.idleTimer);
    entry.idleTimer = timers.setTimer(() => release(sessionId), idleMs);
    // Map keeps insertion order: re-insert so the oldest key is the least recently used.
    entries.delete(sessionId);
    entries.set(sessionId, entry);
  }

  function isAuthorized(sessionId: string, request: AuditHttpRequest): boolean {
    if (!options.authorizeSession) return true;
    try {
      return options.authorizeSession(sessionId, request) === true;
    } catch {
      return false;
    }
  }

  /** Fixed one-minute window; only authorized sessions use a slot. */
  function takeNewSessionSlot(): boolean {
    const at = timers.now();
    if (at - windowStartedAt >= 60_000) {
      windowStartedAt = at;
      newInWindow = 0;
    }
    if (newInWindow >= maxNewPerMinute) return false;
    newInWindow += 1;
    return true;
  }

  function recorderFor(sessionId: string, request: AuditHttpRequest): AuditRecorder | null {
    const existing = entries.get(sessionId);
    if (existing) {
      touch(sessionId, existing);
      return existing.recorder;
    }
    if (!isSessionSampled(sessionId, options.sampleRate)) return null;
    if (!isAuthorized(sessionId, request) || !takeNewSessionSlot()) return null;
    const destination = options.resolveTransport({ sessionId, request });
    if (!destination) return null;
    // The timers of the recorder inherit the request that set them: without
    // leaving it, delivering the record would be recorded, and delivered again.
    const transport: AuditTransport = {
      send: (batch, sendOptions) =>
        runOutsideAuditContext(() => destination.send(batch, sendOptions)),
      ...(destination.beacon
        ? { beacon: (batch) => runOutsideAuditContext(() => destination.beacon?.(batch) === true) }
        : {}),
    };
    while (entries.size >= maxSessions) {
      release(entries.keys().next().value!);
    }
    const openedAt = timers.now();
    const userId = options.resolveUserId?.(request) ?? "";
    const entry: Entry = {
      openedAt,
      idleTimer: undefined,
      recorder: createAuditRecorder({
        ...timers,
        sessionId: `${sessionId}${SERVER_SESSION_SUFFIX}`,
        openedAt,
        userId: () => userId,
        version: options.version,
        source: "node",
        transport,
        locale,
        sanitizeText: options.sanitizeText,
        enabled: options.enabled,
      }),
    };
    touch(sessionId, entry);
    return entry.recorder;
  }

  function report(
    sessionId: string,
    request: AuditHttpRequest,
    summary: {
      method: string;
      path: string;
      status: number;
      ms: number;
      failure?: string;
      body?: unknown;
      requestId?: string;
    },
  ): void {
    try {
      const described = describeRequest(summary, describeOptions);
      if (!described) return;
      recorderFor(sessionId, request)?.record(described.kind, described.text);
    } catch {
      // Auditing never bothers the request.
    }
  }

  /** Express/Connect-style middleware. Requests with no valid session header pass through. */
  function middleware(
    request: AuditHttpRequest,
    response: AuditHttpResponse,
    next: (error?: unknown) => void,
  ): void {
    let context: AuditRequestContext | undefined;
    try {
      const rawSession = headerValue(request, sessionHeader);
      if (rawSession && SESSION_ID.test(rawSession)) {
        const rawRequest = headerValue(request, requestHeader);
        context = {
          request,
          sessionId: rawSession,
          requestId:
            rawRequest && REQUEST_ID.test(rawRequest)
              ? rawRequest
              : (options.createRequestId ?? defaultRequestId)(),
        };
        const startedAt = timers.now();
        const { sessionId, requestId } = context;
        if (!response.headersSent) {
          response.setHeader(requestHeader, requestId);
        }
        let done = false;
        const finish = (aborted: boolean) => () => {
          if (done) return;
          done = true;
          report(sessionId, request, {
            method: request.method ?? "GET",
            path: request.originalUrl ?? request.url ?? "",
            status: aborted ? 0 : response.statusCode,
            ms: timers.now() - startedAt,
            ...(aborted ? { failure: "connection closed" } : {}),
            body: request.body,
            requestId,
          });
        };
        response.once("finish", finish(false));
        response.once("close", finish(!response.writableFinished));
      }
    } catch {
      context = undefined;
    }
    if (context) runWithAuditContext(context, () => next());
    else next();
  }

  /** Records a line from app code running inside a request (no-op outside one). */
  function record(kind: AuditKind, text: string): void {
    try {
      const context = currentAuditContext();
      if (!context) return;
      recorderFor(context.sessionId, context.request as AuditHttpRequest)?.record(kind, text);
    } catch {
      // Auditing never bothers the request.
    }
  }

  /**
   * Records writes and failures of outgoing `fetch` calls made inside a
   * request. Returns the function that restores the original.
   */
  function captureOutgoingFetch(
    host: { fetch: typeof fetch } = globalThis as unknown as {
      fetch: typeof fetch;
    },
  ): () => void {
    const original = host.fetch;
    if (typeof original !== "function") return () => undefined;
    const wrapped = function (
      this: unknown,
      input: Parameters<typeof fetch>[0],
      init?: RequestInit,
    ): Promise<Response> {
      const context = currentAuditContext();
      if (!context) return original.call(host, input, init);
      const startedAt = timers.now();
      const finish = (status: number, failure?: string) => {
        try {
          const url = new URL(
            typeof input === "string" || input instanceof URL
              ? input
              : (input as { url: string }).url,
          );
          const requestBody = init?.body;
          const described = describeRequest(
            withLazyBody(
              {
                method: init?.method ?? (input as { method?: string }).method ?? "GET",
                path: `${url.host}${url.pathname}`,
                status,
                ms: timers.now() - startedAt,
                failure,
                requestId: context.requestId,
              },
              () =>
                typeof requestBody === "string" ? (JSON.parse(requestBody) as unknown) : undefined,
            ),
            describeOptions,
          );
          if (!described) return;
          recorderFor(context.sessionId, context.request as AuditHttpRequest)?.record(
            described.kind,
            described.text,
          );
        } catch {
          // Auditing never bothers the call.
        }
      };
      return original.call(host, input, init).then(
        (response) => {
          finish(response.status);
          return response;
        },
        (error: unknown) => {
          finish(0, error instanceof Error ? error.message : String(error));
          throw error;
        },
      );
    };
    host.fetch = wrapped as typeof fetch;
    return () => {
      if (host.fetch === wrapped) host.fetch = original;
    };
  }

  /** Delivers everything still buffered and releases every session. */
  function close(): void {
    for (const sessionId of entries.keys()) release(sessionId);
  }

  return {
    middleware,
    record,
    captureOutgoingFetch,
    close,
    get sessions(): number {
      return entries.size;
    },
  };
}

/** Handle returned by `createServerAudit`: `middleware`, `record`, `captureOutgoingFetch`, `close` and the live `sessions` count. */
export type ServerAudit = ReturnType<typeof createServerAudit>;
