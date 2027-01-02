// The fake of `createClaudeSubscriptionProvider`: a stand-in for the `claude` binary (a shell script that records how it was run
// and writes a scripted output). With tools it also asks the host for them, as the binary does: over its own stdin and stdout.
// No test needs the real binary.
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSpec } from "@tropicalhub/kit-tools";

export interface FakeRun {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  systemPrompt: string;
  configEntries: string[];
  workEntries: string[];
  /** The process of the run. */
  pid: number;
  /** What the host answered to each `fakeToolCall`, in order. */
  toolResults: { content: string; isError: boolean }[];
  /** What the host listed as its tools, when the run had any. */
  toolList: ToolSpec[];
}

/** One answer of the model that asks for a tool of the host, and the wait for what it returns. */
export interface FakeToolCall {
  type: "fake_tool_call";
  name: string;
  input: unknown;
  /** Tokens of that answer. Default 10 in, 5 out. */
  usage: { input_tokens: number; output_tokens: number };
}

export const fakeToolCall = (
  name: string,
  input: unknown,
  usage = { input_tokens: 10, output_tokens: 5 },
): FakeToolCall => ({ type: "fake_tool_call", name, input, usage });

export interface FakeClaudeScript {
  /**
   * Output lines; anything that is not text is written as JSON. In a run with tools `openingLine` lists them, and a
   * `fakeToolCall` is an answer that asks for one.
   */
  lines: unknown[];
  exitCode?: number;
  /** Never ends on its own. */
  hangs?: boolean;
  /** The lines from this one on are written only once `release()` is called: the run is seen half way. */
  holdsFromLine?: number;
}

export interface FakeClaude {
  binaryPath: string;
  /** How the last run was started, or null when it never ran. */
  lastRun(): Promise<FakeRun | null>;
  /** Lets a run held with `holdsFromLine` write the rest. */
  release(): Promise<void>;
  remove(): Promise<void>;
}

const isToolCall = (line: unknown): line is FakeToolCall =>
  typeof line === "object" && line !== null && (line as FakeToolCall).type === "fake_tool_call";

const asText = (line: unknown) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`;

/** A message of the program to the host's tools. */
const toolMessage = (requestId: string, message: Record<string, unknown>) => ({
  type: "control_request",
  request_id: requestId,
  request: {
    subtype: "mcp_message",
    server_name: "kit",
    message: { jsonrpc: "2.0", ...message },
  },
});

/** The lines of one answer that asks for a tool, as the binary writes them before it asks. */
function toolAnswer(call: FakeToolCall, index: number) {
  const event = (value: Record<string, unknown>) => ({
    type: "stream_event",
    parent_tool_use_id: null,
    event: value,
  });
  return [
    event({
      type: "message_start",
      message: {
        model: "claude-sonnet-5-6",
        usage: { input_tokens: call.usage.input_tokens, output_tokens: 0 },
      },
    }),
    event({
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", name: `mcp__kit__${call.name}` },
    }),
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) },
    }),
    event({
      type: "message_delta",
      delta: { stop_reason: "tool_use" },
      usage: { output_tokens: call.usage.output_tokens },
    }),
    toolMessage(`fake_call_${index}`, {
      id: index + 2,
      method: "tools/call",
      params: { name: call.name, arguments: call.input },
    }),
  ];
}

export async function createFakeClaude(script: FakeClaudeScript): Promise<FakeClaude> {
  const directory = await mkdtemp(join(tmpdir(), "fake-claude-"));
  const binaryPath = join(directory, "claude");
  const at = (name: string) => join(directory, name);
  const write = (name: string, lines: unknown[]) => Bun.write(at(name), lines.map(asText).join(""));
  const holdsAt = script.holdsFromLine ?? script.lines.length;
  const commands: string[] = [];
  let pending: unknown[] = [];
  let parts = 0;
  const flush = async () => {
    if (pending.length === 0) return;
    await write(`part${parts}`, pending);
    commands.push(`cat "$record/part${parts++}"`);
    pending = [];
  };
  let calls = 0;
  const waits = "IFS= read -r reply; printf '%s\\n' \"$reply\"";
  for (const [index, line] of script.lines.entries()) {
    if (index === holdsAt) {
      await flush();
      commands.push('until [ -e "$record/release" ]; do sleep 0.02; done');
    }
    if (isToolCall(line)) {
      pending.push(...toolAnswer(line, calls++));
      await flush();
      commands.push(`${waits} >> "$record/results"`);
    } else if (line === openingLine) {
      await flush();
      await write(`part${parts}`, [line]);
      commands.push(`if [ -n "$allowed" ]; then opening; else cat "$record/part${parts}"; fi`);
      parts++;
    } else pending.push(line);
  }
  await flush();
  await write("hello", [
    toolMessage("fake_hello", {
      id: 0,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    }),
  ]);
  await write("listing", [toolMessage("fake_list", { id: 1, method: "tools/list" })]);
  await Bun.write(
    binaryPath,
    [
      "#!/bin/sh",
      `record='${directory}'`,
      'cat /proc/$$/environ > "$record/env"',
      'printf \'%s\\0\' "$@" > "$record/argv"',
      'echo $$ > "$record/pid"',
      'pwd > "$record/cwd"',
      'ls -A "$CLAUDE_CONFIG_DIR" > "$record/config"',
      'ls -A . > "$record/work"',
      "previous=",
      "allowed=",
      'for argument in "$@"; do',
      '  if [ "$previous" = "--system-prompt-file" ]; then cat "$argument" > "$record/system-prompt"; fi',
      '  if [ "$previous" = "--allowedTools" ]; then allowed="$argument"; fi',
      '  previous="$argument"',
      "done",
      "opening() {",
      "  names=$(printf '%s' \"$allowed\" | sed 's/,/\",\"/g')",
      '  printf \'{"type":"system","subtype":"init","tools":["StructuredOutput","%s"],"mcp_servers":[{"name":"kit","status":"connected"}]}\\n\' "$names"',
      "}",
      'if [ -n "$allowed" ]; then',
      // The request to start, and the first message.
      `  { ${waits}; ${waits}; } > "$record/received"`,
      '  sed -n 2p "$record/received" > "$record/stdin"',
      `  cat "$record/hello"; IFS= read -r reply`,
      `  cat "$record/listing"; ${waits} > "$record/tools"`,
      "else",
      '  cat > "$record/stdin"',
      "fi",
      ...commands,
      script.hangs ? "exec sleep 60" : `exit ${script.exitCode ?? 0}`,
      "",
    ].join("\n"),
  );
  await chmod(binaryPath, 0o700);
  const text = async (name: string) => {
    const file = Bun.file(at(name));
    return (await file.exists()) ? file.text() : "";
  };
  const items = (value: string, separator: string) => value.split(separator).filter(Boolean);
  const answered = async (name: string) =>
    items(await text(name), "\n").map((line) => JSON.parse(line).response.response.mcp_response);
  return {
    binaryPath,
    async lastRun() {
      if (!(await readdir(directory)).includes("stdin")) return null;
      return {
        argv: (await text("argv")).split("\0").slice(0, -1),
        env: Object.fromEntries(
          items(await text("env"), "\0").map((entry) => {
            const cut = entry.indexOf("=");
            return [entry.slice(0, cut), entry.slice(cut + 1)];
          }),
        ),
        cwd: (await text("cwd")).trim(),
        stdin: await text("stdin"),
        systemPrompt: await text("system-prompt"),
        configEntries: items(await text("config"), "\n"),
        workEntries: items(await text("work"), "\n"),
        pid: Number(await text("pid")),
        toolResults: (await answered("results")).map(({ result, error }) => ({
          content: result?.content[0].text ?? error.message,
          isError: result ? result.isError === true : true,
        })),
        toolList: (await answered("tools"))[0]?.result.tools ?? [],
      };
    },
    async release() {
      await Bun.write(at("release"), "");
    },
    remove: () => rm(directory, { recursive: true, force: true }),
  };
}

export const openingLine = { type: "system", subtype: "init" };

/** The last line of a run that answered, as the binary writes it. */
export function successLine(output: unknown, usage: Record<string, number> = {}) {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    result: JSON.stringify(output),
    structured_output: output,
    modelUsage: {
      "claude-sonnet-5-6": {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadInputTokens: 3,
        cacheCreationInputTokens: 7,
        ...usage,
      },
    },
  };
}

export interface FailedRunShape {
  /** The `error` of the last assistant message. */
  error?: string;
  status?: number | null;
  apiError?: string;
  subtype?: string;
  rateLimit?: { status: string; resetsAt?: number; rateLimitType?: string };
}

/** The lines of a run that failed, in the shape the binary writes them (the `subtype` stays `success` on API errors). */
export function failureLines(shape: FailedRunShape): unknown[] {
  return [
    openingLine,
    ...(shape.rateLimit ? [{ type: "rate_limit_event", rate_limit_info: shape.rateLimit }] : []),
    ...(shape.error ? [{ type: "assistant", error: shape.error }] : []),
    {
      type: "result",
      subtype: shape.subtype ?? "success",
      is_error: true,
      api_error_status: shape.status ?? null,
      ...(shape.apiError ? { api_error: shape.apiError } : {}),
      result: "text the adapter must not repeat",
    },
  ];
}
