#!/usr/bin/env node
// `bunx` follows the line above and starts this with Node when the person has it, but the full screen only runs on Bun.
// So under Node it hands itself over to Bun; with no Bun around, it goes on with the plain questions.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { main, wantsFullScreen } from "./main.ts";
import { colorEnabled } from "./style.ts";

function runWithBun(argv: string[]): number | null {
  const isTerminal = Boolean(process.stdout.isTTY && process.stdin.isTTY);
  if (
    process.versions.bun ||
    !wantsFullScreen(argv, isTerminal, colorEnabled(process.env, isTerminal))
  )
    return null;
  const child = spawnSync("bun", [fileURLToPath(import.meta.url), ...argv], { stdio: "inherit" });
  return child.error ? null : (child.status ?? 1);
}

const argv = process.argv.slice(2);
process.exitCode = runWithBun(argv) ?? (await main(argv));
