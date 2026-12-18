// The fake of `createClaudeSubscriptionProvider`: a stand-in for the `claude` binary (a shell script that records how it was run
// and writes a scripted output). No test needs the real binary.
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface FakeRun {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  systemPrompt: string;
  configEntries: string[];
  workEntries: string[];
}

export interface FakeClaudeScript {
  /** Output lines; anything that is not text is written as JSON. */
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

export async function createFakeClaude(script: FakeClaudeScript): Promise<FakeClaude> {
  const directory = await mkdtemp(join(tmpdir(), "fake-claude-"));
  const binaryPath = join(directory, "claude");
  const at = (name: string) => join(directory, name);
  const written = script.lines.map(
    (line) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`,
  );
  const holdsAt = script.holdsFromLine ?? written.length;
  await Bun.write(at("output"), written.slice(0, holdsAt).join(""));
  await Bun.write(at("rest"), written.slice(holdsAt).join(""));
  await Bun.write(
    binaryPath,
    [
      "#!/bin/sh",
      `record='${directory}'`,
      'cat /proc/$$/environ > "$record/env"',
      'printf \'%s\\0\' "$@" > "$record/argv"',
      'pwd > "$record/cwd"',
      'ls -A "$CLAUDE_CONFIG_DIR" > "$record/config"',
      'ls -A . > "$record/work"',
      "previous=",
      'for argument in "$@"; do',
      '  if [ "$previous" = "--system-prompt-file" ]; then cat "$argument" > "$record/system-prompt"; fi',
      '  previous="$argument"',
      "done",
      'cat > "$record/stdin"',
      'cat "$record/output"',
      'until [ -e "$record/release" ]; do if [ ! -s "$record/rest" ]; then break; fi; sleep 0.02; done',
      'cat "$record/rest"',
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
      "claude-sonnet-5-5": {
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
