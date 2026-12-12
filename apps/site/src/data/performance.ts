import type { Tokens } from "marked";
import { MARKER, resolvePath } from "../../../../scripts/check-bench.ts";
import { type LinkContext, renderMarkdown, type Section } from "./markdown.ts";
import { SiteDataError } from "./source.ts";
import type { Measurement, Performance, PerformanceRow, Unit } from "./types.ts";

export interface Measured {
  bench: unknown;
  size: unknown;
}

function unitOf(path: string): Unit {
  const key = path.slice(path.lastIndexOf(".") + 1);
  if (key.includes("Micros")) return "µs";
  if (/persecond$/i.test(key)) return "per-second";
  if (/bytes/i.test(key)) return "bytes";
  if (/(?:^ms|Ms)$/.test(key)) return "ms";
  throw new SiteDataError(
    `no unit for the benchmark value "${path}": teach unitOf in apps/site/src/data/performance.ts`,
  );
}

/** Replaces every `<!-- bench:path -->1,234` by the value of the JSON, and collects what was replaced. */
export function fillMarkers(text: string, measured: Measured, file: string) {
  const measurements: Measurement[] = [];
  const filled = text.replace(
    MARKER,
    (_, path: string, divide: string | undefined, documented: string) => {
      const isSize = path.startsWith("size.");
      const value = isSize
        ? resolvePath(measured.size, path.slice(5))
        : resolvePath(measured.bench, path);
      if (typeof value !== "number")
        throw new SiteDataError(
          `${file}: "${path}" is not in docs/${isSize ? "size" : "bench"}-latest.json. Run the matching benchmark (or \`bun run size\`) or fix the marker.`,
        );
      const divisor = divide ? Number(divide) : 1;
      const decimals = documented.split(".")[1]?.length ?? 0;
      measurements.push({
        path,
        value,
        unit: isSize ? "bytes" : unitOf(path),
        divisor,
        decimals,
      });
      return new Intl.NumberFormat("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value / divisor);
    },
  );
  return { filled, measurements };
}

/** Reads the "Performance" (or "Size") section of a package README: table rows are results, paragraphs are conditions. */
export function readPerformance(
  sections: Section[],
  measured: Measured,
  context: LinkContext,
): Performance | null {
  const section = sections.find((candidate) => /\b(?:performance|size)$/i.test(candidate.title));
  if (!section) return null;
  const file = `${context.folder}/README.md`;
  const rows: PerformanceRow[] = [];
  const notes: string[] = [];
  for (const token of section.tokens) {
    if (token.type === "paragraph") {
      const { filled } = fillMarkers((token as Tokens.Paragraph).text, measured, file);
      notes.push(renderMarkdown(filled, context, true));
    }
    if (token.type !== "table") continue;
    for (const [label, cell] of (token as Tokens.Table).rows) {
      if (!label || !cell) continue;
      const { filled, measurements } = fillMarkers(cell.text, measured, file);
      if (measurements.length > 0 && measurements.every(({ path }) => path.startsWith("size.")))
        continue;
      rows.push({
        label: renderMarkdown(label.text, context, true),
        html: renderMarkdown(filled, context, true),
        measurements,
      });
    }
  }
  return { contentLanguage: "en", rows, notes };
}
