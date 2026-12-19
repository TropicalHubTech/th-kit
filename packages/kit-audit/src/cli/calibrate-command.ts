/**
 * `th-audit calibrate --from .. --to .. [--write]`: reads the fleet like
 * `fleet`, describes the real distribution of the device and health signals
 * and proposes limits (a piece of `th-audit.config.json`). Prints by default;
 * `--write` merges the proposal into the project config without erasing other
 * keys. Never writes to HubSpot. Exit code 3 when the data is not enough.
 */
import { CONFIG_FILE, parseConfig } from "./config.ts";
import {
  calibrate,
  mergeConfig,
  signalLabel,
  type CalibrationResult,
  type CalibrationSignals,
} from "./calibrate.ts";
import { DEVICE_JSON_VERSION } from "./device-analysis.ts";
import { COLLECT_FLAGS, collectSessions, warnTruncated } from "./device-source.ts";
import { readExisting } from "./files.ts";
import { ancestors, joinPath, projectContext } from "./project.ts";
import { parseFlags, type CliDeps, type Console } from "./shared.ts";

export const CALIBRATE_USAGE =
  "Uso: th-audit calibrate --from AAAA-MM-DD --to AAAA-MM-DD [--write] [--json] [--ids a,b] [--limit N] [--since 30d] [--property nome] [--object-type tipo] [--prefix prefixo]";

/** Exit code when the data is not enough to propose limits (too few sessions or partial reading). */
export const CALIBRATE_INCOMPLETE_EXIT_CODE = 3;

type Target = { path: string; existing: Record<string, unknown> } | { error: string };

/** The config file to merge into: the closest `th-audit.config.json`, or a new one in the cwd. */
async function locateConfig(deps: CliDeps): Promise<Target> {
  const context = projectContext(deps);
  for (const folder of ancestors(context.cwd)) {
    const path = joinPath(folder, CONFIG_FILE);
    let text: string | undefined;
    let manifest: string | undefined;
    try {
      text = await readExisting(context.fs, path);
      if (text === undefined) {
        manifest = await readExisting(context.fs, joinPath(folder, "package.json"));
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        error: `não foi possível ler ${path} ou o package.json da pasta (${reason}); nada foi gravado.`,
      };
    }
    if (text !== undefined) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          return { error: `${path}: o conteúdo deve ser um objeto JSON.` };
        }
        return { path, existing: parsed as Record<string, unknown> };
      } catch {
        return { error: `${path}: JSON inválido.` };
      }
    }
    if (manifest !== undefined && /"th-audit"\s*:/.test(manifest)) {
      return {
        error: `a configuração está no campo "th-audit" do package.json; mova para ${CONFIG_FILE} antes de usar --write.`,
      };
    }
  }
  return { path: joinPath(context.cwd, CONFIG_FILE), existing: {} };
}

function signalLines(signals: CalibrationSignals): string[] {
  const lines = ["Distribuição real (p50 · p75 · p90 · p95, amostras):"];
  for (const name of Object.keys(signals) as Array<keyof CalibrationSignals>) {
    const item = signals[name];
    lines.push(
      item === null
        ? `  ${signalLabel(name)}: sem amostra suficiente`
        : `  ${signalLabel(name)}: ${item.p50} · ${item.p75} · ${item.p90} · ${item.p95} (${item.n})`,
    );
  }
  return lines;
}

export async function runCalibrate(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--json", "--write"],
    values: [...COLLECT_FLAGS.values],
    repeatable: COLLECT_FLAGS.repeatable,
  });
  if ("help" in parsed) {
    io.out(CALIBRATE_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  if (parsed.positionals.length > 0) return io.fail(CALIBRATE_USAGE);

  const collected = await collectSessions(parsed, deps, io, {
    requirePeriod: true,
    usage: CALIBRATE_USAGE,
  });
  if (typeof collected === "number") return collected;
  const partial = collected.truncated || collected.unreadable > 0;
  const result: CalibrationResult = calibrate(collected.sessions, { partial });
  const proposed = result.insufficient === null;
  const write = parsed.booleans.has("--write");

  let written: string | null = null;
  if (write && proposed && Object.keys(result.proposal.device).length > 0) {
    const target = await locateConfig(deps);
    if ("error" in target) return io.fail(target.error);
    const merged = mergeConfig(target.existing, result.proposal);
    const checked = parseConfig(merged, target.path);
    if ("error" in checked) return io.fail(checked.error);
    const fs = projectContext(deps).fs;
    try {
      if (await fs.isSymlink?.(target.path)) {
        return io.fail(
          `${target.path} é um link simbólico; grave a proposta no arquivo de destino à mão.`,
        );
      }
      const text = `${JSON.stringify(merged, null, 2)}\n`;
      if (fs.rename) {
        const temporary = `${target.path}.${process.pid}.tmp`;
        await fs.writeFile(temporary, text);
        await fs.rename(temporary, target.path);
      } else {
        await fs.writeFile(target.path, text);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return io.fail(`Não foi possível gravar ${target.path}: ${reason}`);
    }
    written = target.path;
  }
  const code = proposed ? 0 : CALIBRATE_INCOMPLETE_EXIT_CODE;

  if (parsed.booleans.has("--json")) {
    io.out(
      JSON.stringify({
        version: DEVICE_JSON_VERSION,
        period: collected.periodLabel ?? null,
        proposed,
        reason: result.insufficient,
        sessions: result.sessions,
        scanned: collected.scanned,
        truncated: collected.truncated,
        unreadable: collected.unreadable,
        skipped: result.skipped,
        signals: result.signals,
        proposal: proposed ? result.proposal : null,
        written,
      }),
    );
    return code;
  }
  for (const line of signalLines(result.signals)) io.out(line);
  if (!proposed) {
    io.out("");
    io.out(io.paint("yellow", `⚠️  Nada proposto: ${result.insufficient}`));
    warnTruncated(io, collected);
    deps.stderr.write(`${io.paint("red", "❌ Dados insuficientes para calibrar.")}\n`);
    return code;
  }
  io.out("");
  io.out("Trecho proposto para th-audit.config.json:");
  io.out(JSON.stringify(result.proposal, null, 2));
  if (result.skipped.length > 0) {
    io.out(
      io.paint("gray", `Sem amostra suficiente (não propostos): ${result.skipped.join(", ")}.`),
    );
  }
  io.out(
    io.paint(
      "gray",
      written === null
        ? "\nNada foi gravado. Use --write para mesclar no th-audit.config.json."
        : `\n✅ Mesclado em ${written}; as outras chaves foram mantidas.`,
    ),
  );
  return code;
}
