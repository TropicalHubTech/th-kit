/**
 * `th-audit alerts --from .. --to .. [--rules arquivo.json] [--fail-on warning|critical]`:
 * applies the alert rules of the library to the sessions of the period and
 * lists what fired, with the evidence. Writes nothing anywhere (not in HubSpot
 * either). With `--fail-on` the exit code is 2 when an alert reaches that
 * level, and 3 when none did but the data was incomplete (the search was cut
 * or an object could not be read): "no alert" is then not a safe answer.
 */
import type { AlertRuleOverrides } from "../core/index.ts";
import { parseAlertRules } from "./device-config.ts";
import { alertsOf } from "./device-analysis.ts";
import { DEVICE_JSON_VERSION } from "./device-analysis.ts";
import { renderAlerts } from "./device-render.ts";
import { COLLECT_FLAGS, collectSessions, warnTruncated } from "./device-source.ts";
import { projectContext } from "./project.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";
import { isAbsolute, join } from "node:path";

export const ALERTS_USAGE =
  "Uso: th-audit alerts --from AAAA-MM-DD --to AAAA-MM-DD [--rules arquivo.json] [--fail-on warning|critical] [--json] [--ids a,b] [--limit N] [--since 7d] [--property nome] [--object-type tipo] [--prefix prefixo]";

/** Exit code when an alert reached the level asked by `--fail-on`. */
export const ALERTS_EXIT_CODE = 2;

/** Exit code when `--fail-on` is on, no alert reached it, and the data was incomplete (cut search or unreadable objects). */
export const ALERTS_INCOMPLETE_EXIT_CODE = 3;

export async function runAlerts(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--json"],
    values: [...COLLECT_FLAGS.values, "--rules", "--fail-on"],
    repeatable: COLLECT_FLAGS.repeatable,
  });
  if ("help" in parsed) {
    io.out(ALERTS_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  if (parsed.positionals.length > 0) return io.fail(ALERTS_USAGE);
  const failOn = parsed.values.get("--fail-on");
  if (parsed.values.has("--fail-on") && failOn !== "warning" && failOn !== "critical") {
    return io.fail("--fail-on pede warning ou critical.");
  }
  let fileRules: AlertRuleOverrides | undefined;
  const rulesPath = parsed.values.get("--rules");
  if (parsed.values.has("--rules")) {
    if (!rulesPath?.trim()) return io.fail("--rules pede o caminho do arquivo.");
    const context = projectContext(deps);
    const path = isAbsolute(rulesPath) ? rulesPath : join(context.cwd, rulesPath);
    let text: string;
    try {
      text = await context.fs.readFile(path);
    } catch {
      return io.fail(`Não foi possível ler ${rulesPath}.`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return io.fail(`${rulesPath}: JSON inválido.`);
    }
    const checked = parseAlertRules(json, "regras");
    if ("error" in checked) return io.fail(`${rulesPath}: ${checked.error}`);
    fileRules = checked;
  }

  const collected = await collectSessions(parsed, deps, io, {
    requirePeriod: true,
    usage: ALERTS_USAGE,
  });
  if (typeof collected === "number") return collected;
  const rules = fileRules ?? collected.settings.device.alertRules;
  const alerts = alertsOf(collected.sessions, rules);
  const failing = alerts.filter(
    (alert) => failOn === "warning" || (failOn === "critical" && alert.severity === "critical"),
  );
  const incomplete = collected.truncated || collected.unreadable > 0;
  const code =
    failing.length > 0
      ? ALERTS_EXIT_CODE
      : failOn !== undefined && incomplete
        ? ALERTS_INCOMPLETE_EXIT_CODE
        : 0;

  if (parsed.booleans.has("--json")) {
    io.out(
      JSON.stringify({
        version: DEVICE_JSON_VERSION,
        period: collected.periodLabel ?? null,
        failOn: failOn ?? null,
        failed: failing.length > 0,
        incomplete,
        truncated: collected.truncated,
        scanned: collected.scanned,
        unreadable: collected.unreadable,
        alerts,
      }),
    );
    return code;
  }
  if (alerts.length === 0) {
    io.out(
      io.paint(
        "gray",
        incomplete
          ? "Nenhum alerta nos dados lidos, mas a leitura ficou incompleta."
          : "✅ Nenhum alerta nesse período.",
      ),
    );
  } else {
    for (const line of renderAlerts(alerts)) {
      io.out(line.includes(" · crítico ") ? io.paint("red", line) : io.paint("yellow", line));
    }
    io.out(
      io.paint(
        "gray",
        `\n${alerts.length} ${alerts.length === 1 ? "alerta" : "alertas"} em ${collected.objects} objetos. Nada foi gravado no HubSpot.`,
      ),
    );
  }
  warnTruncated(io, collected);
  if (collected.unreadable > 0) {
    io.out(
      io.paint(
        "yellow",
        `⚠️  ${collected.unreadable} ${collected.unreadable === 1 ? "objeto não pôde" : "objetos não puderam"} ser lido${collected.unreadable === 1 ? "" : "s"}; o resultado pode estar incompleto.`,
      ),
    );
  }
  if (code === ALERTS_EXIT_CODE) {
    deps.stderr.write(
      `${io.paint("red", `❌ ${failing.length} ${failing.length === 1 ? "alerta" : "alertas"} no nível ${failOn}.`)}\n`,
    );
  } else if (code === ALERTS_INCOMPLETE_EXIT_CODE) {
    deps.stderr.write(
      `${io.paint("red", "❌ Nenhum alerta no nível escolhido, mas os dados estão incompletos (busca cortada ou objetos ilegíveis).")}\n`,
    );
  }
  return code;
}
