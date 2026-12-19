/**
 * `th-audit search --since 24h --errors [--ids a,b,c]`: lists the objects
 * whose audit record has errors, using the HubSpot search API. Read only.
 */
import { resolveReadSettings } from "./config.ts";
import { AUDIT_JSON_VERSION, SEARCH_MAX_IDS, searchAuditObjects } from "../hubspot/index.ts";
import {
  MISSING_TOKEN,
  REQUEST_TIMEOUT_MS,
  createClient,
  parseFlags,
  parsePositiveInteger,
  readToken,
  type CliDeps,
  type Console,
} from "./shared.ts";

export const SEARCH_USAGE =
  "Uso: th-audit search [--since 24h|30m|7d] [--ids a,b,c] [--errors] [--limit N] [--json] [--property nome] [--modified-property nome] [--object-type tipo] [--prefix prefixo]";

const DEFAULT_LIMIT = 50;
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** `30m`, `24h` or `7d` as milliseconds; `null` when it is none of them. */
export function parseSince(text: string): number | null {
  const match = /^(\d+)([mhd])$/.exec(text.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  return amount > 0 ? amount * UNIT_MS[match[2] as keyof typeof UNIT_MS] : null;
}

export async function runSearch(
  rest: readonly string[],
  deps: CliDeps,
  io: Console,
): Promise<number> {
  const parsed = parseFlags(rest, {
    booleans: ["--errors", "--json"],
    values: ["--since", "--ids", "--limit", "--property", "--modified-property", "--object-type"],
    repeatable: ["--prefix"],
  });
  if ("help" in parsed) {
    io.out(SEARCH_USAGE);
    return 0;
  }
  if ("error" in parsed) return io.fail(parsed.error);
  if (parsed.positionals.length > 0) return io.fail(SEARCH_USAGE);

  const now = (deps.now ?? Date.now)();
  let sinceMs: number | undefined;
  if (parsed.values.has("--since")) {
    const span = parseSince(parsed.values.get("--since") ?? "");
    if (span === null) {
      return io.fail("--since pede um período como 30m, 24h ou 7d.");
    }
    sinceMs = now - span;
  }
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
  if (sinceMs === undefined && ids === undefined) {
    return io.fail("Informe --since ou --ids para delimitar a busca.");
  }
  const limit = parsePositiveInteger("--limit", parsed);
  if ("error" in limit) return io.fail(limit.error);
  const settings = await resolveReadSettings(deps, parsed);
  if ("error" in settings) return io.fail(settings.error);
  const { profile, objectType, property } = settings;
  const token = readToken(deps);
  if (!token) return io.fail(MISSING_TOKEN);

  const errorsOnly = parsed.booleans.has("--errors");
  let result: Awaited<ReturnType<typeof searchAuditObjects>>;
  try {
    result = await searchAuditObjects(createClient(deps, token).request, profile, {
      objectType,
      property,
      errorsOnly,
      limit: limit.value ?? DEFAULT_LIMIT,
      timeoutMs: REQUEST_TIMEOUT_MS,
      ...(parsed.values.has("--modified-property")
        ? { modifiedProperty: parsed.values.get("--modified-property") ?? "" }
        : {}),
      ...(sinceMs === undefined ? {} : { sinceMs }),
      ...(ids === undefined ? {} : { ids }),
    });
  } catch (error) {
    const failure = error as Error & { status?: number };
    const status = failure.status ? ` ${failure.status}` : "";
    return io.fail(`Não foi possível buscar no HubSpot${status}: ${failure.message}`);
  }

  if (parsed.booleans.has("--json")) {
    io.out(
      JSON.stringify({
        version: AUDIT_JSON_VERSION,
        objectType,
        property,
        since: sinceMs === undefined ? null : new Date(sinceMs).toISOString(),
        ids: ids ?? null,
        errorsOnly,
        ...result,
      }),
    );
    return 0;
  }
  if (result.objects.length === 0) {
    io.out(
      io.paint(
        "yellow",
        errorsOnly
          ? "⚠️  Nenhum objeto com erro na auditoria nesse recorte."
          : "⚠️  Nenhum objeto com auditoria nesse recorte.",
      ),
    );
  }
  for (const item of result.objects) {
    const when = item.modifiedAt ? ` · alterado em ${item.modifiedAt}` : "";
    const line = `${item.objectId} · ${item.sessions} sessões, ${item.errorSessions} com erro (${item.errors} erros)${when}`;
    io.out(item.errors > 0 ? io.paint("red", line) : line);
  }
  io.out(
    io.paint(
      "gray",
      `\n✅ ${result.objects.length} listados, ${result.scanned} lidos${result.unreadable > 0 ? `, ${result.unreadable} ilegíveis` : ""}. Veja um com: th-audit read <id>`,
    ),
  );
  if (result.truncated) {
    io.out(io.paint("yellow", "⚠️  Há mais resultados; aumente --limit ou reduza --since."));
  }
  return 0;
}
