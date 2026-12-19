/**
 * `th-audit compare-versions --from .. --to ..`: compares the application
 * versions seen in the period (INP, blocked time, fps and device share), each
 * one against the version before it. Read only.
 */
import { DEVICE_JSON_VERSION, versionsOf } from "./device-analysis.ts";
import { renderVersions } from "./device-render.ts";
import { COLLECT_FLAGS, collectSessions, warnTruncated } from "./device-source.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";

export const VERSIONS_USAGE =
  "Uso: th-audit compare-versions --from AAAA-MM-DD --to AAAA-MM-DD [--json] [--ids a,b] [--limit N] [--since 7d] [--property nome] [--object-type tipo] [--prefix prefixo]";

export async function runVersions(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--json"],
    values: COLLECT_FLAGS.values,
    repeatable: COLLECT_FLAGS.repeatable,
  });
  if ("help" in parsed) {
    io.out(VERSIONS_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  if (parsed.positionals.length > 0) return io.fail(VERSIONS_USAGE);
  const collected = await collectSessions(parsed, deps, io, {
    requirePeriod: true,
    usage: VERSIONS_USAGE,
  });
  if (typeof collected === "number") return collected;
  const report = versionsOf(collected.sessions, collected.settings.device);
  if (parsed.booleans.has("--json")) {
    io.out(
      JSON.stringify({
        version: DEVICE_JSON_VERSION,
        period: collected.periodLabel ?? null,
        ...report,
      }),
    );
    return 0;
  }
  if (report.versions.length === 0) {
    io.out(io.paint("yellow", "⚠️  Nenhuma janela com versão da aplicação nesse período."));
    return 0;
  }
  for (const line of renderVersions(report)) io.out(line);
  warnTruncated(io, collected);
  return 0;
}
