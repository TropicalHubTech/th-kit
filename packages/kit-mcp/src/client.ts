import type { ToolDefinition } from "@tropicalhub/kit-tools";
import {
  checkMappingOptions,
  isRecord,
  McpClientError,
  normalizeRemoteTool,
  readRemoteOutput,
  toolDefinitionOf,
  type ToolMappingOptions,
} from "./client-core.ts";
import {
  ErrorCode,
  LEGACY_VERSIONS,
  META_CLIENT_CAPABILITIES,
  META_CLIENT_INFO,
  META_VERSION,
  MODERN_VERSION,
  type McpTool,
} from "./protocol.ts";

// The outbound side of MCP: one remote server over Streamable HTTP. It negotiates the 2026-07-28 modern calls
// (`server/discover`, per-request `_meta` and headers) or falls back to the legacy `initialize` handshake, caches the
// `tools/list` as `ToolDefinition`s with the same schema checks as a local tool, and calls `tools/call` with a timeout.
// Auth is a headers hook (a bearer token, a PAT, an OAuth access token); no token is ever kept or logged here.

export type { McpClientErrorKind, ToolMappingOptions } from "./client-core.ts";
export { McpClientError } from "./client-core.ts";

/** Static headers, or a function read at every request so a rotated token needs no restart. */
export type McpHeaders =
  | Record<string, string>
  | (() => Record<string, string> | Promise<Record<string, string>>);

export interface McpClientOptions extends ToolMappingOptions {
  /** Full MCP endpoint URL. https, or http only on localhost. */
  url: string;
  /** Label in errors and tool hints. Default: the host of `url`. */
  name?: string;
  headers?: McpHeaders;
  /** Test seam; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Whole call time, streaming and body included. Default 30 s. */
  timeoutMs?: number;
}

export interface McpClient {
  readonly name: string;
  /**
   * Remote tools adapted to `ToolDefinition`, cached after the first call. Without `fresh` a second call answers the
   * cached list; `fresh: true` asks the server again (pagination is followed to the last page).
   */
  tools(options?: { fresh?: boolean }): Promise<readonly ToolDefinition[]>;
  /** Calls one remote tool by remote name with the same output processing as the generated tool. */
  callTool(name: string, input?: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
}

/** What this client says it is: in `initialize`, and in the `_meta` of every request of revision 2026-07-28. */
const CLIENT_INFO = { name: "tropicalhub-kit-mcp-client", version: "1.0.0" };
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_LIST_PAGES = 100;
const DEFAULT_TIMEOUT_MS = 30_000;

const headerValue = (value: string): string =>
  /^[\x21-\x7e]+$/.test(value)
    ? value
    : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;

interface SendOptions {
  signal?: AbortSignal | undefined;
  notification?: boolean;
}

type SendMode = "modern" | "legacy-init" | "legacy";

export function createMcpClient(options: McpClientOptions): McpClient {
  let url: URL;
  try {
    url = new URL(options.url);
  } catch (error) {
    throw new McpClientError("configuration", `mcp client: "${options.url}" is not a valid url`, {
      cause: error,
    });
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new McpClientError(
      "configuration",
      `mcp client: "${options.url}" must be https (http is accepted only on localhost)`,
    );
  const name =
    options.name === undefined ? url.host : options.name.trim() === "" ? "" : options.name;
  if (name === "") throw new McpClientError("configuration", "mcp client: name must not be empty");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new McpClientError(
      "configuration",
      `mcp client("${name}"): timeoutMs must be a positive number`,
    );
  if (options.fetch !== undefined && typeof options.fetch !== "function")
    throw new McpClientError("configuration", `mcp client("${name}"): fetch must be a function`);
  if (options.headers !== undefined && typeof options.headers !== "function")
    checkHeaders(options.headers, name);
  checkMappingOptions(options, `mcp client("${name}")`);
  const fetchImpl = options.fetch ?? fetch;
  const allow = options.allow ? new Set(options.allow) : undefined;

  let era: "modern" | "legacy" | undefined;
  let protocolVersion: string | undefined;
  let sessionId: string | undefined;
  let nextId = 1;
  let rawTools = new Map<string, McpTool>();
  let cachedTools: readonly ToolDefinition[] | undefined;
  let negotiating: Promise<void> | undefined;

  async function headersOf(): Promise<Record<string, string>> {
    if (options.headers === undefined) return {};
    const value = typeof options.headers === "function" ? await options.headers() : options.headers;
    checkHeaders(value, name);
    return value;
  }

  function checkHeaders(value: unknown, label: string): asserts value is Record<string, string> {
    if (!isRecord(value))
      throw new McpClientError(
        "configuration",
        `mcp client("${label}"): headers must be an object`,
      );
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string")
        throw new McpClientError(
          "configuration",
          `mcp client("${label}"): header "${key}" must be a string`,
        );
    }
  }

  async function send(
    mode: SendMode,
    method: string,
    params: Record<string, unknown>,
    requestOptions: SendOptions = {},
  ): Promise<unknown> {
    const id = nextId++;
    const sentParams =
      mode === "modern"
        ? {
            ...params,
            _meta: {
              ...(isRecord(params._meta) ? params._meta : {}),
              [META_VERSION]: MODERN_VERSION,
              [META_CLIENT_INFO]: CLIENT_INFO,
              [META_CLIENT_CAPABILITIES]: {},
            },
          }
        : params;
    const headers: Record<string, string> = {
      ...(await headersOf()),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (mode === "modern") {
      headers["mcp-protocol-version"] = MODERN_VERSION;
      headers["mcp-method"] = method;
      if (typeof params.name === "string") headers["mcp-name"] = headerValue(params.name);
    } else if (mode === "legacy" && protocolVersion) {
      headers["mcp-protocol-version"] = protocolVersion;
      if (sessionId) headers["mcp-session-id"] = sessionId;
    }
    const body = {
      jsonrpc: "2.0",
      ...(requestOptions.notification ? {} : { id }),
      method,
      ...(Object.keys(sentParams).length > 0 ? { params: sentParams } : {}),
    };
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = requestOptions.signal
      ? AbortSignal.any([requestOptions.signal, timeoutSignal])
      : timeoutSignal;
    let response: Response;
    try {
      response = await fetchImpl(url.href, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      const timedOut = timeoutSignal.aborted && !requestOptions.signal?.aborted;
      throw new McpClientError(
        timedOut ? "timeout" : "unavailable",
        `mcp client("${name}"): ${method} ${timedOut ? "timed out" : "could not be sent"}`,
        { cause: error },
      );
    }
    const session = response.headers.get("mcp-session-id");
    if (session) sessionId = session;
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      throw new McpClientError(
        "auth",
        `mcp client("${name}"): the server refused the credentials (${response.status})`,
        { status: response.status },
      );
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      throw new McpClientError("not_found", `mcp client("${name}"): endpoint not found (404)`, {
        status: 404,
      });
    }
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel().catch(() => undefined);
      throw new McpClientError(
        "unavailable",
        `mcp client("${name}"): server unavailable (${response.status})`,
        { status: response.status },
      );
    }
    if (requestOptions.notification) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status >= 200 && response.status < 300) return undefined;
      throw new McpClientError(
        "protocol",
        `mcp client("${name}"): ${method} answered ${response.status}`,
        { status: response.status },
      );
    }
    const contentType = response.headers.get("content-type") ?? "";
    let message: Record<string, unknown>;
    if (contentType.includes("text/event-stream")) {
      message = await readSseMessage(response, id, name, method);
    } else {
      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        throw new McpClientError(
          "invalid_response",
          `mcp client("${name}"): ${method} answered invalid JSON`,
          { cause: error, status: response.status },
        );
      }
      if (Array.isArray(payload)) {
        const found = payload.find((entry) => isRecord(entry) && String(entry.id) === String(id));
        if (!found) throw invalidResponse(name, method, response.status);
        message = found as Record<string, unknown>;
      } else if (isRecord(payload)) message = payload;
      else throw invalidResponse(name, method, response.status);
    }
    if (isRecord(message.error)) {
      const code = typeof message.error.code === "number" ? message.error.code : undefined;
      const text =
        typeof message.error.message === "string" ? message.error.message : "server error";
      throw new McpClientError(
        "protocol",
        `mcp client("${name}"): ${method} failed (${code ?? "error"}): ${text}`,
        {
          ...(code === undefined ? {} : { code }),
          ...(response.status >= 400 ? { status: response.status } : {}),
        },
      );
    }
    if (!response.ok)
      throw new McpClientError(
        "protocol",
        `mcp client("${name}"): ${method} answered ${response.status}`,
        { status: response.status },
      );
    if (message.id !== undefined && String(message.id) !== String(id))
      throw new McpClientError(
        "invalid_response",
        `mcp client("${name}"): ${method} answered for another request`,
        { status: response.status },
      );
    if (!("result" in message)) throw invalidResponse(name, method, response.status);
    return message.result;
  }

  async function initializeLegacy(): Promise<void> {
    const result = await send(
      "legacy-init",
      "initialize",
      {
        protocolVersion: LEGACY_VERSIONS[1] ?? LEGACY_VERSIONS[0],
        capabilities: {},
        clientInfo: CLIENT_INFO,
      },
      {},
    );
    if (!isRecord(result) || typeof result.protocolVersion !== "string")
      throw new McpClientError(
        "invalid_response",
        `mcp client("${name}"): initialize answered without a protocolVersion`,
      );
    protocolVersion = result.protocolVersion;
    era = "legacy";
    try {
      await send("legacy", "notifications/initialized", {}, { notification: true });
    } catch (error) {
      if (error instanceof McpClientError && error.kind === "auth") throw error;
    }
  }

  async function negotiate(): Promise<void> {
    try {
      await send("modern", "server/discover", {}, {});
      era = "modern";
      protocolVersion = MODERN_VERSION;
    } catch (error) {
      if (!canFallback(error)) throw error;
      await initializeLegacy();
    }
  }

  async function ensureNegotiated(): Promise<void> {
    if (era) return;
    negotiating ??= negotiate().finally(() => {
      negotiating = undefined;
    });
    await negotiating;
  }

  async function fetchRawTools(): Promise<McpTool[]> {
    await ensureNegotiated();
    const listed: McpTool[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const result = await send(
        era === "modern" ? "modern" : "legacy",
        "tools/list",
        cursor ? { cursor } : {},
        {},
      );
      if (!isRecord(result) || !Array.isArray(result.tools))
        throw new McpClientError(
          "invalid_response",
          `mcp client("${name}"): tools/list answered without a tools list`,
        );
      for (const entry of result.tools)
        listed.push(normalizeRemoteTool(entry, `mcp client("${name}")`));
      const next = result.nextCursor;
      if (next === undefined || next === null || next === "") return listed;
      if (typeof next !== "string")
        throw new McpClientError(
          "invalid_response",
          `mcp client("${name}"): tools/list gave a non-text nextCursor`,
        );
      if (seenCursors.has(next))
        throw new McpClientError("protocol", `mcp client("${name}"): tools/list repeated a cursor`);
      seenCursors.add(next);
      cursor = next;
    }
    throw new McpClientError(
      "protocol",
      `mcp client("${name}"): tools/list passed ${MAX_LIST_PAGES} pages`,
    );
  }

  async function loadTools(): Promise<readonly ToolDefinition[]> {
    const listed = await fetchRawTools();
    const byName = new Map(listed.map((tool) => [tool.name, tool]));
    if (options.allow) {
      const missing = options.allow.filter((toolName) => !byName.has(toolName));
      if (missing.length > 0)
        throw new McpClientError(
          "configuration",
          `mcp client("${name}"): allow names tool(s) the server does not list: ${missing.map((entry) => `"${entry}"`).join(", ")}`,
        );
    }
    const selected = options.allow ? listed.filter((tool) => allow?.has(tool.name)) : listed;
    const definitions: ToolDefinition[] = [];
    const usedNames = new Map<string, string>();
    for (const raw of selected) {
      const definition = toolDefinitionOf(
        raw,
        options,
        async (input) => invoke(raw, input),
        `mcp client("${name}")`,
      );
      const existing = usedNames.get(definition.name);
      if (existing !== undefined)
        throw new McpClientError(
          "configuration",
          `mcp client("${name}"): remote tools "${existing}" and "${raw.name}" both map to "${definition.name}"; use prefix or rename`,
        );
      usedNames.set(definition.name, raw.name);
      definitions.push(definition);
    }
    rawTools = byName;
    cachedTools = definitions;
    return definitions;
  }

  async function invoke(
    raw: McpTool,
    input: unknown,
    requestOptions: { signal?: AbortSignal } = {},
  ): Promise<unknown> {
    if (!era) await ensureNegotiated();
    const result = await send(
      era === "modern" ? "modern" : "legacy",
      "tools/call",
      { name: raw.name, arguments: input ?? {} },
      requestOptions,
    );
    return readRemoteOutput(raw, result, `mcp client("${name}")`);
  }

  return {
    name,
    async tools(options = {}) {
      if (cachedTools && !options.fresh) return cachedTools;
      return loadTools();
    },
    async callTool(toolName, input = {}, options = {}) {
      if (!cachedTools) await loadTools();
      if (allow && !allow.has(toolName))
        throw new McpClientError(
          "configuration",
          `mcp client("${name}"): tool "${toolName}" is not in allow`,
        );
      const raw = rawTools.get(toolName);
      if (!raw)
        throw new McpClientError(
          "not_found",
          `mcp client("${name}"): tool "${toolName}" is not listed by the server`,
        );
      return invoke(raw, input, options);
    },
  };
}

function invalidResponse(name: string, method: string, status: number): McpClientError {
  return new McpClientError(
    "invalid_response",
    `mcp client("${name}"): ${method} answered ${status} without a JSON-RPC result`,
    { status },
  );
}

function canFallback(error: unknown): boolean {
  if (!(error instanceof McpClientError)) return false;
  if (error.kind === "auth" || error.kind === "timeout" || error.kind === "unavailable")
    return false;
  if (error.kind === "not_found") return true;
  if (error.status === 400 || error.status === 404 || error.status === 405) return true;
  return (
    error.code === ErrorCode.MethodNotFound || error.code === ErrorCode.UnsupportedProtocolVersion
  );
}

async function readSseMessage(
  response: Response,
  id: number,
  name: string,
  method: string,
): Promise<Record<string, unknown>> {
  if (!response.body)
    throw new McpClientError(
      "invalid_response",
      `mcp client("${name}"): ${method} stream had no body`,
      { status: response.status },
    );
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const takeLine = (): string | null => {
    const match = /\r?\n/.exec(buffer);
    if (!match) return null;
    const line = buffer.slice(0, match.index);
    buffer = buffer.slice(match.index + match[0].length);
    return line;
  };
  const readDataLine = (line: string): void => {
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    if (field !== "data") return;
    const value = colon === -1 ? "" : line.slice(colon + (line[colon + 1] === " " ? 2 : 1));
    data.push(value);
  };
  const dispatch = (): Record<string, unknown> | undefined => {
    if (data.length === 0) return undefined;
    const text = data.join("\n");
    data = [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (Array.isArray(parsed)) {
      for (const entry of parsed)
        if (isRecord(entry) && entry.id !== undefined && String(entry.id) === String(id))
          return entry;
      return undefined;
    }
    if (!isRecord(parsed)) return undefined;
    return parsed.id !== undefined && String(parsed.id) === String(id) ? parsed : undefined;
  };
  try {
    for (;;) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      for (let line = takeLine(); line !== null; line = takeLine()) {
        if (line === "") {
          const found = dispatch();
          if (found) return found;
        } else readDataLine(line);
      }
      if (chunk.done) {
        if (buffer !== "") {
          readDataLine(buffer);
          buffer = "";
        }
        const found = dispatch();
        if (found) return found;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  throw new McpClientError(
    "invalid_response",
    `mcp client("${name}"): ${method} stream ended without a response`,
    { status: response.status },
  );
}
