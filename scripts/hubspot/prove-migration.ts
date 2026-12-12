// Derives the legacy-to-date-based migration table from HubSpot's public OpenAPI catalog and proves, operation by operation,
// which paths keep the same request and response shape. Public documents only: no token, no portal, no write.
//
//   bun scripts/hubspot/prove-migration.ts           rewrites the table and its proof
//   bun scripts/hubspot/prove-migration.ts --check   fails when a path the committed table calls identical no longer is
//
// Memory is bounded (specs are compared by walking `$ref`s, never inlined), but run it under `ulimit -v 4000000` anyway.
import { differences, operationsOf, type Operation } from "./compare-specs.ts";
import {
  MIGRATION_ROWS,
  type MigrationRow,
} from "../../packages/kit-hubspot/src/migration-table.ts";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const CATALOG = "https://api.hubspot.com/public/api/spec/v1/specs";
const root = new URL("../..", import.meta.url).pathname;
const TABLE = `${root}packages/kit-hubspot/src/migration-table.ts`;
const PROOF = `${root}packages/kit-hubspot/migration-proof.json`;

interface CatalogVersion {
  version: string;
  stage: string;
  openApi: string;
}

interface CatalogApi {
  name: string;
  group: string;
  versions: CatalogVersion[];
}

type Spec = Record<string, unknown>;

async function download(url: string): Promise<Spec> {
  if (!url.startsWith("https://api.hubspot.com/public/api/spec/"))
    throw new Error(`refusing to fetch ${url}: not the public spec catalog`);
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as Spec;
    } catch (error) {
      if (attempt >= 3) throw new Error(`could not fetch ${url}`, { cause: error });
      await Bun.sleep(1_000 * attempt);
    }
  }
}

const isLegacy = (version: string): boolean => /^\d$/.test(version);

/** The newest date version that is generally available. Previews and betas are never a migration target. */
function targetOf(api: CatalogApi): CatalogVersion | null {
  const general = api.versions
    .filter(
      (entry) => /^\d{4}-\d{2}$/.test(entry.version) && ["LATEST", "STABLE"].includes(entry.stage),
    )
    .sort((a, b) => b.version.localeCompare(a.version));
  return general[0] ?? null;
}

const LEGACY_SEGMENT = /^v\d+$/;
const DATE_SEGMENT = /^\d{4}-\d{2}(-beta)?$/;
const normalized = (path: string): string =>
  `/${path
    .split("/")
    .filter(Boolean)
    .map((part) => part.replace(/\{[^}]*\}/g, "{}"))
    .join("/")}`;
const stripped = (path: string): string =>
  normalized(path)
    .split("/")
    .filter((part) => !LEGACY_SEGMENT.test(part) && !DATE_SEGMENT.test(part))
    .join("/");

type Status = "identical" | "changed" | "missing";
interface Verdict {
  method: string;
  path: string;
  status: Status;
  current: string | null;
  differs: string[];
}

/** A difference in any spec wins over identical; missing loses only to a real counterpart. */
const WEIGHT: Record<Status, number> = { changed: 2, identical: 1, missing: 0 };

function judge(old: Operation, found: Operation[]): Verdict {
  const path = normalized(old.path);
  const base = { method: old.method, path };
  const [first] = found;
  if (!first) return { ...base, status: "missing", current: null, differs: [] };
  const differs = found.flatMap((candidate) => differences(old, candidate));
  return {
    ...base,
    status: differs.length === 0 ? "identical" : "changed",
    current: normalized(first.path),
    differs: differs.slice(0, 8),
  };
}

/** `operation.body.application/json...` -> `request body`. */
function part(where: string): string {
  if (where.startsWith("operation.body")) return "request body";
  if (where.startsWith("operation.responses")) return "response";
  return "parameters";
}

function noteOf(verdicts: Verdict[]): string | null {
  const notes: string[] = [];
  for (const verdict of verdicts) {
    if (verdict.status === "missing") notes.push(`${verdict.method} has no counterpart`);
    if (verdict.status === "changed") {
      const parts = [...new Set(verdict.differs.map(part))];
      // "parameters" is plural on its own.
      const verb = parts.length > 1 || parts[0] === "parameters" ? "differ" : "differs";
      notes.push(`${verdict.method} ${parts.join(" and ")} ${verb}`);
    }
  }
  return notes.length === 0 ? null : notes.join("; ");
}

interface Derived {
  rows: MigrationRow[];
  proof: Record<string, unknown>;
}

async function derive(): Promise<Derived> {
  const catalog = (await download(CATALOG)) as unknown as { results: CatalogApi[] };
  const apis = catalog.results
    .filter((api) => api.versions.some((entry) => isLegacy(entry.version)))
    .sort((a, b) => `${a.group} ${a.name}`.localeCompare(`${b.group} ${b.name}`));
  const specs = new Map<string, Spec>();
  const urls = [
    ...new Set(
      apis.flatMap((api) => [
        ...api.versions.filter((entry) => isLegacy(entry.version)).map((entry) => entry.openApi),
        ...(targetOf(api) ? [(targetOf(api) as CatalogVersion).openApi] : []),
      ]),
    ),
  ];
  for (let index = 0; index < urls.length; index += 6)
    await Promise.all(
      urls.slice(index, index + 6).map(async (url) => specs.set(url, await download(url))),
    );
  const operationsFrom = (url: string): Operation[] => operationsOf(specs.get(url) as Spec);
  const key = (operation: Operation) => `${operation.method} ${stripped(operation.path)}`;
  const indexOf = (operations: Operation[]): Map<string, Operation[]> => {
    const index = new Map<string, Operation[]>();
    for (const operation of operations)
      if (DATE_SEGMENT.test(operation.path.split("/").find((s) => DATE_SEGMENT.test(s)) ?? ""))
        index.set(key(operation), [...(index.get(key(operation)) ?? []), operation]);
    return index;
  };
  // Some operations moved to a sibling API (v3 object associations now live with associations): look there when the own API has none.
  const everywhere = indexOf(
    apis.flatMap((api) => {
      const target = targetOf(api);
      return target ? operationsFrom(target.openApi) : [];
    }),
  );
  const verdicts = new Map<string, Verdict>();
  const sources = new Map<string, Set<string>>();
  for (const api of apis) {
    const target = targetOf(api);
    const own = target ? indexOf(operationsFrom(target.openApi)) : new Map<string, Operation[]>();
    for (const legacy of api.versions.filter((entry) => isLegacy(entry.version))) {
      for (const operation of operationsFrom(legacy.openApi)) {
        if (!operation.path.split("/").some((segment) => LEGACY_SEGMENT.test(segment))) continue;
        const found = own.get(key(operation)) ?? everywhere.get(key(operation)) ?? [];
        const verdict = judge(operation, found);
        const id = `${verdict.path} ${verdict.method}`;
        const known = verdicts.get(id);
        if (!known || WEIGHT[verdict.status] > WEIGHT[known.status]) verdicts.set(id, verdict);
        const used = sources.get(verdict.path) ?? new Set<string>();
        used.add(legacy.openApi);
        if (target && found.length > 0) used.add(target.openApi);
        sources.set(verdict.path, used);
      }
    }
  }
  const byPath = new Map<string, Verdict[]>();
  for (const verdict of verdicts.values())
    byPath.set(verdict.path, [...(byPath.get(verdict.path) ?? []), verdict]);
  const rows: MigrationRow[] = [];
  const proofRows: unknown[] = [];
  for (const path of [...byPath.keys()].sort()) {
    const list = (byPath.get(path) as Verdict[]).sort((a, b) => a.method.localeCompare(b.method));
    const targets = [
      ...new Set(list.map((verdict) => verdict.current).filter(Boolean)),
    ] as string[];
    const split = targets.length > 1 ? "methods move to different paths" : null;
    const note = split ?? noteOf(list);
    const mask = list.reduce((bits, v) => bits | (1 << METHODS.indexOf(v.method.toUpperCase())), 0);
    rows.push([path, targets[0] ?? null, note ?? mask]);
    proofRows.push({
      path,
      current: targets[0] ?? null,
      methods: Object.fromEntries(list.map((verdict) => [verdict.method, verdict.status])),
      differs: [...new Set(list.flatMap((verdict) => verdict.differs))].slice(0, 8),
      specs: [...(sources.get(path) as Set<string>)].sort(),
    });
  }
  return {
    rows,
    proof: {
      catalog: CATALOG,
      derivedOn: new Date().toISOString().slice(0, 10),
      method:
        "Each legacy operation is compared with the newest generally available date version: parameters, request body and success responses, following every $ref; documentation keys ignored.",
      rows: proofRows,
    },
  };
}

const { rows, proof } = await derive();
if (process.argv.includes("--check")) {
  const fresh = new Map(rows.map((row) => [row[0], row]));
  const broken = MIGRATION_ROWS.filter(([path, current, proof]) => {
    if (typeof proof !== "number") return false;
    const now = fresh.get(path)?.[2];
    return fresh.get(path)?.[1] !== current || typeof now !== "number" || (proof & ~now) !== 0;
  });
  if (broken.length > 0) {
    console.error(
      `prove-migration: ${broken.length} path(s) the committed table rewrites are no longer proven identical. Run \`bun scripts/hubspot/prove-migration.ts\`, review the diff and release:\n${broken.map((row) => row[0]).join("\n")}`,
    );
    process.exit(1);
  }
  console.log(
    `prove-migration: ${MIGRATION_ROWS.filter((row) => typeof row[2] === "number").length} identical paths still hold against the live specs.`,
  );
} else {
  const header = [
    "// Generated by `bun scripts/hubspot/prove-migration.ts` from HubSpot's public OpenAPI specs. Do not edit.",
    "// Proof per row (methods, differences, spec URLs): `migration-proof.json`.",
    "",
    "/** The order of the bits in the last column. */",
    `export const METHODS: readonly string[] = ${JSON.stringify(METHODS)};`,
    "",
    "/** Legacy path, date-based path or null, and either why it cannot be rewritten or the methods proven identical (bits). */",
    "export type MigrationRow = readonly [legacy: string, current: string | null, proof: string | number];",
    "",
    "export const MIGRATION_ROWS: readonly MigrationRow[] = [",
    ...rows.map((row) => `  ${JSON.stringify(row)},`),
    "];",
    "",
  ].join("\n");
  await Bun.write(TABLE, header);
  await Bun.write(PROOF, `${JSON.stringify(proof, null, 2)}\n`);
  await Bun.$`bun fmt ${TABLE} ${PROOF}`.quiet();
  const identical = rows.filter((row) => typeof row[2] === "number").length;
  const none = rows.filter((row) => row[1] === null).length;
  console.log(
    `prove-migration: ${rows.length} legacy paths: ${identical} identical, ${rows.length - identical - none} changed, ${none} without replacement.`,
  );
}
