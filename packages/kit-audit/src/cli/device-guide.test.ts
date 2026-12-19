import { readFileSync } from "node:fs";
import { expect, it } from "bun:test";
import { runDeviceCli } from "./test-kit.ts";

const period = ["--from", "2026-11-01", "--to", "2026-11-12"];
const COMMANDS = [
  ["device", "7008"],
  ["fleet", ...period],
  ["alerts", ...period],
  ["compare-versions", ...period],
];

it("the guide shows what the device commands really print", async () => {
  const guide = readFileSync(
    new URL("../../skills/tropicalhub-kit-audit/references/device-health.md", import.meta.url),
    "utf8",
  );
  for (const argv of COMMANDS) {
    const { stdout } = await runDeviceCli(argv);
    expect(guide).toContain(`$ th-audit ${argv.join(" ")}\n${stdout.trimEnd()}`);
  }
});
