/**
 * `th-audit summary <objectId>`: the record boiled down to errors, warnings,
 * slow requests, failures by route, lost events, sessions and duration.
 * Read only.
 */
import { resolveReadSettings } from "./config.ts";
import {
  AUDIT_JSON_VERSION,
  DEFAULT_SLOW_MS,
  parseAuditLog,
  decodeAuditValue,
  summarizeAuditLog,
  type AuditSummary,
} from "../hubspot/index.ts";
import {
  MISSING_TOKEN,
  createClient,
  describeHubspotFailure,
  fetchAuditProperty,
  parseFlags,
  parsePositiveInteger,
  readToken,
  type CliDeps,
  type Console,
} from "./shared.ts";

export const SUMMARY_USAGE =
  "Uso: th-audit summary <objectId> [--session id] [--slow-ms N] [--json] [--property nome] [--object-type tipo] [--prefix prefixo]";

const MAX_LISTED = 10;

function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}min`;
  if (minutes > 0) return `${minutes}min${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export function renderSummary(summary: AuditSummary, slowMs: number): string[] {
  const lines = [
    `Sessões: ${summary.sessions} · duração somada: ${formatDuration(summary.durationSeconds)}`,
    `Erros: ${summary.errors} · avisos: ${summary.warnings}`,
  ];
  if (summary.lostEvents > 0) {
    lines.push(`⚠️  ${plural(summary.lostEvents, "evento não chegou", "eventos não chegaram")}`);
  }
  if (summary.omittedEvents > 0 || summary.omittedSessions > 0) {
    lines.push(
      `Cortado por tamanho: ${plural(summary.omittedEvents, "evento", "eventos")} e ${plural(summary.omittedSessions, "sessão", "sessões")}`,
    );
  }
  if (summary.failuresByRoute.length > 0) {
    lines.push("", "Falhas por rota:");
    for (const failure of summary.failuresByRoute.slice(0, MAX_LISTED)) {
      lines.push(`  ${failure.count}x ${failure.route} (status ${failure.statuses.join(", ")})`);
    }
  }
  if (summary.slowRequests.length > 0) {
    lines.push("", `Requisições lentas (a partir de ${slowMs} ms):`);
    for (const slow of summary.slowRequests.slice(0, MAX_LISTED)) {
      lines.push(
        `  ${slow.ms} ms ${slow.method} ${slow.path} → ${slow.status} (${slow.date} ${slow.time}, sessão ${slow.sessionId})`,
      );
    }
  }
  if (summary.perSession.length > 0) {
    lines.push("", "Sessões:");
    for (const item of summary.perSession) {
      const who = item.userName ? `${item.userId} (${item.userName})` : item.userId;
      lines.push(
        `  ${item.id} · ${item.startedAt} · ${who || "-"} · ${item.env} · erros ${item.errors} · avisos ${item.warnings} · ${formatDuration(item.durationSeconds)}${item.hasServerLines ? " · com servidor" : ""}`,
      );
    }
  }
  return lines;
}

export async function runSummary(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--json"],
    values: ["--session", "--slow-ms", "--property", "--object-type"],
    repeatable: ["--prefix"],
  });
  if ("help" in parsed) {
    io.out(SUMMARY_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  const objectId = parsed.positionals[0];
  if (parsed.positionals.length !== 1 || objectId === undefined || objectId.trim() === "") {
    return io.fail(SUMMARY_USAGE);
  }
  const slow = parsePositiveInteger("--slow-ms", parsed);
  if ("error" in slow) return io.fail(slow.error);
  const session = parsed.values.get("--session");
  if (parsed.values.has("--session") && !session?.trim()) {
    return io.fail("--session pede o id da sessão.");
  }
  const settings = await resolveReadSettings(deps, parsed);
  if ("error" in settings) return io.fail(settings.error);
  const { profile, objectType, property } = settings;
  const token = readToken(deps);
  if (!token) return io.fail(MISSING_TOKEN);

  let raw: string;
  try {
    raw = await fetchAuditProperty(createClient(deps, token), {
      objectId,
      objectType,
      property,
    });
  } catch (error) {
    return io.fail(describeHubspotFailure(error));
  }
  const asJson = parsed.booleans.has("--json");
  const objectJson = (summary: AuditSummary | null, slowMs: number): string =>
    JSON.stringify({ version: AUDIT_JSON_VERSION, objectId, slowMs, summary });
  if (!raw && asJson) {
    io.out(objectJson(null, slow.value ?? DEFAULT_SLOW_MS));
    return 0;
  }
  if (!raw) {
    io.out(io.paint("yellow", `⚠️  O objeto ${objectId} ainda não tem auditoria gravada.`));
    return 0;
  }
  const decoded = decodeAuditValue(raw, profile);
  if (decoded === null) {
    return io.fail(
      "O valor compactado está corrompido; use read --raw para ver o que foi gravado.",
    );
  }
  const slowMs = slow.value ?? DEFAULT_SLOW_MS;
  const summary = summarizeAuditLog(parseAuditLog(decoded, profile), profile, {
    slowMs,
    ...(session === undefined ? {} : { sessionId: session }),
  });
  if (asJson) {
    io.out(objectJson(summary, slowMs));
    return 0;
  }
  for (const line of renderSummary(summary, slowMs)) io.out(line);
  return 0;
}
