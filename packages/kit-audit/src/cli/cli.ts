/**
 * Entry of the `th-audit` command: picks the subcommand. Everything the
 * process touches comes in through `deps`, so every command is testable
 * without a terminal or a network.
 */
import { ALERTS_USAGE, runAlerts } from "./alerts-command.ts";
import { CALIBRATE_USAGE, runCalibrate } from "./calibrate-command.ts";
import { DEVICE_USAGE, runDevice } from "./device-command.ts";
import { FLEET_USAGE, runFleet } from "./fleet-command.ts";
import { GUIDE_USAGE, runGuide } from "./guide-command.ts";
import { INIT_USAGE, runInit } from "./init-command.ts";
import { READ_USAGE, runRead } from "./read-command.ts";
import { SEARCH_USAGE, runSearch } from "./search-command.ts";
import { SUMMARY_USAGE, runSummary } from "./summary-command.ts";
import { VERSIONS_USAGE, runVersions } from "./versions-command.ts";
import { createConsole, type CliDeps } from "./shared.ts";

export type { CliDeps, CliOutput } from "./shared.ts";

const COMMANDS: Record<
  string,
  (rest: readonly string[], deps: CliDeps, io: ReturnType<typeof createConsole>) => Promise<number>
> = {
  read: runRead,
  summary: runSummary,
  search: runSearch,
  device: runDevice,
  fleet: runFleet,
  alerts: runAlerts,
  calibrate: runCalibrate,
  "compare-versions": runVersions,
  guide: runGuide,
  init: runInit,
};

const USAGE = [
  READ_USAGE,
  SUMMARY_USAGE,
  SEARCH_USAGE,
  DEVICE_USAGE,
  FLEET_USAGE,
  ALERTS_USAGE,
  CALIBRATE_USAGE,
  VERSIONS_USAGE,
  GUIDE_USAGE,
  INIT_USAGE,
].join("\n");

async function execute(argv: readonly string[], deps: CliDeps): Promise<number> {
  const io = createConsole(deps);
  const [command, ...rest] = argv;
  if (command === "--help" || command === "-h") {
    io.out(USAGE);
    return 0;
  }
  const handler = command === undefined ? undefined : COMMANDS[command];
  if (handler === undefined) return io.fail(USAGE);
  return handler(rest, deps, io);
}

/** Runs the command and calls `deps.exit` once with the exit code (also returned). */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const code = await execute(argv, deps);
  deps.exit(code);
  return code;
}
