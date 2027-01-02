import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnthropicUsage } from "./anthropic.ts";
import {
  createToolSession,
  TOOL_RESULT_CEILING_CHARS,
  tokensOfAnswers,
  toolArguments,
  toolEnvironment,
} from "./claude-tools.ts";
import { isInstant, limitFieldsOf, type LimitFields } from "./limit.ts";
import {
  AiProviderError,
  MAYBE_CHARGED,
  ToolLimitError,
  type AiProvider,
  type CallOptions,
  type CompletionRequest,
  type CompletionResult,
} from "./types.ts";

// A Claude subscription as a provider, served by the official `claude` binary, unchanged, in non-interactive mode with the token
// its owner made with `claude setup-token`. This file never reads where Claude Code keeps a login, never redoes OAuth and never
// calls the API itself. The child gets an empty configuration directory, an empty working directory, a fixed environment (nothing
// inherited), no built-in tools, no settings, skills, MCP or memory of this machine, and the token only in its environment, never
// in an argument. The only tools it can be given are the host's own (`claude-tools.ts`). What the organization of the token
// manages still applies and can run code (hooks, tools): the provider refuses to run where a machine policy exists. Whether a
// subscription may serve a given product is the owner's call, not this file's.

/** Where an administrator's policy lives (Linux, macOS). The binary applies it whatever the flags say. */
const MANAGED_SETTINGS_DIRECTORIES = [
  "/etc/claude-code",
  "/Library/Application Support/ClaudeCode",
];
/** A structured answer takes one turn to call the output tool and one to close; one more in case the shape was wrong. */
const MAX_TURNS = "3";

export interface ClaudeUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

/** A run with tools is a run of an agent, which reads, edits and waits for tests. */
const TOOL_RUN_TIMEOUT_MS = 600_000;

/** One line of the binary's `stream-json` output, as far as this provider reads it. */
export interface ClaudeOutputLine {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  /** What the run used of each model. */
  modelUsage?: Record<string, ClaudeUsage>;
  usage?: { cache_creation?: { ephemeral_1h_input_tokens?: number } };
  api_error?: string;
  api_error_status?: number | null;
  error?: string;
  rate_limit_info?: {
    status?: string;
    resetsAt?: number;
    rateLimitType?: string;
    overageStatus?: string;
    isUsingOverage?: boolean;
    errorCode?: string;
  };
  message?: { id?: string; model?: string; usage?: AnthropicUsage };
  /** What the run opened with (`system` / `init`). */
  tools?: string[];
  mcp_servers?: { name?: string }[];
  /** A `control_request`: the program asks the host something (a message for its tools). */
  request_id?: string;
  request?: {
    subtype?: string;
    server_name?: string;
    message?: {
      method?: string;
      id?: unknown;
      params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown };
    };
  };
  /** Set on what a subagent of the run said: never the answer. */
  parent_tool_use_id?: string | null;
  event?: {
    type?: string;
    index?: number;
    message?: { model?: string; usage?: AnthropicUsage };
    content_block?: { type?: string; name?: string };
    delta?: { type?: string; stop_reason?: string; partial_json?: string; text?: string };
    usage?: AnthropicUsage;
  };
}

/** One answer of the run, as it was written. */
export interface ClaudeAnswer {
  model: string;
  usage: AnthropicUsage;
  hasToolUse: boolean;
}

/** What a finished run left, for `settle` to turn into a result. */
export interface ClaudeRun {
  lines: ClaudeOutputLine[];
  /** One entry for each answer the run started, in order. */
  answers: ClaudeAnswer[];
  /** The run was stopped at the first answer that ended at the output limit before calling the output tool. */
  isCut: boolean;
}

/**
 * Why no answer came: `not_ready` (no binary, a machine policy, tools with nobody to run them, the program would not start, or it
 * would not open with the host's tools only: nothing ran, so nothing was charged), `deadline` (the limit of the call) or
 * `aborted` (the caller cut it off). The code is `unavailable` for the first and `timeout` for the others.
 */
export class ClaudeSubscriptionError extends AiProviderError {
  constructor(
    readonly reason: "not_ready" | "deadline" | "aborted",
    message: string,
  ) {
    super(reason === "not_ready" ? "unavailable" : "timeout", message);
    this.name = "ClaudeSubscriptionError";
  }
}

export interface ClaudeSubscriptionOptions {
  /** The token of `claude setup-token`. */
  token: string;
  /** Used when the admin chose no model. There is no built-in default: the choice is yours. */
  defaultModel: string;
  /** The `claude` binary: a path or a name in PATH. Default `claude`. */
  binaryPath?: string | undefined;
  /** The whole call, the binary's start included. Default 120 s. */
  timeoutMs?: number | undefined;
  /** The whole run of a request with tools, which takes the place of `timeoutMs` there. Default 10 min. */
  toolRunTimeoutMs?: number | undefined;
  /** Where the throwaway directory of a call is made. Default the system's. */
  temporaryRoot?: string | undefined;
  /** Where machine policy is looked for. Default the places the binary reads it from. */
  managedSettingsDirectories?: readonly string[] | undefined;
  /** Name of the throwaway directory of a call, before its random part. Default `kit-claude-`. */
  directoryPrefix?: string | undefined;
  /** The effort level for this request (`--effort`); none when absent or null. */
  effort?: ((request: CompletionRequest) => string | null | undefined) | undefined;
  /**
   * The thinking budget for this request. A model with no effort level gets thinking turned on by the binary with the whole
   * output limit as its budget: say a smaller one here, or null to leave it as it is.
   */
  thinkingBudget?: ((request: CompletionRequest) => number | null | undefined) | undefined;
  /** Whether the model that served an answer is the one asked for. Default: the same name, whatever window the program adds. */
  isSameModel?: ((served: string, asked: string) => boolean) | undefined;
  /**
   * Further variables for the child, for what the binary reads from its environment (how long it keeps a prompt in the cache, for
   * one). The fixed ones below, the token and the isolation of the directory among them, are never replaced by these.
   */
  environment?: ((request: CompletionRequest) => Record<string, string>) | undefined;
  /** What is written to the binary. Default the prompt as plain text; `isStreamJson` sends a `stream-json` user message (images). */
  input?: ((request: CompletionRequest) => { text: string; isStreamJson?: boolean }) | undefined;
  /**
   * Turns a finished run into the result; throw `AiProviderError` for a run that failed. Default: the answer of the run and its
   * tokens, and a run that failed or stopped at the output limit as an `AiProviderError`.
   */
  settle?: ((run: ClaudeRun, request: CompletionRequest) => CompletionResult) | undefined;
}

function childEnvironment(
  options: ClaudeSubscriptionOptions,
  directory: string,
  request: CompletionRequest,
): Record<string, string> {
  const budget = options.thinkingBudget?.(request) ?? null;
  return {
    ...options.environment?.(request),
    CLAUDE_CODE_OAUTH_TOKEN: options.token,
    HOME: join(directory, "home"),
    CLAUDE_CONFIG_DIR: join(directory, "config"),
    TMPDIR: join(directory, "tmp"),
    PATH: "/usr/bin:/bin",
    // Reset times are reported in this zone.
    TZ: "UTC",
    LANG: "C.UTF-8",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    // The text comes from the client: an `@path` in it would attach that file to the request, with no tool call to stop.
    CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    // A limit or an overload goes to the next connection at once instead of being retried here.
    CLAUDE_CODE_MAX_RETRIES: "0",
    CLAUDE_CODE_MAX_TURNS: MAX_TURNS,
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.maxOutputTokens),
    ...(budget === null ? {} : { MAX_THINKING_TOKENS: String(budget) }),
  };
}

const withoutDialect = (schema: CompletionRequest["schema"]) => {
  const { $schema: _dialect, ...rest } = schema;
  return rest;
};

/**
 * What the model is told when its answer is watched: the output tool of `--json-schema` often reaches the API in one burst near
 * the end (measured with the real subscription: in most runs), so a watched call writes its JSON as plain text instead (which
 * streams as it is written in every run measured), with the shape in the prompt. Whatever it writes is read and checked by the
 * caller all the same.
 */
function promptFor(request: CompletionRequest, isWatched: boolean, hasTools: boolean): string {
  if (!isWatched) return request.system;
  const reply = hasTools ? "Once you need no more tools, reply" : "Reply";
  return `${request.system}\n${reply} with a single JSON object and nothing else, matching this JSON Schema:\n${JSON.stringify(withoutDialect(request.schema))}`;
}

function argumentsFor(
  request: CompletionRequest,
  systemPromptFile: string,
  isWatched: boolean,
  effort: string | null | undefined,
  isStreamJson: boolean,
  tools: CompletionRequest["tools"],
): string[] {
  return [
    "-p",
    "--safe-mode",
    "--restricted",
    "--setting-sources",
    "",
    "--tools",
    "",
    // With the host's tools every other is still refused: none is configured, and `dontAsk` denies what is not allowed.
    ...(tools ? toolArguments(tools) : ["--disallowedTools", "mcp__*"]),
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-chrome",
    "--no-session-persistence",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--model",
    request.model,
    // Never `--fallback-model`: nothing switches models without saying.
    ...(effort ? ["--effort", effort] : []),
    "--system-prompt-file",
    systemPromptFile,
    ...(isWatched ? [] : ["--json-schema", JSON.stringify(withoutDialect(request.schema))]),
    ...(isStreamJson ? ["--input-format", "stream-json"] : []),
    "--output-format",
    "stream-json",
    "--verbose",
    // The stop of each answer is seen as it happens.
    "--include-partial-messages",
  ];
}

const promptOf = (request: CompletionRequest): string =>
  request.messages.length === 1
    ? (request.messages[0]?.content ?? "")
    : request.messages.map((message) => `${message.role}: ${message.content}`).join("\n\n");

function parseLines(output: string): ClaudeOutputLine[] {
  return output.split("\n").flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line);
      return typeof value === "object" && value !== null ? [value as ClaudeOutputLine] : [];
    } catch {
      return [];
    }
  });
}

/** A model as the program names it: it may add the size of the context window (`claude-opus-5[1m]`). */
export const withoutWindow = (model: string): string => model.replace(/\[[^\]]*\]$/, "");

/** An alias of the program (`opus`, `sonnet`) instead of a model id: the program says which model it means. */
const isAlias = (model: string): boolean => /^[a-z]+$/.test(withoutWindow(model));

/** Whether the model that served is the one asked for: the same id, or one of the family an alias names. */
function isAnswerOf(served: string, asked: string): boolean {
  const name = withoutWindow(asked);
  // The two aliases that name no family.
  if (name === "default" || name === "best") return true;
  return isAlias(asked)
    ? withoutWindow(served).split("-").includes(name)
    : withoutWindow(served) === name;
}

interface WrittenBlock {
  isAnswer: boolean;
  isTool: boolean;
  text: string;
}

/**
 * A child that died leaves a closed pipe, and a write that had to wait rejects: how the run ended is read from its output. The
 * host process dies on a rejection nobody handles.
 */
const ignoreClosedPipe = (sent: unknown): void => void Promise.resolve(sent).catch(() => {});

/** No line of the program comes near this: past it the run is stopped instead of held in memory. */
const MAX_LINE_CHARS = 16 * 1024 * 1024;

/**
 * Follows the answers as they are written. One that stops at the output limit before calling the output tool gave nothing, and
 * the binary would only ask the same again, at the same level and limit, three more times: the run is stopped at the first.
 * Whoever listens (`onText`) is told all the text of the answer being written each time it grows: the structured answer is what
 * the model writes into the output tool, so that is its text; a new attempt starts over and takes the old one back.
 */
function createCutWatch(
  asked: string,
  isSameModel: (served: string, asked: string) => boolean,
  onText?: CallOptions["onText"],
  onLine?: (line: ClaudeOutputLine) => void,
) {
  const answers: ClaudeAnswer[] = [];
  const decoder = new TextDecoder();
  let pending = "";
  let isCut = false;
  let isOwn = true;
  // An answer that asks a tool of the host is a step on the way, not the answer.
  let isAsking = false;
  let blocks = new Map<number, WrittenBlock>();
  let told = "";
  const tell = (text: string) => {
    if (text === told) return;
    told = text;
    try {
      onText?.(text);
    } catch {
      // Whoever listens never breaks the run that is read.
    }
  };
  return {
    answers,
    isEndless: () => pending.length > MAX_LINE_CHARS,
    read(chunk: Uint8Array): boolean {
      const text = decoder.decode(chunk, { stream: true });
      // A long line is only appended to: splitting it again at each chunk would cost its square.
      if (!text.includes("\n")) {
        pending += text;
        return isCut;
      }
      const lines = (pending + text).split("\n");
      pending = lines.pop() ?? "";
      for (const line of parseLines(lines.join("\n"))) {
        onLine?.(line);
        const { type, event, parent_tool_use_id: parent } = line;
        if (type !== "stream_event" || !event || parent) continue;
        if (event.type === "message_start") {
          answers.push({
            model: event.message?.model ?? "",
            usage: { ...event.message?.usage },
            hasToolUse: false,
          });
          // Words of another model than the one asked for are not used, so they are not shown either.
          isOwn = !event.message?.model || isSameModel(event.message.model, asked);
          blocks = new Map();
          isAsking = false;
          tell("");
        }
        const current = answers.at(-1);
        if (!current) continue;
        if (event.type === "content_block_start" && event.content_block?.type === "tool_use")
          current.hasToolUse = true;
        if (
          event.type === "content_block_start" &&
          event.content_block?.type === "tool_use" &&
          event.content_block.name?.startsWith("mcp__")
        ) {
          isAsking = true;
          blocks = new Map();
          tell("");
        }
        if (event.type === "content_block_start" && event.index !== undefined && !isAsking)
          blocks.set(event.index, {
            isAnswer:
              event.content_block?.type === "tool_use" || event.content_block?.type === "text",
            isTool: event.content_block?.type === "tool_use",
            text: "",
          });
        if (event.type === "content_block_delta" && isOwn) {
          const block = event.index === undefined ? undefined : blocks.get(event.index);
          const { delta } = event;
          if (block?.isAnswer && delta)
            block.text +=
              delta.type === "input_json_delta" ? (delta.partial_json ?? "") : (delta.text ?? "");
          const written = [...blocks.values()].filter((entry) => entry.isAnswer);
          tell((written.findLast((entry) => entry.isTool) ?? written.at(-1))?.text ?? "");
        }
        if (event.type !== "message_delta") continue;
        current.usage = { ...current.usage, ...event.usage };
        if (event.delta?.stop_reason === "max_tokens" && !current.hasToolUse) isCut = true;
      }
      return isCut;
    },
  };
}

const AUTH_ERRORS = ["authentication_failed", "oauth_org_not_allowed", "account_on_hold"];

const tokensOf = (usage: ClaudeUsage[]) => ({
  inputTokens: usage.reduce(
    (total, entry) =>
      total +
      (entry.inputTokens ?? 0) +
      (entry.cacheReadInputTokens ?? 0) +
      (entry.cacheCreationInputTokens ?? 0),
    0,
  ),
  outputTokens: usage.reduce((total, entry) => total + (entry.outputTokens ?? 0), 0),
});

/**
 * A window rejected while paid extra usage serves what goes over it: the program raises no error there either. The window of
 * Fable only offers extra usage, which the person has to take up.
 */
function isServedByOverage(info: NonNullable<ClaudeOutputLine["rate_limit_info"]>): boolean {
  if (info.errorCode !== undefined || info.rateLimitType === "seven_day_overage_included")
    return false;
  if (info.overageStatus !== undefined) return info.overageStatus.startsWith("allowed");
  return info.isUsingOverage === true;
}

/**
 * That the subscription ran out, from the last limit the program says it rejected; undefined for any other failure, a passing
 * overload included. The window is a name of the program (`five_hour`): anything that does not look like one is left out.
 */
function limitOfRun(run: ClaudeRun, result?: ClaudeOutputLine): LimitFields | undefined {
  const rejected = run.lines.findLast(
    (line) => line.type === "rate_limit_event" && line.rate_limit_info?.status === "rejected",
  )?.rate_limit_info;
  const isStopped = result?.api_error === "usage_limit_reached";
  if (!isStopped && (!rejected || isServedByOverage(rejected))) return undefined;
  const retryAt = (rejected?.resetsAt ?? Number.NaN) * 1000;
  const window = rejected?.rateLimitType;
  return {
    isUsageLimit: true,
    ...(isInstant(retryAt) ? { retryAt } : {}),
    ...(window && /^\w{1,40}$/.test(window) ? { limitWindow: window } : {}),
  };
}

/** The run as a plain result: its answer and its tokens. A run that failed is an error with the code that says whether to repeat. */
function settleRun(run: ClaudeRun, request: CompletionRequest): CompletionResult {
  if (run.isCut)
    throw new AiProviderError(
      "invalid_response",
      "The model reached its output limit before answering.",
    );
  const result = run.lines.findLast((line) => line.type === "result");
  const limit = limitOfRun(run, result);
  if (!result) {
    // Without the opening line the run stopped before any call (a flag the installed version does not know, for instance).
    if (!run.lines.some((line) => line.type === "system" && line.subtype === "init"))
      throw new ClaudeSubscriptionError("not_ready", "The binary did not start a run.");
    throw Object.assign(
      new AiProviderError("invalid_response", "The subscription call ended without a result."),
      limit,
    );
  }
  if (result.is_error !== false || result.subtype !== "success") {
    const status = result.api_error_status ?? undefined;
    const error =
      run.lines.findLast((line) => line.type === "assistant" && line.error)?.error ?? "";
    if (AUTH_ERRORS.includes(error) || status === 401 || status === 403)
      throw new AiProviderError("refused", "The subscription was refused.");
    // What the run billed before it failed may be charged: nothing but the connection saying so proves it was not.
    const isRefused =
      limit !== undefined ||
      error === "rate_limit" ||
      error === "overloaded" ||
      status === 429 ||
      (status !== undefined && status >= 500);
    const billed = tokensOf(Object.values(result.modelUsage ?? {}));
    throw Object.assign(
      new AiProviderError(
        isRefused && billed.inputTokens + billed.outputTokens === 0
          ? "unavailable"
          : "invalid_response",
        "The subscription call failed.",
      ),
      limit,
    );
  }
  const usage = Object.values(result.modelUsage ?? {});
  const billed = usage.length === 0 ? null : tokensOf(usage);
  return {
    content:
      result.structured_output === undefined || result.structured_output === null
        ? (result.result ?? "")
        : JSON.stringify(result.structured_output),
    // An alias is answered by the model it meant then: that one is said.
    model: isAlias(request.model)
      ? (run.answers.findLast((answer) => isAnswerOf(answer.model, request.model))?.model ??
        request.model)
      : request.model,
    inputTokens: billed?.inputTokens ?? null,
    outputTokens: billed?.outputTokens ?? null,
  };
}

/**
 * The child must not outlive a host that was killed: it would go on, and be paid for. The shell waits for the end of a pipe only
 * this process holds, which the system closes however the process ends, then kills the child and removes its directory.
 */
const killWithHost = (pid: number, directory: string) =>
  Bun.spawn(
    ["/bin/sh", "-c", 'read -r _; kill -9 "$1"; rm -rf "${2:?}"', "sh", String(pid), directory],
    { env: { PATH: "/usr/bin:/bin" }, stdin: "pipe", stdout: "ignore", stderr: "ignore" },
  );

/** What a run used: its last line says it, and a run cut before that has what each answer reported. */
function spentBy(output: string, answers: readonly ClaudeAnswer[]) {
  const total = Object.values(
    parseLines(output).findLast((line) => line.type === "result")?.modelUsage ?? {},
  );
  const tokens = total.length > 0 ? tokensOf(total) : tokensOfAnswers(answers);
  return tokens.inputTokens + tokens.outputTokens > 0
    ? { ...tokens, steps: answers.length }
    : undefined;
}

/**
 * A Claude subscription as a provider. A request with tools needs `CallOptions.toolHost`, which `runToolLoop` gives: the binary
 * then runs its own loop and asks the host for each tool; without it the request is refused (`not_ready`). With `onText` the
 * answer streams as it is written. Needs Bun (`Bun.spawn`); the fake binary for tests is `createFakeClaude`.
 */
export function createClaudeSubscriptionProvider(options: ClaudeSubscriptionOptions): AiProvider {
  const settle = options.settle ?? settleRun;
  const isSameModel = options.isSameModel ?? isAnswerOf;
  return {
    defaultModel: options.defaultModel,
    isCovered: true,
    async complete(request, call: CallOptions = {}) {
      const tools = request.tools?.length ? request.tools : undefined;
      // A run gets earlier messages as text: tools that already ran would be asked for, and run, again.
      const isContinuation = request.messages.some(
        (message) => message.role === "tool" || Boolean(message.toolCalls?.length),
      );
      const host = tools && !isContinuation ? call.toolHost : undefined;
      if (tools && !host)
        throw new ClaudeSubscriptionError(
          "not_ready",
          "The binary runs tools only from the start of a runToolLoop that has no tool waiting for approval, no beforeModel middleware and no earlier tool call in its messages.",
        );
      if (host && host.maxToolResultChars > TOOL_RESULT_CEILING_CHARS)
        throw new ClaudeSubscriptionError(
          "not_ready",
          `The binary keeps at most ${TOOL_RESULT_CEILING_CHARS} characters of a tool result.`,
        );
      const binary = Bun.which(options.binaryPath ?? "claude");
      if (!binary)
        throw new ClaudeSubscriptionError("not_ready", "The claude binary was not found.");
      // A machine policy can bring hooks and tools into the run that nothing here can switch off.
      const policies = options.managedSettingsDirectories ?? MANAGED_SETTINGS_DIRECTORIES;
      if (policies.some((path) => existsSync(path)))
        throw new ClaudeSubscriptionError("not_ready", "A machine policy is set for the binary.");
      const directory = await mkdtemp(
        join(options.temporaryRoot ?? tmpdir(), options.directoryPrefix ?? "kit-claude-"),
      );
      const deadline = AbortSignal.timeout(
        host ? (options.toolRunTimeoutMs ?? TOOL_RUN_TIMEOUT_MS) : (options.timeoutMs ?? 120_000),
      );
      const signal = AbortSignal.any([deadline, ...(call.signal ? [call.signal] : [])]);
      const chunks: Uint8Array[] = [];
      const output = () => Buffer.concat(chunks).toString("utf8");
      let session: ReturnType<typeof createToolSession> | undefined;
      let running: { kill(signal: "SIGKILL"): void } | undefined;
      let orphanGuard: ReturnType<typeof killWithHost> | undefined;
      let answers: ClaudeAnswer[] = [];
      try {
        for (const name of ["home", "config", "tmp", "work"])
          await mkdir(join(directory, name), { mode: 0o700 });
        const systemPromptFile = join(directory, "system-prompt.txt");
        const isWatched = call.onText !== undefined;
        await Bun.write(systemPromptFile, promptFor(request, isWatched, host !== undefined), {
          mode: 0o600,
        });
        signal.throwIfAborted();
        const input = options.input?.(request) ?? { text: promptOf(request) };
        const child = Bun.spawn(
          [
            binary,
            ...argumentsFor(
              request,
              systemPromptFile,
              isWatched,
              options.effort?.(request),
              host !== undefined || input.isStreamJson === true,
              tools,
            ),
          ],
          {
            cwd: join(directory, "work"),
            env: {
              ...childEnvironment(options, directory, request),
              ...(host ? toolEnvironment(host) : {}),
            },
            // With tools the host answers on it while the run goes.
            stdin: host ? "pipe" : new TextEncoder().encode(input.text),
            stdout: "pipe",
            // Never read: it could quote the request.
            stderr: "ignore",
          },
        );
        running = child;
        if (host) orphanGuard = killWithHost(child.pid, directory);
        const reader = child.stdout.getReader();
        // Also stops waiting for a pipe that a process left behind by the child still holds open.
        const stop = () => {
          session?.close();
          child.kill("SIGKILL");
          void reader.cancel();
        };
        signal.addEventListener("abort", stop, { once: true });
        const watch = createCutWatch(request.model, isSameModel, call.onText, (line) =>
          session?.read(line),
        );
        answers = watch.answers;
        const sink = typeof child.stdin === "object" ? child.stdin : undefined;
        if (host && tools && sink) {
          session = createToolSession({
            specs: tools,
            host,
            answers,
            signal,
            write: (text) => {
              ignoreClosedPipe(sink.write(text));
              ignoreClosedPipe(sink.flush());
            },
            closeInput: () => ignoreClosedPipe(sink.end()),
            kill: stop,
          });
          session.open(input.text, input.isStreamJson === true);
          void child.exited.then(() => session?.close());
        }
        let isCut = false;
        const drained = (async () => {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            chunks.push(value);
            isCut = watch.read(value);
            if (isCut || watch.isEndless()) return stop();
          }
        })();
        try {
          await Promise.all([child.exited, drained]);
          await session?.settled();
          signal.throwIfAborted();
        } finally {
          signal.removeEventListener("abort", stop);
        }
        const ended = session?.failure();
        if (ended instanceof ToolLimitError) throw ended;
        if (ended)
          throw new ClaudeSubscriptionError(
            "not_ready",
            "The binary did not run with the host's tools only.",
          );
        if (watch.isEndless())
          throw new AiProviderError("invalid_response", "The binary wrote a line without end.");
        const result = settle({ lines: parseLines(output()), answers, isCut }, request);
        if (!session) return result;
        if (!session.isChecked())
          throw new ClaudeSubscriptionError(
            "not_ready",
            "The binary did not show the tools it ran with.",
          );
        return { ...result, steps: Math.max(answers.length, 1) };
      } catch (error) {
        let failure: AiProviderError;
        if (signal.aborted)
          failure = new ClaudeSubscriptionError(
            deadline.aborted && !call.signal?.aborted ? "deadline" : "aborted",
            "The subscription call was cut off.",
          );
        else if (error instanceof AiProviderError) failure = error;
        // The program could not even be started.
        else
          failure = new ClaudeSubscriptionError("not_ready", "The claude binary could not be run.");
        if (session) {
          // After a tool ran, a code that lets another connection try would run it again.
          if (session.calls() > 0 && !MAYBE_CHARGED.includes(failure.code))
            failure = Object.assign(
              new AiProviderError("invalid_response", failure.message, { cause: failure }),
              limitFieldsOf(failure),
            );
          const spent = spentBy(output(), answers);
          if (spent) failure.spent = spent;
        } else {
          const spent = spentBy(output(), answers);
          // A run that billed took at least one model call, even when its answers were not seen.
          if (spent) failure.spent ??= { ...spent, steps: Math.max(spent.steps, 1) };
        }
        throw failure;
      } finally {
        running?.kill("SIGKILL");
        // No tool of this run is still running once the call is over.
        await session?.settled();
        orphanGuard?.kill("SIGKILL");
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}
