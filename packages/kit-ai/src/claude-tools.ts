import type { ToolSpec } from "@tropicalhub/kit-tools";
import type { ClaudeAnswer, ClaudeOutputLine } from "./claude-subscription.ts";
import { ToolLimitError, type ToolHost } from "./types.ts";

// The tools of the host in a run of the binary. They are an MCP server with no process and no socket: its messages travel on the
// child's own stdin and stdout, as the official Agent SDK does it (`--mcp-config` with a server of type `sdk`, then
// `mcp_message` control requests). Only that child can call them, and nothing is left listening.

const SERVER = "kit";
const qualified = (name: string) => `mcp__${SERVER}__${name}`;
/** The most characters of one result the program keeps in the conversation: past it, it writes the result to a file. */
export const TOOL_RESULT_CEILING_CHARS = 500_000;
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
  /** Aborted once the run is over: nothing starts any more, and nobody will read what a running tool answers. */
  const over = new AbortController();
  let calls = 0;
  /** One tool at a time, as in the tool loop. */
  let queue: Promise<void> = Promise.resolve();
  let failure: Error | undefined;
  const taken = new Set<string>();
  /** The tool requests by id, so one the program gives up on is stopped. */
  const requests = new Map<string, AbortController>();
  /** Tools asked for by each answer. */
  const perAnswer = new Map<number, number>();

  const end = (error: Error) => {
    failure ??= error;
    over.abort();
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

  /** Whether what a request asked for is no longer wanted. */
  const isDropped = (cancel: AbortSignal) =>
    over.signal.aborted || signal.aborted || cancel.aborted;

  const answer = (requestId: string, id: unknown, text: string, isError: boolean) =>
    respond(requestId, {
      id,
      result: { content: [{ type: "text", text }], ...(isError ? { isError } : {}) },
    });

  const run = async (
    requestId: string,
    id: unknown,
    name: string,
    args: unknown,
    step: number,
    asked: number,
    cancel: AbortSignal,
  ): Promise<void> => {
    if (isDropped(cancel)) return;
    // The tool loop drops what is past this; here the model waits for an answer to each.
    if (asked > host.maxToolCallsPerStep)
      return answer(
        requestId,
        id,
        `Not run: at most ${host.maxToolCallsPerStep} tools in one answer.`,
        true,
      );
    const { inputTokens, outputTokens } = tokensOfAnswers(answers);
    if (step >= host.maxSteps) return end(new ToolLimitError("steps"));
    if (calls >= host.maxToolCalls) return end(new ToolLimitError("tool_calls"));
    if (host.maxTokens !== undefined && inputTokens + outputTokens >= host.maxTokens)
      return end(new ToolLimitError("tokens"));
    calls += 1;
    const { content, isError } = await host
      .run(
        { id: crypto.randomUUID(), name, input: args },
        Math.max(step, 1),
        // Told to stop on a cancel or when the program ends, and still waited for: the next one never starts beside it.
        { stop: AbortSignal.any([signal, cancel, over.signal]), abandon: signal },
      )
      // A host that breaks its promise not to reject still answers the model.
      .catch(() => ({ content: "failed", isError: true }));
    if (!isDropped(cancel)) answer(requestId, id, content, isError);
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
            // Without it the program moves a long result to a file that a run with no built-in tools cannot read.
            _meta: { "anthropic/maxResultSizeChars": host.maxToolResultChars },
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
    const asked = (perAnswer.get(step) ?? 0) + 1;
    perAnswer.set(step, asked);
    const cancel = new AbortController();
    requests.set(requestId, cancel);
    queue = queue
      .then(() => run(requestId, id, name, params?.arguments ?? {}, step, asked, cancel.signal))
      .catch(end);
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
      // The answer is written: what is still queued has nobody to answer.
      if (line.type === "result") {
        over.abort();
        input.closeInput();
      }
      if (!line.request_id) return;
      if (line.type === "control_cancel_request") return requests.get(line.request_id)?.abort();
      if (line.type !== "control_request" || taken.has(line.request_id)) return;
      taken.add(line.request_id);
      const { request } = line;
      if (request?.subtype === "mcp_message" && request.server_name === SERVER)
        return readMessage(line.request_id, request);
      send({
        type: "control_response",
        response: { subtype: "error", request_id: line.request_id, error: "Not supported" },
      });
    },
    /** The run is over: nothing queued starts any more, and a running tool is told to stop. */
    close: () => over.abort(),
    /** Whether the run showed it started with the host's tools only. */
    isChecked: () => isChecked,
    /** Resolves when no tool is waited for. */
    settled: () => queue,
    /** Why the run was ended from here, if it was. */
    failure: () => failure,
    calls: () => calls,
  };
}
