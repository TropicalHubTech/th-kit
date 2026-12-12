// Which date-based path replaces a legacy one, decided from the table derived from HubSpot's specs. Used by the raw request
// guard (loaded only when a legacy path shows up) and by the `check` command.
import { MIGRATION_ROWS, type MigrationRow } from "./migration-table.ts";
import { versionEnd } from "./versions.ts";

export type MigrationVerdict =
  /** A complete path whose every method keeps its request and response shape. */
  | "identical"
  /** Same shape, but the date version found ends no later than the legacy one: moving gains nothing yet. */
  | "short_lived"
  /** A date-based counterpart exists and something differs: migrate by hand. */
  | "changed"
  /** HubSpot's specs have no date-based counterpart. */
  | "none"
  /** No specification for this path, or a base the code appends to: nothing is claimed about it. */
  | "unverified";

export interface MigrationPlan {
  verdict: MigrationVerdict;
  /** The date-based path built from the given one, so it keeps whatever the given one holds. */
  replacement: string | null;
  /** The date-based path as the specs name it, with `{}` for variables: safe to show in an error. */
  pattern: string | null;
  /** Why the verdict, from the table alone: safe to show in an error. */
  note: string;
  /**
   * Operations under the path that differ or have no counterpart, as code building on it would write them. It repeats the
   * given segments, ids and e-mail addresses included: for reports on source code only, like `reason`.
   */
  changedBelow: string[];
  /** `note`, naming the first of `changedBelow`. */
  reason: string;
}

/** v1 and v2 families the public catalog does not describe: where to look, never a replacement. */
const HINTS: [prefix: string, hint: string][] = [
  ["contacts/v1/lists", "the CRM lists API"],
  ["contacts/v1", "CRM objects contacts (different shape)"],
  ["companies/v2", "CRM objects companies (different shape)"],
  ["deals/v1", "CRM objects deals (different shape)"],
  ["owners/v2", "the CRM owners API"],
  ["properties/v1", "the CRM properties API"],
  ["properties/v2", "the CRM properties API"],
  ["engagements/v1", "CRM objects calls, emails, meetings, notes and tasks (different shape)"],
  ["crm-associations/v1", "the CRM associations API (different shape)"],
  ["crm-pipelines/v1", "the CRM pipelines API (different shape)"],
];

const VARIABLE = "{}";
const LEGACY = /^v\d+$/;
const DATE = /^\d{4}-\d{2}$/;

const split = (path: string): string[] => path.split("/").filter(Boolean);

interface Row {
  legacy: string[];
  current: string[] | null;
  note: string | null;
}

let parsed: Row[] | undefined;
const rows = (): Row[] =>
  (parsed ??= MIGRATION_ROWS.map(([legacy, current, note]: MigrationRow) => ({
    legacy: split(legacy),
    current: current === null ? null : split(current),
    note,
  })));

const compatible = (given: string, known: string): boolean =>
  given === known || given === VARIABLE || known === VARIABLE;

/** `open` means the code may append to the path: every operation under it counts. */
function candidatesFor(segments: string[], open: boolean): { list: Row[]; open: boolean } {
  const under = rows().filter(
    (row) => row.legacy.length >= segments.length && matches(segments, row),
  );
  if (open) return { list: under, open };
  let exact = under.filter((row) => row.legacy.length === segments.length);
  // A path that is no operation itself but starts some is a base: judge everything under it.
  if (exact.length === 0) return { list: under, open: true };
  // A literal segment prefers the rows that name it over the ones that accept anything there.
  segments.forEach((segment, index) => {
    if (segment === VARIABLE) return;
    if (exact.some((row) => row.legacy[index] === segment))
      exact = exact.filter((row) => row.legacy[index] === segment);
  });
  return { list: exact, open };
}

/** The version and its place in the date-based path, when a row moves there and nothing else changes. */
function moveOf(row: Row): { version: string; position: number } | null {
  if (!row.current) return null;
  const position = row.current.findIndex((segment) => DATE.test(segment));
  return position === -1 ? null : { version: row.current[position] as string, position };
}

/** `segments` of a legacy path with its version moved to the date-based place. */
function moveVersion<T>(
  segments: readonly T[],
  isLegacy: (segment: T) => boolean,
  version: T,
  position: number,
): T[] {
  const rest = segments.filter((segment) => !isLegacy(segment));
  return [...rest.slice(0, position), version, ...rest.slice(position)];
}

const SAME = "same request and response; check each use that appends to it";
/** Paths named in a note; the rest are counted. */
const NAMED_MAX = 3;

const matches = (segments: readonly string[], row: Row): boolean =>
  segments.every((segment, index) => {
    const known = row.legacy[index] as string;
    return LEGACY.test(segment) ? segment === known : compatible(segment, known);
  });

/** A row that names a fixed word of the path says more about it than one that accepts anything there. */
function changedUnder(segments: string[]): string[] {
  const found = new Map<string, { named: number; changed: boolean }>();
  for (const row of rows()) {
    if (row.legacy.length <= segments.length || !matches(segments, row)) continue;
    const path = `/${[...segments, ...row.legacy.slice(segments.length)].join("/")}`;
    const named = segments.filter((part, i) => part !== VARIABLE && row.legacy[i] === part).length;
    const changed = row.note !== null || row.current === null;
    const known = found.get(path);
    if (!known || named > known.named) found.set(path, { named, changed });
    else if (named === known.named) known.changed ||= changed;
  }
  return [...found]
    .filter(([, entry]) => entry.changed)
    .map(([path]) => path)
    .sort();
}

/** The first few, and how many more there are. */
function shortList(entries: readonly string[], shown: number, separator: string): string {
  const more = entries.length - shown;
  return `${entries.slice(0, shown).join(separator)}${more > 0 ? ` (and ${more} more)` : ""}`;
}

function withBelow(note: string, below: readonly string[]): string {
  if (below.length === 0) return note;
  return `${note}; differs under it: ${shortList(below, NAMED_MAX, ", ")}`;
}

type Judgement = Omit<MigrationPlan, "changedBelow" | "reason"> & {
  /** True when the note already lists the operations under the path. */
  listsBelow?: boolean;
};

const plain = (verdict: MigrationVerdict, note: string): Judgement => ({
  verdict,
  replacement: null,
  pattern: null,
  note,
});

/**
 * The migration of one legacy path (`/crm/v3/objects/deals/{}`). `open` says the caller may append more segments, and such a
 * base is never `identical`.
 */
export function planMigration(path: string, options: { open?: boolean } = {}): MigrationPlan {
  const segments = split(path);
  // `deals${suffix}` could be any path: a wildcard row must not accept it.
  if (segments.includes("{mixed}")) {
    const note = "a variable is glued to a segment, so the path cannot be read";
    return { ...plain("unverified", note), changedBelow: [], reason: note };
  }
  const { listsBelow, ...plan } = judge(segments, options.open ?? false);
  const changedBelow = changedUnder(segments);
  const reason = listsBelow ? plan.note : withBelow(plan.note, changedBelow);
  return { ...plan, changedBelow, reason };
}

function judge(segments: string[], appended: boolean): Judgement {
  const { list, open } = candidatesFor(segments, appended);
  if (list.length === 0) {
    const joined = segments.join("/");
    const hint = HINTS.find(([prefix]) => joined === prefix || joined.startsWith(`${prefix}/`));
    return plain(
      "unverified",
      hint
        ? `no specification to compare; see ${hint[1]}`
        : "no specification for this path: check HubSpot's migration guide",
    );
  }
  const mapped = list.filter((row) => row.current !== null);
  if (mapped.length === 0) return plain("none", "HubSpot's specs have no date-based replacement");
  const [first] = mapped as [Row, ...Row[]];
  const move = moveOf(first);
  const sameMove = mapped.every((row) => {
    const other = moveOf(row);
    return other?.version === move?.version && other?.position === move?.position;
  });
  const versionless = segments.filter((segment) => !LEGACY.test(segment)).length;
  const replacement = move
    ? `/${moveVersion(segments, (s) => LEGACY.test(s), move.version, move.position).join("/")}`
    : `/${(first.current as string[]).join("/")}`;
  const pattern = `/${(first.current as string[]).join("/")}`;
  const differing = list.filter((row) => row.note !== null || row.current === null);
  if (differing.length === 0 && sameMove && move && move.position <= versionless) {
    const from = versionEnd(segments.find((segment) => LEGACY.test(segment)) ?? "");
    const to = versionEnd(move.version);
    if (from && to && to.endsOn <= from.endsOn) {
      const note = `same shape, but ${move.version} ends ${to.label}, no later than ${from.version}: wait for a newer date version`;
      return { verdict: "short_lived", replacement, pattern, note };
    }
    if (!open) return { verdict: "identical", replacement, pattern, note: SAME };
    // The specs cannot vouch for what the code appends, or for a spelling they do not use.
    const note = appended
      ? "a base path: what the code appends to it is not proven, check each use"
      : "HubSpot's specs list no operation at exactly this path (a base, or another spelling): check it";
    return { verdict: "unverified", replacement, pattern, note };
  }
  const reasons = differing.map((row) => {
    const note = row.note ?? "no counterpart";
    return open || differing.length > 1 ? `/${row.legacy.join("/")}: ${note}` : note;
  });
  const shown = shortList(reasons, 2, "; ");
  return {
    verdict: "changed",
    replacement,
    pattern,
    // An open path's reasons are those of the operations under it.
    listsBelow: open,
    note: shown || "what is under this path moves to different places",
  };
}
