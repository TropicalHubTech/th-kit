/**
 * `th-audit read <objectId>`: reads the audit record stored in a property of a
 * HubSpot object and prints the timeline per session, already decompressed.
 *
 * Read only. Never prints the token.
 */
import { buildAuditJson, readAuditLog, selectAuditLog } from "../hubspot/index.ts";
import { resolveReadSettings } from "./config.ts";
import { analyzeUser, DEVICE_JSON_VERSION } from "./device-analysis.ts";
import { deviceSessionsOf } from "./device-model.ts";
import { describeCollection, describeSessionHealth } from "./device-render.ts";
import { runFollow } from "./follow.ts";
import {
  colorize,
  DEFAULT_FOLLOW_INTERVAL_SECONDS,
  MISSING_TOKEN,
  createClient,
  describeHubspotFailure,
  fetchAuditProperty,
  formatCount,
  parseFlags,
  parsePositiveInteger,
  readToken,
  type CliDeps,
  type Console,
} from "./shared.ts";

export const READ_USAGE =
  "Uso: th-audit read <objectId> [--errors] [--last N] [--session id] [--no-merge] [--no-group] [--health] [--json] [--follow] [--interval segundos] [--raw] [--property nome] [--object-type tipo] [--prefix prefixo]\n" +
  "  Erros idênticos da mesma sessão saem agrupados. No --json cada erro agrupado traz `count`; use --no-group para linhas cruas; --follow nunca agrupa.";

export async function runRead(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--errors", "--raw", "--no-merge", "--no-group", "--json", "--follow", "--health"],
    values: ["--last", "--session", "--property", "--object-type", "--interval"],
    repeatable: ["--prefix"],
  });
  if ("help" in parsed) {
    io.out(READ_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  const objectId = parsed.positionals[0];
  if (parsed.positionals.length !== 1 || objectId === undefined || objectId.trim() === "") {
    return io.fail(READ_USAGE);
  }

  if (parsed.booleans.has("--json") && parsed.booleans.has("--raw")) {
    return io.fail("--json e --raw não combinam.");
  }
  const follow = parsed.booleans.has("--follow");
  if (follow && parsed.booleans.has("--raw")) {
    return io.fail("--follow e --raw não combinam.");
  }
  if (!follow && parsed.values.has("--interval")) {
    return io.fail("--interval só vale com --follow.");
  }
  const interval = parsePositiveInteger("--interval", parsed);
  if ("error" in interval) return io.fail(interval.error);
  const last = parsePositiveInteger("--last", parsed);
  if ("error" in last) return io.fail(last.error);
  const session = parsed.values.get("--session");
  if (parsed.values.has("--session") && !session?.trim()) {
    return io.fail("--session pede o id da sessão.");
  }
  const settings = await resolveReadSettings(deps, parsed);
  if ("error" in settings) return io.fail(settings.error);
  const { profile, objectType, property } = settings;
  const token = readToken(deps);
  if (!token) return io.fail(MISSING_TOKEN);

  const client = createClient(deps, token);
  const asJson = parsed.booleans.has("--json");
  const filter = {
    errorsOnly: parsed.booleans.has("--errors"),
    mergeSiblings: !parsed.booleans.has("--no-merge"),
    groupRepeats: !parsed.booleans.has("--no-group"),
    ...(last.value === undefined ? {} : { last: last.value }),
    ...(session === undefined ? {} : { sessionId: session }),
  };
  if (follow) {
    return runFollow({
      deps,
      io,
      client,
      target: { objectId, objectType, property },
      profile,
      filter,
      asJson,
      intervalSeconds: interval.value ?? DEFAULT_FOLLOW_INTERVAL_SECONDS,
    });
  }
  let raw: string;
  try {
    raw = await fetchAuditProperty(client, { objectId, objectType, property });
  } catch (error) {
    return io.fail(describeHubspotFailure(error));
  }

  const telemetry = deviceSessionsOf(objectId, raw, profile);
  const healthOf = new Map(
    telemetry.map((session) => [
      session.sessionId,
      analyzeUser(session.user, [session], settings.device),
    ]),
  );
  const emit = (log: ReturnType<typeof selectAuditLog>): number => {
    if (log === null) {
      return io.fail("O valor compactado está corrompido; use --raw para ver o que foi gravado.");
    }
    const shown = new Set(log.items.flatMap((item) => (item.type === "session" ? [item.id] : [])));
    io.out(
      JSON.stringify({
        ...buildAuditJson(log, profile, {
          groupRepeats: filter.groupRepeats,
        }),
        telemetryVersion: DEVICE_JSON_VERSION,
        telemetry: telemetry
          .filter((session) => shown.has(session.sessionId))
          .map((session) => ({
            sessionId: session.sessionId,
            user: session.user,
            version: session.version,
            device: session.device ?? null,
            bench: session.bench ?? null,
            load: session.load ?? null,
            collection: healthOf.get(session.sessionId)?.collection ?? null,
            health: session.windows.map((window) => window.summary),
            summary: healthOf.get(session.sessionId) ?? null,
          })),
        objectId,
        objectType,
        property,
        storedCharacters: raw.length,
        limitCharacters: profile.propertyMaxCharacters,
      }),
    );
    return 0;
  };
  if (!raw && asJson) return emit({ preamble: [], items: [] });
  if (!raw) {
    io.out(io.paint("yellow", `⚠️  O objeto ${objectId} ainda não tem auditoria gravada.`));
    return 0;
  }
  if (parsed.booleans.has("--raw")) {
    io.out(raw);
    return 0;
  }

  if (asJson) return emit(selectAuditLog(raw, profile, filter));
  const text = readAuditLog(raw, profile, filter);
  if (text === null) {
    return io.fail("O valor compactado está corrompido; use --raw para ver o que foi gravado.");
  }
  const showHealth = parsed.booleans.has("--health");
  const hidden = new RegExp(
    String.raw`^\d\d:\d\d:\d\d (?:\[(?:tela|srv)\] +)?(?:${[
      profile.labels.device,
      profile.labels.bench,
      profile.labels.health,
    ]
      .map((label) => label.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
      .join("|")})\s`,
  );
  for (const line of text.split("\n")) {
    if (!showHealth && hidden.test(line)) continue;
    io.out(colorize(line, io.paint, profile));
    const header = /^## (\S+) · /.exec(line);
    const health = header ? healthOf.get(header[1] ?? "") : undefined;
    if (health && health.windows > 0) {
      io.out(io.paint("gray", `   ${describeSessionHealth(health)}`));
    }
    if (health) {
      io.out(io.paint("gray", `   ${describeCollection(health.collection)}`));
    }
  }
  io.out(
    io.paint(
      "gray",
      `\n✅ ${raw.length} caracteres gravados na propriedade (limite ${formatCount(profile.propertyMaxCharacters)}).`,
    ),
  );
  return 0;
}
