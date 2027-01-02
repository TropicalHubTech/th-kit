import type { ToolSpec } from "@tropicalhub/kit-tools";
import type { ClaudeAnswer, ClaudeOutputLine } from "./claude-subscription.ts";
import { ToolLimitError, type ToolHost } from "./types.ts";

// The tools of the host in a run of the binary. They are an MCP server with no process and no socket: its messages travel on the
// child's own stdin and stdout, as the official Agent SDK does it (`--mcp-config` with a server of type `sdk`, then
// `mcp_message` control requests). Only that child can call them, and nothing is left listening.

const SERVER = "kit";
const qualified = (name: string) => `mcp__${SERVER}__${name}`;
/** Built-ins that stay whatever `--tools` says: the answer's own tool, and the one that only ends a conversation. */
const HARMLESS_TOOLS = ["StructuredOutput", "EndConversation"];

export const toolArguments = (specs: readonly ToolSpec[]): string[] => [
  "--mcp-config",
  JSON.stringify({ mcpServers: { [SERVER]: { type: "sdk", name: SERVER } } }),
  "--allowedTools",
  specs.map((spec) => qualified(spec.name)).join(","),
];

export const toolEnvironment = (host: ToolHost): Record<string, string> => ({
  // Every tool is in the first request, not behind a search of the program's.
  ENABLE_TOOL_SEARCH: "false",
  MCP_CONNECTION_NONBLOCKING: "0",
  // The one server `--strict-mcp-config` would still let in.
  CLAUDE_CODE_DISABLE_ARTIFACT: "1",
  // A backstop only: the limits are the host's. The two more are the answer's.
  CLAUDE_CODE_MAX_TURNS: String(host.maxSteps + 2),
});

const textLine = (text: string) =>
  `${JSON.stringify({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, session_id: "" })}\n`;

export interface ToolSessionInput {
  specs: readonly ToolSpec[];
  host: ToolHost;
  /** The answers of the run so far, as they are read. */
  answers: readonly ClaudeAnswer[];
  /** Writes to the child's stdin. */
  write(text: string): void;
  closeInput(): void;
  /** Ends the run at once. */
  kill(): void;
  signal: AbortSignal;
}

/** Tokens of every answer of a run, cached ones included. */
export const tokensOfAnswers = (answers: readonly ClaudeAnswer[]) => {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const { usage } of answers) {
    inputTokens +=
      (usage.input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0);
    outputTokens += usage.output_tokens ?? 0;
  }
  return { inputTokens, outputTokens };
};

export function createToolSession(input: ToolSessionInput) {
  const { specs, host, answers, signal } = input;
  const names = new Set(specs.map((spec) => spec.name));
  let isChecked = false;
  let isOver = false;
  let calls = 0;
  /** One tool at a time, as in the tool loop. */
  let queue: Promise<void> = Promise.resolve();
  let failure: Error | undefined;

  const end = (error: Error) => {
    failure ??= error;
    isOver = true;
    input.kill();
  };
  const send = (value: unknown) => input.write(`${JSON.stringify(value)}\n`);
  const respond = (requestId: string, response: Record<string, unknown>) =>
    send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: requestId,
        response: { mcp_response: { jsonrpc: "2.0", ...response } },
      },
    });

  const run = async (
    requestId: string,
    id: unknown,
    name: string,
    args: unknown,
    step: number,
  ): Promise<void> => {
    if (isOver || signal.aborted) return;
    const { inputTokens, outputTokens } = tokensOfAnswers(answers);
    if (step >= host.maxSteps) return end(new ToolLimitError("steps"));
    if (calls >= host.maxToolCalls) return end(new ToolLimitError("tool_calls"));
    if (host.maxTokens !== undefined && inputTokens + outputTokens >= host.maxTokens)
      return end(new ToolLimitError("tokens"));
    calls += 1;
    const { content, isError } = await host
      .run({ id: crypto.randomUUID(), name, input: args }, Math.max(step, 1))
      // A host that breaks its promise not to reject still answers the model.
      .catch(() => ({ content: "failed", isError: true }));
    if (isOver || signal.aborted) return;
    respond(requestId, {
      id,
      result: { content: [{ type: "text", text: content }], ...(isError ? { isError } : {}) },
    });
  };

  const readMessage = (requestId: string, message: NonNullable<ClaudeOutputLine["request"]>) => {
    const { method, id, params } = message.message ?? {};
    // A notification takes no answer, but the request that carried it does.
    if (id === undefined) return respond(requestId, { result: {} });
    if (method === "initialize")
      return respond(requestId, {
        id,
        result: {
          protocolVersion: params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER, version: "1" },
        },
      });
    if (method === "ping") return respond(requestId, { id, result: {} });
    if (method === "tools/list")
      return respond(requestId, {
        id,
        result: {
          tools: specs.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        },
      });
    const name = params?.name;
    if (method !== "tools/call" || typeof name !== "string" || !names.has(name))
      return respond(requestId, { id, error: { code: -32601, message: "Not found" } });
    // The same pipe carries the answers, so the count is that of the answer that asked.
    const step = answers.length;
    // Nothing runs before the run showed what it was started with.
    if (!isChecked) return end(new Error("a tool was asked for before the run opened"));
    queue = queue.then(() => run(requestId, id, name, params?.arguments ?? {}, step)).catch(end);
  };

  return {
    /** Sends what opens the run: the handshake and the request's messages, as `stream-json` lines. */
    open(text: string, isStreamJson: boolean) {
      send({
        type: "control_request",
        request_id: "kit_initialize",
        request: { subtype: "initialize", hooks: null },
      });
      input.write(isStreamJson ? text : textLine(text));
    },
    read(line: ClaudeOutputLine) {
      if (line.type === "system" && line.subtype === "init") {
        const offered = line.tools ?? [];
        const own = new Set(specs.map((spec) => qualified(spec.name)));
        // Fails closed: a tool or a server that is not the host's, or a host's tool that is missing, ends the run.
        if (
          offered.some((tool) => !own.has(tool) && !HARMLESS_TOOLS.includes(tool)) ||
          [...own].some((tool) => !offered.includes(tool)) ||
          (line.mcp_servers ?? []).some((server) => server.name !== SERVER)
        )
          return end(new Error("the run did not open with the host's tools only"));
        isChecked = true;
      }
      if (line.type === "result") input.closeInput();
      if (line.type !== "control_request" || !line.request_id) return;
      const { request } = line;
      if (request?.subtype === "mcp_message" && request.server_name === SERVER)
        return readMessage(line.request_id, request);
      send({
        type: "control_response",
        response: { subtype: "error", request_id: line.request_id, error: "Not supported" },
      });
    },
    /** Resolves when no tool is running. */
    settled: () => queue,
    /** Why the run was ended from here, if it was. */
    failure: () => failure,
    calls: () => calls,
  };
}
