import { runTool, type ToolContext, type ToolRegistry } from "@tropicalhub/kit-tools";
import {
  clientInfoOfSession,
  readClientInfo,
  sessionIdFor,
  type McpClientInfo,
} from "./client-info.ts";
import {
  conformanceProblems,
  describeToolFor,
  eraOf,
  hasStructuredOutput,
  iconProblems,
  presentationProblems,
  serverInfoFor,
  type McpConformance,
  type McpPresentation,
} from "./presentation.ts";
import {
  ErrorCode,
  LEGACY_VERSIONS,
  META_CLIENT_INFO,
  META_SERVER_INFO,
  META_VERSION,
  MODERN_VERSION,
  SUPPORTED_VERSIONS,
  type JsonRpcError,
  type JsonRpcId,
  type McpServerInfo,
  type McpTool,
  type McpToolResult,
} from "./protocol.ts";

// An MCP server over HTTP from the same tool registry the assistants use. `fetch` is a plain Request -> Response handler for
// `Bun.serve`. A tool declared once (kit-tools) serves the assistant loop and this door, and `runTool` refuses identically on
// both. The server is stateless: it keeps no session and opens no GET stream. Modern clients (2026-07-28, per-request metadata)
// and legacy ones (the `initialize` handshake) are both served on the one endpoint.

/** Who is calling, as the auth hook resolved it. `principal` feeds the tool context; it never comes from the body. */
export interface McpPrincipal {
  principal: string | null;
  /** Free-form data for `createContext` (scopes, tenant). Never sent to the model or the client. */
  claims?: Record<string, unknown>;
}

export interface McpLimits {
  /** Largest request body, enforced while streaming (a lying content-length does not help). */
  maxBodyBytes: number;
  /** Tool calls one caller may make per minute. */
  callsPerMinute: number;
  /** Tool calls running at once on this server. One that timed out counts until its tool really ends. */
  maxConcurrentCalls: number;
  /** A tool that runs longer is reported as failed (the client gets an error result) and the `signal` of `createContext` is aborted. A tool that ignores it goes on. */
  callTimeoutMs: number;
}

export const DEFAULT_MCP_LIMITS: McpLimits = {
  maxBodyBytes: 64 * 1024,
  callsPerMinute: 120,
  maxConcurrentCalls: 32,
  callTimeoutMs: 30_000,
};

export interface McpServerOptions<Context extends ToolContext = ToolContext> {
  name: string;
  version: string;
  /** How the server looks in an assistant's list of connectors: display name, description, site and icons. Checked now. */
  presentation?: McpPresentation;
  /**
   * What to do when a tool has no `title`, or no explicit `annotations.readOnlyHint` (and, for a tool that is not read-only, no
   * `destructiveHint` and `idempotentHint`). Default `"warn"`: a server written before these fields existed keeps booting and
   * says what to add; `"error"` refuses to boot, for a server that must pass an assistant directory's review.
   */
  conformance?: McpConformance;
  /** Where the `"warn"` message goes. Default `console.warn`. */
  onWarning?: (message: string) => void;
  /**
   * Told what broke in your code: a tool that threw, took too long or answered outside its schema (`tool` says which), or a hook such as
   * `authenticate`. The client never learns the cause. Default `console.error`.
   */
  onError?: (error: unknown, context: { tool?: string }) => void;
  /** Natural-language guidance for the model on how to use this server. */
  instructions?: string;
  registry: ToolRegistry;
  /**
   * Resolves the caller from the request (a bearer token, a session). Return null to refuse with 401. Absent: every caller is
   * anonymous and only `public` tools are listed and callable.
   *
   * It runs after the whole body has arrived, so what it answers holds for the call that follows, however slowly the body was
   * sent. The body of `request` is therefore already read: a check that needs it (a signature over it) takes `received.body`.
   */
  authenticate?: (
    request: Request,
    received: { body: string },
  ) => Promise<McpPrincipal | null> | McpPrincipal | null;
  /**
   * The tool context for a call (add your database handle, tenant). Default: `{ principal }`. Put `call.signal` in it and hand it to
   * what the tool waits for (`fetch(url, { signal })`): it is aborted when the call takes longer than `callTimeoutMs`.
   *
   * `call.client` is the application that is talking, as it says itself: show it and record it, never grant anything by it.
   * Absent when the client declared none, or speaks a revision before 2026-07-28 and did not send the session id back.
   */
  createContext?: (
    caller: McpPrincipal,
    request: Request,
    call: { signal: AbortSignal; client?: McpClientInfo },
  ) => Context;
  /** Origins allowed when the request carries an `Origin` header (browsers). Default none: any Origin is refused (403). */
  allowedOrigins?: readonly string[];
  /** Path of the MCP endpoint. Default `/mcp`. */
  path?: string;
  limits?: Partial<McpLimits>;
  /**
   * How many proxies in front of this server append to `x-forwarded-for`: an anonymous caller is counted by the entry that many places
   * from the right, the only ones it cannot write itself. Default 1. With 0 the header is ignored and the address of the connection
   * counts. Signed-in callers are counted by their principal.
   */
  trustedProxyHops?: number;
  /** Realm for the 401 `WWW-Authenticate` header. */
  realm?: string;
  /**
   * Where the protected resource metadata (RFC 9728) of this server is served. The 401 then carries `resource_metadata="..."`,
   * which is how an OAuth client finds the authorization server. Build it with `resourceMetadataUrl(resource)`.
   */
  resourceMetadataUrl?: string;
  /** Scopes the 401 asks the client to request, space separated (`scope="..."`). */
  challengeScope?: string;
  now?: () => number;
}

/** What tells the address a request came from: the server `Bun.serve` hands to its `fetch`. */
export interface McpConnection {
  requestIP(request: Request): { address: string } | null;
}

export interface McpServer {
  /**
   * Handles one request; a path other than the endpoint answers 404. `Bun.serve({ fetch: mcp.fetch })` passes the server, which knows
   * the address of the connection.
   */
  fetch(request: Request, server?: McpConnection): Promise<Response>;
  readonly path: string;
}

/** Callers whose calls are counted at once, signed-in and anonymous apart. */
const MAX_WINDOWS = 10_000;
/** Problems told to a client about one call: enough to correct it, and never an answer much bigger than the request. */
const MAX_PROBLEMS = 20;

const JSON_HEADERS = { "content-type": "application/json" } as const;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });

const failure = (id: JsonRpcId | null, error: JsonRpcError, status = 200): Response =>
  reply(status, { jsonrpc: "2.0", id, error });

const success = (id: JsonRpcId, result: unknown, headers?: Record<string, string>): Response =>
  reply(200, { jsonrpc: "2.0", id, result }, headers);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads the body up to `max` bytes, counting as it streams. Null when it is bigger. This runs before anybody is authenticated,
 * so what arrives is copied into one buffer: a body sent a byte at a time costs no more memory than one sent at once.
 */
async function readBody(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) return null;
  // Fast path: with a declared length the HTTP layer delimits the body, and reading it whole is about 2x cheaper per request
  // than the stream reader. The size is checked again after the read, for a Request built by hand with a wrong header.
  if (declared > 0) {
    const text = await request.text();
    return Buffer.byteLength(text) > max ? null : text;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  let buffer = Buffer.allocUnsafe(Math.min(4_096, max));
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const size = total + value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    if (size > buffer.length) {
      const bigger = Buffer.allocUnsafe(Math.min(max, Math.max(size, buffer.length * 2)));
      buffer.copy(bigger, 0, 0, total);
      buffer = bigger;
    }
    buffer.set(value, total);
    total = size;
  }
  return buffer.toString("utf8", 0, total);
}

export function createMcpServer<Context extends ToolContext = ToolContext>(
  options: McpServerOptions<Context>,
): McpServer {
  const path = options.path ?? "/mcp";
  const limits = { ...DEFAULT_MCP_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const proxyHops = options.trustedProxyHops ?? 1;
  if (!Number.isInteger(proxyHops) || proxyHops < 0)
    throw new Error(
      `createMcpServer: trustedProxyHops must be a whole number, 0 or more, got ${proxyHops}.`,
    );
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  const realm = options.realm ?? "mcp";
  // RFC 6750 section 3: without credentials the challenge carries no error; with a credential that did not count it says so.
  const challengeFor = (request: Request): string =>
    [
      `Bearer realm="${realm}"`,
      ...(request.headers.has("authorization") ? ['error="invalid_token"'] : []),
      ...(options.resourceMetadataUrl
        ? [`resource_metadata="${options.resourceMetadataUrl}"`]
        : []),
      ...(options.challengeScope ? [`scope="${options.challengeScope}"`] : []),
    ].join(", ");
  const all = options.registry.all();
  const guarded = all.filter((tool) => tool.approve === true || typeof tool.approve === "function");
  if (guarded.length > 0)
    throw new Error(
      `createMcpServer: MCP has no approval step for tool(s) ${guarded
        .map((tool) => `"${tool.name}"`)
        .join(", ")}: serve a registry without them or remove approve from the tool`,
    );
  if (options.presentation) {
    const problems = presentationProblems(options.presentation);
    if (problems.length > 0)
      throw new Error(
        `createMcpServer: the presentation of "${options.name}" is not valid:\n- ${problems.join("\n- ")}`,
      );
  }
  const iconErrors = all.flatMap((tool) =>
    iconProblems(tool.icons ?? [], `tool "${tool.name}" icons`),
  );
  if (iconErrors.length > 0)
    throw new Error(`createMcpServer: a tool icon is not valid:\n- ${iconErrors.join("\n- ")}`);
  const missing = conformanceProblems(all);
  if (missing.length > 0) {
    const message = `createMcpServer: ${missing.length} tool(s) do not declare what assistants ask for (a title and the hints that decide when to ask the person):\n- ${missing.join("\n- ")}`;
    if (options.conformance === "error") throw new Error(message);
    (options.onWarning ?? console.warn)(message);
  }
  // Listings and identities are built once per revision on first use: the hot path is a lookup, not a map over the registry.
  const listings = new Map<string, McpTool[]>();
  const listingFor = (version: string, publicOnly: boolean): McpTool[] => {
    const key = `${version}:${publicOnly}`;
    let listing = listings.get(key);
    if (!listing) {
      listing = all
        .filter((tool) => !publicOnly || tool.access === "public")
        .map((tool) => describeToolFor(version, tool));
      listings.set(key, listing);
    }
    return listing;
  };
  const identities = new Map<string, McpServerInfo>();
  const serverInfoOf = (version: string): McpServerInfo => {
    let info = identities.get(version);
    if (!info) {
      info = serverInfoFor(version, options, options.presentation);
      identities.set(version, info);
    }
    return info;
  };
  const capabilities = { tools: {} };

  const report = (error: unknown, context: { tool?: string }): void => {
    try {
      if (options.onError) options.onError(error, context);
      else console.error("[kit-mcp]", context.tool ?? "request", error);
    } catch {
      // A broken hook must not change the answer.
    }
  };

  let running = 0;
  type Windows = Map<string, { start: number; count: number }>;
  // Apart: anybody can invent anonymous addresses, and filling that table must not empty the one of the signed-in callers.
  const signedIn: Windows = new Map();
  const anonymous: Windows = new Map();
  const clientKey = (request: Request, connection: McpConnection | undefined): string => {
    const entry =
      proxyHops > 0
        ? request.headers.get("x-forwarded-for")?.split(",").at(-proxyHops)?.trim()
        : undefined;
    return entry || (connection?.requestIP(request)?.address ?? "local");
  };
  const takeCall = (
    principal: string | null,
    request: Request,
    connection: McpConnection | undefined,
  ): boolean => {
    const windows = principal === null ? anonymous : signedIn;
    const key = principal ?? clientKey(request, connection);
    const at = now();
    let window = windows.get(key);
    if (!window || at - window.start >= 60_000) window = { start: at, count: 0 };
    // Written again on every call, so the first of the map is the one seen longest ago: when it is full that one leaves, and a caller
    // that keeps calling keeps its count however many addresses somebody invents.
    windows.delete(key);
    for (const oldest of windows.keys()) {
      if (windows.size < MAX_WINDOWS) break;
      windows.delete(oldest);
    }
    windows.set(key, window);
    window.count += 1;
    return window.count <= limits.callsPerMinute;
  };

  async function callTool(
    name: string,
    args: unknown,
    caller: McpPrincipal,
    request: Request,
    client: McpClientInfo | undefined,
    withStructured: boolean,
  ): Promise<McpToolResult | null> {
    const tool = options.registry.get(name);
    // A tool the caller may not see answers like one that does not exist.
    if (!tool || (tool.access === "authenticated" && caller.principal === null)) return null;
    const controller = new AbortController();
    const context = options.createContext
      ? options.createContext(caller, request, {
          signal: controller.signal,
          ...(client ? { client } : {}),
        })
      : ({ principal: caller.principal } as ToolContext);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), limits.callTimeoutMs);
    });
    running += 1;
    // The place is given back when the tool ends, not when the client stops waiting: work left behind is still work.
    const work = runTool(tool, args ?? {}, context, {
      explain: true,
      onError: (error) => report(error, { tool: name }),
    }).finally(() => {
      running -= 1;
    });
    let outcome;
    try {
      outcome = await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
    if (outcome === "timeout") {
      controller.abort(new DOMException("The tool took too long", "TimeoutError"));
      report(new Error(`tool "${name}" took longer than ${limits.callTimeoutMs} ms`), {
        tool: name,
      });
      return { content: [{ type: "text", text: "failed: the tool took too long" }], isError: true };
    }
    if (outcome.ok) {
      const text = JSON.stringify(outcome.output);
      return {
        content: [{ type: "text", text }],
        ...(withStructured && tool.outputSchema.type === "object"
          ? { structuredContent: outcome.output }
          : {}),
      };
    }
    if (outcome.reason === "refused")
      return {
        content: [{ type: "text", text: `refused: ${outcome.message}` }],
        isError: true,
      };
    const problems = outcome.problems ?? [];
    const more =
      problems.length > MAX_PROBLEMS ? `; and ${problems.length - MAX_PROBLEMS} more` : "";
    const detail =
      problems.length > 0 ? `: ${problems.slice(0, MAX_PROBLEMS).join("; ")}${more}` : "";
    return { content: [{ type: "text", text: `${outcome.reason}${detail}` }], isError: true };
  }

  /** Never rejects: the default error page of `Bun.serve` shows the message and the source to whoever called. */
  async function fetch(request: Request, connection?: McpConnection): Promise<Response> {
    try {
      return await answer(request, connection);
    } catch (error) {
      // A client that left in the middle of its request is not a defect.
      if (!request.signal.aborted) report(error, {});
      return failure(null, { code: ErrorCode.InternalError, message: "Internal error" }, 500);
    }
  }

  async function answer(
    request: Request,
    connection: McpConnection | undefined,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== path) return reply(404, { error: "not found" });
    const origin = request.headers.get("origin");
    if (origin !== null && !allowedOrigins.has(origin))
      return failure(null, { code: ErrorCode.InvalidRequest, message: "Origin not allowed" }, 403);
    // No GET stream and no sessions in this server: legacy GET/DELETE get the answer the spec prescribes.
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "POST" } });

    // The body first: a caller authenticated before it arrived could still be sending it long after losing the access.
    const text = await readBody(request, limits.maxBodyBytes);
    if (text === null)
      return failure(
        null,
        { code: ErrorCode.InvalidRequest, message: "Request body too large" },
        413,
      );

    let caller: McpPrincipal = { principal: null };
    if (options.authenticate) {
      const resolved = await options.authenticate(request, { body: text });
      if (resolved === null)
        return reply(401, { error: "unauthorized" }, { "www-authenticate": challengeFor(request) });
      caller = resolved;
    }

    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return failure(null, { code: ErrorCode.ParseError, message: "Parse error" }, 400);
    }
    if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
      return failure(
        null,
        {
          code: ErrorCode.InvalidRequest,
          message: "Expected one JSON-RPC 2.0 request or notification (no batches)",
        },
        400,
      );
    const id =
      typeof message.id === "string" || typeof message.id === "number" ? message.id : undefined;
    const method = message.method;
    const params = isRecord(message.params) ? message.params : {};

    // Notifications are accepted and ignored: the server is stateless.
    if (id === undefined) return new Response(null, { status: 202 });

    // Which era is this? `initialize` is legacy; so is a request that names a legacy version (or none: spec allows 2025-03-26).
    const header = request.headers.get("mcp-protocol-version");
    const isLegacy =
      method === "initialize" ||
      header === null ||
      (LEGACY_VERSIONS as readonly string[]).includes(header);
    const meta = isRecord(params._meta) ? params._meta : {};
    if (!isLegacy) {
      if (header !== MODERN_VERSION)
        return failure(
          id,
          {
            code: ErrorCode.UnsupportedProtocolVersion,
            message: "Unsupported protocol version",
            data: { supported: SUPPORTED_VERSIONS, requested: header },
          },
          400,
        );
      if (meta[META_VERSION] !== MODERN_VERSION)
        return failure(
          id,
          {
            code: ErrorCode.HeaderMismatch,
            message: "Header mismatch: MCP-Protocol-Version does not match _meta",
          },
          400,
        );
      if (request.headers.get("mcp-method") !== method)
        return failure(
          id,
          {
            code: ErrorCode.HeaderMismatch,
            message: "Header mismatch: Mcp-Method is missing or does not match the body",
          },
          400,
        );
      if (
        method === "tools/call" &&
        decodeHeaderValue(request.headers.get("mcp-name")) !== params.name
      )
        return failure(
          id,
          {
            code: ErrorCode.HeaderMismatch,
            message: "Header mismatch: Mcp-Name is missing or does not match the body",
          },
          400,
        );
    }
    const resultType = isLegacy ? {} : { resultType: "complete" as const };
    // A cacheable modern result carries both hints: nothing is worth keeping (`ttlMs` 0), and the answer
    // belongs to the caller (`private`), because `tools/list` depends on who asks.
    const cacheHints = isLegacy ? {} : { ttlMs: 0, cacheScope: "private" as const };

    switch (method) {
      case "initialize": {
        const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        const negotiated = (LEGACY_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : LEGACY_VERSIONS[0];
        const client = readClientInfo(params.clientInfo);
        return success(
          id,
          {
            protocolVersion: negotiated,
            capabilities,
            serverInfo: serverInfoOf(negotiated),
            ...(options.instructions ? { instructions: options.instructions } : {}),
          },
          // Not a session to keep: the id only brings the name of the client back with each later request.
          client ? { "mcp-session-id": sessionIdFor(client) } : undefined,
        );
      }
      case "ping":
        return success(id, {});
      case "server/discover":
        return success(id, {
          ...resultType,
          ...cacheHints,
          supportedVersions: SUPPORTED_VERSIONS,
          capabilities,
          _meta: { [META_SERVER_INFO]: serverInfoOf(MODERN_VERSION) },
          ...(options.instructions ? { instructions: options.instructions } : {}),
        });
      case "tools/list":
        return success(id, {
          ...resultType,
          ...cacheHints,
          tools: listingFor(isLegacy ? eraOf(header) : MODERN_VERSION, caller.principal === null),
          // A client that never calls `server/discover` still learns who it is talking to.
          ...(!isLegacy && options.presentation
            ? { _meta: { [META_SERVER_INFO]: serverInfoOf(MODERN_VERSION) } }
            : {}),
        });
      case "tools/call": {
        if (typeof params.name !== "string")
          return failure(
            id,
            { code: ErrorCode.InvalidParams, message: "params.name is required" },
            400,
          );
        if (
          running >= limits.maxConcurrentCalls ||
          !takeCall(caller.principal, request, connection)
        )
          return failure(
            id,
            { code: ErrorCode.RateLimited, message: "Too many calls, try again shortly" },
            429,
          );
        const result = await callTool(
          params.name,
          params.arguments,
          caller,
          request,
          isLegacy
            ? clientInfoOfSession(request.headers.get("mcp-session-id"))
            : readClientInfo(meta[META_CLIENT_INFO]),
          hasStructuredOutput(isLegacy ? eraOf(header) : MODERN_VERSION),
        );
        if (result === null)
          return failure(id, {
            code: ErrorCode.InvalidParams,
            message: `Unknown tool: ${params.name}`,
          });
        return success(id, { ...resultType, ...result });
      }
      default:
        return failure(
          id,
          { code: ErrorCode.MethodNotFound, message: `Method not found: ${method}` },
          isLegacy ? 200 : 404,
        );
    }
  }

  return { fetch, path };
}

/** `Mcp-Name` may travel as `=?base64?...?=` when it is not plain ASCII. */
function decodeHeaderValue(value: string | null): string | null {
  if (value === null) return null;
  const match = /^=\?base64\?(.*)\?=$/.exec(value);
  return match ? Buffer.from(match[1] ?? "", "base64").toString("utf8") : value;
}

/** Convenience: serves the MCP endpoint on its own `Bun.serve` (port 0 picks a free one). */
export function serveMcp<Context extends ToolContext = ToolContext>(
  options: McpServerOptions<Context> & { port?: number; hostname?: string },
): { server: ReturnType<typeof Bun.serve>; url: string; stop(): Promise<void> } {
  const mcp = createMcpServer(options);
  const server = Bun.serve({
    port: options.port ?? 0,
    hostname: options.hostname ?? "127.0.0.1",
    fetch: mcp.fetch,
  });
  return {
    server,
    url: `http://${server.hostname}:${server.port}${mcp.path}`,
    stop: () => server.stop(true),
  };
}
