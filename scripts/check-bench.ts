// `bun run check:bench`: every number a Markdown file marks as measured must match the benchmark JSON. Never runs a benchmark
// (they are unstable on shared machines); it only compares text with the last recorded measurement.
//
// Marker syntax, in README.md, packages/*/README.md and docs/performance.md:
//
//   <!-- bench:workflow.append.postgres.sequentialEventsPerSecond -->1,234
//   <!-- bench:mcp.floor.requestsPerSecond /1000 -->51.4
//
// The comment names a path in docs/bench-latest.json (or docs/size-latest.json for paths starting with `size.`) and the number
// that follows it is the one checked. `/1000` divides the stored value first (to show thousands). A path segment can pick an
// array element by fields: `comparison.queue.rows[tool=kit,workerProcesses=4].jobsPerSecond`.
//
// Tolerance (declared here, applied to the displayed number): equal to the stored value rounded to the displayed decimals, or
// within 1% of it, whichever is looser. Rounding differences pass; a stale or mistyped number does not.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const RELATIVE_TOLERANCE = 0.01;
const root = new URL("..", import.meta.url).pathname;

const MARKER = /<!--\s*bench:([^\s>]+?)(?:\s+\/([\d.]+))?\s*-->\s*([\d][\d,]*(?:\.\d+)?)/g;

/** Packages whose README must carry a Performance section with at least one marker. */
const REQUIRED_MARKERS = [
  "README.md",
  "docs/performance.md",
  ...[
    "kit-queue",
    "kit-workflow",
    "kit-realtime",
    "kit-ai",
    "kit-tools",
    "kit-mail",
    "kit-mcp",
    "kit-auth",
    "kit-access",
    "kit-upload",
    "kit-drafts",
    "kit-audit",
    "kit-hubspot",
    "kit-eval",
    "kit-acceptance",
  ].map((name) => `packages/${name}/README.md`),
];

function readJson(file: string): unknown {
  const path = join(root, file);
  if (!existsSync(path))
    throw new Error(`${file} is missing. Run the benchmark (or \`bun run size\`) first.`);
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Resolves `a.b[c=d,e=f].g` in a JSON value. Returns undefined when any step is missing. */
export function resolvePath(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split(".")) {
    const match = /^([^[\]]+)(?:\[(.+)\])?$/.exec(segment);
    if (!match) return undefined;
    const [, key, filter] = match;
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key as string];
    if (filter !== undefined) {
      if (!Array.isArray(current)) return undefined;
      const wanted = filter.split(",").map((pair) => pair.split("=") as [string, string]);
      current = current.find((item) =>
        wanted.every(
          ([field, expected]) => String((item as Record<string, unknown>)[field]) === expected,
        ),
      );
    }
  }
  return current;
}

export function checkNumber(documented: string, stored: number, divisor = 1): string | null {
  const shown = Number(documented.replaceAll(",", ""));
  const decimals = documented.includes(".") ? (documented.split(".")[1]?.length ?? 0) : 0;
  const expected = stored / divisor;
  const scale = 10 ** decimals;
  const rounded = Math.round(expected * scale) / scale;
  if (Math.abs(shown - rounded) < 1e-9) return null;
  if (Math.abs(shown - expected) <= Math.abs(expected) * RELATIVE_TOLERANCE) return null;
  return `documented ${documented}, measured ${rounded}`;
}

function markdownFiles(): string[] {
  const files = ["README.md", "docs/performance.md"];
  for (const name of readdirSync(join(root, "packages"))) {
    const readme = `packages/${name}/README.md`;
    if (existsSync(join(root, readme))) files.push(readme);
  }
  return files;
}

if (import.meta.main) {
  const bench = readJson("docs/bench-latest.json");
  const size = readJson("docs/size-latest.json");
  const problems: string[] = [];
  let checked = 0;
  for (const file of markdownFiles()) {
    const text = readFileSync(join(root, file), "utf8");
    let count = 0;
    for (const match of text.matchAll(MARKER)) {
      count += 1;
      const [, path, divide, documented] = match as unknown as [
        string,
        string,
        string | undefined,
        string,
      ];
      const source = path.startsWith("size.") ? size : bench;
      const stored = resolvePath(source, path.startsWith("size.") ? path.slice(5) : path);
      const line = text.slice(0, match.index).split("\n").length;
      if (typeof stored !== "number") {
        problems.push(`${file}:${line}: ${path} is not a number in the benchmark JSON`);
        continue;
      }
      const problem = checkNumber(documented, stored, divide ? Number(divide) : 1);
      if (problem) problems.push(`${file}:${line}: ${path}: ${problem}`);
      checked += 1;
    }
    if (REQUIRED_MARKERS.includes(file) && count === 0)
      problems.push(
        `${file}: no <!-- bench:... --> marker; every Performance section must show measured numbers`,
      );
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error(
      `\ncheck:bench failed: ${problems.length} problem(s). Fix the Markdown or rerun the benchmark and update the numbers.`,
    );
    process.exit(1);
  }
  console.log(
    `check:bench: ${checked} marked numbers match the benchmark JSON (tolerance ${RELATIVE_TOLERANCE * 100}% or rounding).`,
  );
}
