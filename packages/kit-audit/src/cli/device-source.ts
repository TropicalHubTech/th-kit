/**
 * Shared by `fleet`, `alerts` and `compare-versions`: the period flags and the
 * search for the objects that have device telemetry, through the same HubSpot
 * search as `th-audit search` (same paging, same limit).
 */
import { SEARCH_MAX_IDS, searchAuditObjects } from "../hubspot/index.ts";
import { resolveReadSettings, type ReadSettings } from "./config.ts";
import { deviceSessionsOf, periodOfDays, type DeviceSession, type Period } from "./device-model.ts";
import { parseSince } from "./search-command.ts";
import {
  MISSING_TOKEN,
  REQUEST_TIMEOUT_MS,
  createClient,
  parsePositiveInteger,
  readToken,
  type CliDeps,
  type Console,
  type ParsedFlags,
} from "./shared.ts";

type Parsed = Extract<ParsedFlags, { values: unknown }>;

/** Flags every collecting command takes. */
export const COLLECT_FLAGS = {
  values: [
    "--from",
    "--to",
    "--since",
    "--ids",
    "--limit",
    "--property",
    "--modified-property",
    "--object-type",
  ],
  repeatable: ["--prefix"],
} as const;

export const COLLECT_USAGE =
  "--from AAAA-MM-DD --to AAAA-MM-DD (ou --since 7d) [--ids a,b] [--limit N] [--property nome] [--modified-property nome] [--object-type tipo] [--prefix prefixo]";

const DEFAULT_COLLECT_LIMIT = 200;

/** The days asked, for the report header. */
export type PeriodLabel = { from: string; to: string };

export type Collected = {
  settings: ReadSettings;
  period: Period | undefined;
  periodLabel: PeriodLabel | undefined;
  sessions: DeviceSession[];
  scanned: number;
  objects: number;
  unreadable: number;
  truncated: boolean;
};

function periodFromFlags(
  parsed: Parsed,
  now: number,
  timeZone: string,
): { period: Period; label: PeriodLabel } | undefined | { error: string } {
  const hasSince = parsed.values.has("--since");
  const hasFrom = parsed.values.has("--from");
  const hasTo = parsed.values.has("--to");
  if (hasSince && (hasFrom || hasTo)) {
    return { error: "--since não combina com --from e --to." };
  }
  if (hasSince) {
    const span = parseSince(parsed.values.get("--since") ?? "");
    if (span === null) {
      return { error: "--since pede um período como 30m, 24h ou 7d." };
    }
    return {
      period: { fromMs: now - span, toMs: now + 1 },
      label: {
        from: new Date(now - span).toISOString(),
        to: new Date(now).toISOString(),
      },
    };
  }
  if (hasFrom !== hasTo) return { error: "Informe --from e --to juntos." };
  if (!hasFrom) return undefined;
  const from = parsed.values.get("--from") ?? "";
  const to = parsed.values.get("--to") ?? "";
  const period = periodOfDays(from, to, timeZone);
  if ("error" in period) return period;
  return { period, label: { from, to } };
}

/** Reads the flags, searches HubSpot and parses the telemetry of every object found; or the exit code of a failure. */
export async function collectSessions(
  parsed: Parsed,
  deps: CliDeps,
  io: Console,
  options: { requirePeriod: boolean; usage: string },
): Promise<Collected | number> {
  const settings = await resolveReadSettings(deps, parsed);
  if ("error" in settings) return io.fail(settings.error);
  const now = (deps.now ?? Date.now)();
  const found = periodFromFlags(parsed, now, settings.profile.timeZone);
  if (found !== undefined && "error" in found) return io.fail(found.error);
  let ids: string[] | undefined;
  if (parsed.values.has("--ids")) {
    ids = (parsed.values.get("--ids") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (ids.length === 0 || ids.length > SEARCH_MAX_IDS) {
      return io.fail(`--ids pede de 1 a ${SEARCH_MAX_IDS} ids separados por vírgula.`);
    }
  }
  if (found === undefined && (options.requirePeriod || ids === undefined)) {
    return io.fail(options.usage);
  }
  const limit = parsePositiveInteger("--limit", parsed);
  if ("error" in limit) return io.fail(limit.error);
  const token = readToken(deps);
  if (!token) return io.fail(MISSING_TOKEN);

  const sessions: DeviceSession[] = [];
  let objects = 0;
  let result: Awaited<ReturnType<typeof searchAuditObjects>>;
  try {
    result = await searchAuditObjects(createClient(deps, token).request, settings.profile, {
      objectType: settings.objectType,
      property: settings.property,
      telemetryOnly: true,
      limit: limit.value ?? DEFAULT_COLLECT_LIMIT,
      timeoutMs: REQUEST_TIMEOUT_MS,
      ...(parsed.values.has("--modified-property")
        ? { modifiedProperty: parsed.values.get("--modified-property") ?? "" }
        : {}),
      ...(found === undefined ? {} : { sinceMs: found.period.fromMs }),
      ...(ids === undefined ? {} : { ids }),
      onRecord: (record) => {
        const own = deviceSessionsOf(record.objectId, record.text, settings.profile, found?.period);
        if (own.length > 0) objects += 1;
        sessions.push(...own);
      },
    });
  } catch (error) {
    const failure = error as Error & { status?: number };
    const status = failure.status ? ` ${failure.status}` : "";
    return io.fail(`Não foi possível buscar no HubSpot${status}: ${failure.message}`);
  }
  return {
    settings,
    period: found?.period,
    periodLabel: found?.label,
    sessions,
    scanned: result.scanned,
    objects,
    unreadable: result.unreadable,
    truncated: result.truncated,
  };
}

/** Warning lines every collecting command prints when the search was cut. */
export function warnTruncated(io: Console, collected: Collected): void {
  if (collected.truncated) {
    io.out(
      io.paint("yellow", "⚠️  Há mais objetos no período; aumente --limit ou reduza o período."),
    );
  }
}
