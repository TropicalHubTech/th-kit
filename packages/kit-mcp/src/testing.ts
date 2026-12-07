import { META_VERSION, MODERN_VERSION } from "./protocol.ts";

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

export function createMcpTestClient(
  send: (request: Request) => Promise<Response>,
  options: { url: string; token?: string },
): McpTestClient {
  let nextId = 1;
  const call: McpTestClient["call"] = async (method, params = {}, headers = {}) => {
    const body = {
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: { ...params, _meta: { [META_VERSION]: MODERN_VERSION } },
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
