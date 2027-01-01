import type { JsonSchema, ToolAnnotations, ToolDefinition } from "@tropicalhub/kit-tools";
import type { McpClient } from "./client.ts";
import {
  checkMappingOptions,
  McpClientError,
  normalizeRemoteTool,
  toolDefinitionOf,
  type ToolMappingOptions,
} from "./client-core.ts";
import type { McpClientInfo } from "./client-info.ts";
import { META_CLIENT_INFO, META_VERSION, MODERN_VERSION, type McpTool } from "./protocol.ts";

/** A small modern-era MCP client over `fetch` for tests and examples: builds the headers and `_meta` the spec requires. */
export interface McpTestClient {
  /** Sends one request; returns the HTTP status and the parsed body (null for an empty body). */
  call(
    method: string,
    params?: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<{ status: number; body: any }>;
  /** `tools/call` that returns the JSON-RPC `result` (throws on a protocol error). */
  tool(name: string, args?: unknown): Promise<any>;
}

export interface FakeMcpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  handler?: (input: unknown) => unknown | Promise<unknown>;
}

export interface FakeMcpClientOptions extends ToolMappingOptions {
  name?: string;
  tools?: readonly FakeMcpTool[];
}

export interface FakeMcpClient extends McpClient {
  /** Every call made through the fake, in order, with its input. */
  readonly calls: { name: string; input: unknown }[];
  /** The next remote call throws this error (a dropped connection, a tool failure, anything). */
  failNext(error: Error): void;
}

/** Deterministic in-memory MCP client: exposes raw-like tools as `ToolDefinition`s and records every call. */
export function createFakeMcpClient(options: FakeMcpClientOptions = {}): FakeMcpClient {
  const name = options.name ?? "fake-mcp";
  checkMappingOptions(options, `mcp client("${name}")`);
  const calls: { name: string; input: unknown }[] = [];
  const failures: Error[] = [];
  const handlers = new Map<string, (input: unknown) => unknown | Promise<unknown>>();
  const raws = new Map<string, McpTool>();
  for (const tool of options.tools ?? []) {
    if (raws.has(tool.name))
      throw new McpClientError(
        "configuration",
        `mcp client("${name}"): fake tool "${tool.name}" is declared twice`,
      );
    const raw = normalizeRemoteTool(
      {
        name: tool.name,
        description: tool.description ?? tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        inputSchema: tool.inputSchema ?? { type: "object", additionalProperties: false },
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
        ...(tool.annotations ? { annotations: tool.annotations } : {}),
      },
      `mcp client("${name}")`,
    );
    raws.set(raw.name, raw);
    if (tool.handler) handlers.set(raw.name, tool.handler);
  }
  const allow = options.allow ? new Set(options.allow) : undefined;
  if (options.allow) {
    const missing = options.allow.filter((toolName) => !raws.has(toolName));
    if (missing.length > 0)
      throw new McpClientError(
        "configuration",
        `mcp client("${name}"): allow names tool(s) the fake does not declare: ${missing.map((entry) => `"${entry}"`).join(", ")}`,
      );
  }
  async function invoke(raw: McpTool, input: unknown): Promise<unknown> {
    calls.push({ name: raw.name, input });
    const failure = failures.shift();
    if (failure) throw failure;
    const handler = handlers.get(raw.name);
    return handler ? await handler(input) : { text: `${raw.name} ok` };
  }
  const definitions: ToolDefinition[] = [];
  const localNames = new Map<string, string>();
  for (const raw of raws.values()) {
    if (allow && !allow.has(raw.name)) continue;
    const definition = toolDefinitionOf(
      raw,
      options,
      async (input) => invoke(raw, input),
      `mcp client("${name}")`,
    );
    const existing = localNames.get(definition.name);
    if (existing !== undefined)
      throw new McpClientError(
        "configuration",
        `mcp client("${name}"): remote tools "${existing}" and "${raw.name}" both map to "${definition.name}"; use prefix or rename`,
      );
    localNames.set(definition.name, raw.name);
    definitions.push(definition);
  }
  return {
    name,
    calls,
    failNext(error) {
      failures.push(error);
    },
    async tools() {
      return definitions;
    },
    async callTool(toolName, input = {}) {
      if (allow && !allow.has(toolName))
        throw new McpClientError(
          "configuration",
          `mcp client("${name}"): tool "${toolName}" is not in allow`,
        );
      const raw = raws.get(toolName);
      if (!raw)
        throw new McpClientError(
          "not_found",
          `mcp client("${name}"): tool "${toolName}" is not declared by the fake`,
        );
      return invoke(raw, input);
    },
  };
}

export function createMcpTestClient(
  send: (request: Request) => Promise<Response>,
  options: { url: string; token?: string; clientInfo?: McpClientInfo },
): McpTestClient {
  let nextId = 1;
  const call: McpTestClient["call"] = async (method, params = {}, headers = {}) => {
    const body = {
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: {
        ...params,
        _meta: {
          [META_VERSION]: MODERN_VERSION,
          ...(options.clientInfo ? { [META_CLIENT_INFO]: options.clientInfo } : {}),
        },
      },
    };
    const response = await send(
      new Request(options.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": MODERN_VERSION,
          "mcp-method": method,
          ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  };
  return {
    call,
    async tool(name, args = {}) {
      const { body } = await call("tools/call", { name, arguments: args });
      if (body?.error) throw new Error(`${body.error.code}: ${body.error.message}`);
      return body.result;
    },
  };
}
