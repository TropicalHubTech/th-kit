/**
 * `th-audit fleet --from AAAA-MM-DD --to AAAA-MM-DD [--csv|--json|--html]`:
 * the health of every user in a period, worst first. Read only; the only
 * personal data is the user id the application declared.
 */
import { AUDIT_JSON_VERSION } from "../hubspot/index.ts";
import { analyzeFleet } from "./device-analysis.ts";
import { renderFleetCsv, renderFleetHtml, renderFleetText } from "./device-render.ts";
import { COLLECT_FLAGS, collectSessions, warnTruncated } from "./device-source.ts";
import { GPU_TIERS, GPU_TIER_LABELS, countByGpuTier } from "./gpu-tier.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";
import { projectContext } from "./project.ts";

export const FLEET_USAGE =
  "Uso: th-audit fleet --from AAAA-MM-DD --to AAAA-MM-DD [--csv|--json|--html] [--out arquivo] [--sep ;] [--limit N] [--ids a,b] [--since 7d] [--property nome] [--object-type tipo] [--prefix prefixo]";

const FLEET_JSON_VERSION = 1;

export async function runFleet(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--csv", "--json", "--html"],
    values: [...COLLECT_FLAGS.values, "--out", "--sep"],
    repeatable: COLLECT_FLAGS.repeatable,
  });
  if ("help" in parsed) {
    io.out(FLEET_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  if (parsed.positionals.length > 0) return io.fail(FLEET_USAGE);
  const formats = ["--csv", "--json", "--html"].filter((name) => parsed.booleans.has(name));
  if (formats.length > 1) {
    return io.fail("Use só um entre --csv, --json e --html.");
  }
  const separator = parsed.values.get("--sep") ?? ";";
  if (parsed.values.has("--sep")) {
    const valid = separator === "\\t" || [",", ";", "|"].includes(separator);
    if (!valid) return io.fail('--sep aceita ";", "," , "|" ou "\\t".');
    if (!parsed.booleans.has("--csv")) {
      return io.fail("--sep só vale com --csv.");
    }
  }
  const out = parsed.values.get("--out");
  if (parsed.values.has("--out") && !out?.trim()) {
    return io.fail("--out pede o caminho do arquivo.");
  }

  const collected = await collectSessions(parsed, deps, io, {
    requirePeriod: true,
    usage: FLEET_USAGE,
  });
  if (typeof collected === "number") return collected;
  const users = analyzeFleet(collected.sessions, collected.settings.device);
  const label = collected.periodLabel ?? { from: "", to: "" };

  let text: string;
  if (parsed.booleans.has("--json")) {
    text = `${JSON.stringify({
      version: FLEET_JSON_VERSION,
      auditJsonVersion: AUDIT_JSON_VERSION,
      period:
        label === undefined ? null : { ...label, timeZone: collected.settings.profile.timeZone },
      scoreWeights: collected.settings.device.fleetScoreWeights,
      objects: collected.objects,
      scanned: collected.scanned,
      truncated: collected.truncated,
      gpuTiers: countByGpuTier(users),
      users,
    })}\n`;
  } else if (parsed.booleans.has("--csv")) {
    text = renderFleetCsv(users, separator === "\\t" ? "\t" : separator);
  } else if (parsed.booleans.has("--html")) {
    text = renderFleetHtml(users, label);
  } else {
    text = "";
  }

  if (out !== undefined && out.trim() !== "") {
    if (text === "") {
      return io.fail("--out pede um formato: --csv, --json ou --html.");
    }
    const context = projectContext(deps);
    try {
      await context.fs.writeFile(out, text);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return io.fail(`Não foi possível gravar ${out}: ${reason}`);
    }
    io.out(io.paint("gray", `✅ ${users.length} usuários gravados em ${out}.`));
    warnTruncated(io, collected);
    return 0;
  }
  if (text !== "") {
    deps.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
    return 0;
  }
  if (users.length === 0) {
    io.out(io.paint("yellow", "⚠️  Nenhum usuário com telemetria nesse período."));
    return 0;
  }
  for (const line of renderFleetText(users)) io.out(line);
  const tiers = countByGpuTier(users);
  io.out(
    io.paint(
      "gray",
      `\nFaixas de GPU: ${GPU_TIERS.filter((tier) => tiers[tier] > 0)
        .map((tier) => `${GPU_TIER_LABELS[tier]} ${tiers[tier]}`)
        .join(" · ")}`,
    ),
  );
  io.out(
    io.paint(
      "gray",
      `\n✅ ${users.length} usuários em ${collected.objects} objetos (${collected.scanned} lidos). Detalhe de um: th-audit device <objectId> --user <id>`,
    ),
  );
  warnTruncated(io, collected);
  return 0;
}
