import { check, formatReport, isClean } from "./check.ts";

const USAGE = `Usage: kit-hubspot check [--fix] [--json] <file or directory>...

Lists HubSpot API paths that lose support, with their end date and replacement.
--fix   rewrite the paths proven to keep the same request and response
--json  print the report as JSON
A line with kit-hubspot-ignore, or right below one, is left alone.
Exit code: 0 nothing left to do, 1 findings or something not checked, 2 wrong usage.
`;

export interface CommandIo {
  out(text: string): void;
  error(text: string): void;
}

/** Runs the command and returns its exit code. */
export function runCommand(argv: readonly string[], io: CommandIo, now?: number): number {
  const [command, ...rest] = argv;
  const flags = rest.filter((argument) => argument.startsWith("-"));
  const paths = rest.filter((argument) => !argument.startsWith("-"));
  if (
    command !== "check" ||
    paths.length === 0 ||
    flags.some((f) => !["--fix", "--json"].includes(f))
  ) {
    io.error(USAGE);
    return 2;
  }
  const fix = flags.includes("--fix");
  let report;
  try {
    report = check(paths, { fix, ...(now === undefined ? {} : { now }) });
  } catch (error) {
    io.error(`kit-hubspot check: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  io.out(
    flags.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report, fix),
  );
  return isClean(report) ? 0 : 1;
}
