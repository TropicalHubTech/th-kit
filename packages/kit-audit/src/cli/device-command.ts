/**
 * `th-audit device <objectId> [--user id] [--session id] [--json]`: the
 * device profile and a health summary of one object. Read only.
 */
import { resolveReadSettings } from "./config.ts";
import { analyzeUser, DEVICE_JSON_VERSION } from "./device-analysis.ts";
import { deviceSessionsOf, groupByUser } from "./device-model.ts";
import { renderUserHealth } from "./device-render.ts";
import {
  MISSING_TOKEN,
  createClient,
  describeHubspotFailure,
  fetchAuditProperty,
  parseFlags,
  readToken,
  type CliDeps,
  type Console,
} from "./shared.ts";

export const DEVICE_USAGE =
  "Uso: th-audit device <objectId> [--user id] [--session id] [--json] [--property nome] [--object-type tipo] [--prefix prefixo]";

export async function runDevice(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--json"],
    values: ["--user", "--session", "--property", "--object-type"],
    repeatable: ["--prefix"],
  });
  if ("help" in parsed) {
    io.out(DEVICE_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  const objectId = parsed.positionals[0];
  if (parsed.positionals.length !== 1 || objectId === undefined || objectId.trim() === "") {
    return io.fail(DEVICE_USAGE);
  }
  for (const name of ["--user", "--session"]) {
    if (parsed.values.has(name) && !parsed.values.get(name)?.trim()) {
      return io.fail(`${name} pede um valor.`);
    }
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
  const wantedUser = parsed.values.get("--user");
  const wantedSession = parsed.values.get("--session");
  const sessions = deviceSessionsOf(objectId, raw, profile).filter(
    (session) =>
      (wantedUser === undefined || session.user === wantedUser) &&
      (wantedSession === undefined || session.sessionId === wantedSession),
  );
  const users = [...groupByUser(sessions)].map(([user, group]) =>
    analyzeUser(user, group, settings.device),
  );
  if (parsed.booleans.has("--json")) {
    io.out(
      JSON.stringify({
        version: DEVICE_JSON_VERSION,
        objectId,
        objectType,
        property,
        users,
      }),
    );
    return 0;
  }
  if (users.length === 0) {
    io.out(
      io.paint(
        "yellow",
        `⚠️  O objeto ${objectId} não tem telemetria de dispositivo${wantedUser || wantedSession ? " para esse filtro" : ""}.`,
      ),
    );
    return 0;
  }
  users.forEach((user, index) => {
    if (index > 0) io.out("");
    for (const line of renderUserHealth(user)) io.out(line);
  });
  return 0;
}
