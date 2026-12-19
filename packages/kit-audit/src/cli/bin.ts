#!/usr/bin/env node
import { spawn, execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { runCli } from "./cli.ts";
import { ensureUpToDate, type UpdateOutcome, type VersionInfo } from "./update.ts";

const run = promisify(execFile);
const manifest = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8"),
) as { name: string; version: string };
const argv = process.argv.slice(2);
const cacheFile = join(
  process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"),
  "th-audit",
  "kit-audit-update.json",
);

async function lookup(name: string): Promise<VersionInfo> {
  // `npm view` honours the user's registry and credentials (.npmrc).
  const { stdout } = await run(
    "npm",
    ["view", name, "version", "thAudit.minimumVersion", "--json"],
    { timeout: 3000 },
  );
  const parsed = JSON.parse(stdout) as
    | string
    | { version?: string; "thAudit.minimumVersion"?: string };
  if (typeof parsed === "string") return { latest: parsed };
  if (parsed.version === undefined) throw new Error("no version");
  return { latest: parsed.version, minimum: parsed["thAudit.minimumVersion"] };
}

async function checkForUpdate(): Promise<UpdateOutcome> {
  try {
    return await ensureUpToDate({
      name: manifest.name,
      current: manifest.version,
      env: process.env,
      isInteractive: process.stdout.isTTY === true && process.stdin.isTTY === true,
      now: Date.now,
      readCache: async () => JSON.parse(await readFile(cacheFile, "utf8")) as unknown,
      writeCache: async (entry) => {
        await mkdir(dirname(cacheFile), { recursive: true });
        await writeFile(cacheFile, JSON.stringify(entry));
      },
      lookup,
      install: async (name) => {
        try {
          await run("npm", ["install", "-g", `${name}@latest`], {
            timeout: 120_000,
          });
          return true;
        } catch {
          return false;
        }
      },
      rerun: () =>
        new Promise((resolve) => {
          const child = spawn("th-audit", argv, {
            stdio: "inherit",
            env: { ...process.env, TH_AUDIT_UPDATED: "1" },
          });
          // Not on the PATH (or not startable): the caller keeps the current version.
          child.on("error", () => resolve(undefined));
          child.on("close", (code) => resolve(code ?? 1));
        }),
      warn: (message) => process.stderr.write(`${message}\n`),
    });
  } catch {
    // A failed update check never blocks the command.
    return { proceed: true };
  }
}

// `guide` and `init` work offline: no update check, no network.
const offline = argv[0] === "guide" || argv[0] === "init";
const outcome = offline ? { proceed: true as const } : await checkForUpdate();

if (!outcome.proceed) process.exit(outcome.code);

// Ctrl+C ends `read --follow` cleanly (exit 0); a second one kills the process.
const interrupt = new AbortController();
process.once("SIGINT", () => {
  interrupt.abort();
  process.once("SIGINT", () => process.exit(130));
});

await runCli(argv, {
  signal: interrupt.signal,
  fetch,
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
  exit: (code) => process.exit(code),
});
