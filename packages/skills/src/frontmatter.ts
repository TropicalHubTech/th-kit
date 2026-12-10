/** Minimal YAML frontmatter reader for SKILL.md: top-level scalars, quoted strings, block scalars and multi-line plain values. */
export interface Frontmatter {
  data: Record<string, string>;
  body: string;
  /** Problems that make the frontmatter invalid YAML or unusable (never throws). */
  problems: string[];
}

const BLOCK_SCALAR = /^[|>][+-]?\d?$/;

function readQuoted(first: string, rest: string[], quote: string): { value: string; used: number } {
  let text = first.slice(1);
  let used = 0;
  for (;;) {
    let end = -1;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (quote === '"' && char === "\\") {
        index++;
        continue;
      }
      if (char === quote) {
        if (quote === "'" && text[index + 1] === "'") {
          index++;
          continue;
        }
        end = index;
        break;
      }
    }
    if (end >= 0) {
      const raw = text.slice(0, end);
      const value =
        quote === '"'
          ? raw.replace(/\\(["\\nt/])/g, (_all, char: string) =>
              char === "n" ? "\n" : char === "t" ? "\t" : char,
            )
          : raw.replace(/''/g, "'");
      return { value, used };
    }
    const next = rest[used];
    if (next === undefined) return { value: text, used: -1 };
    text += ` ${next.trim()}`;
    used++;
  }
}

export function parseFrontmatter(source: string): Frontmatter | null {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines[0]?.trimEnd() !== "---") return null;
  let close = -1;
  for (let index = 1; index < lines.length; index++) {
    if ((lines[index] ?? "").trimEnd() === "---") {
      close = index;
      break;
    }
  }
  if (close < 0) return null;
  const head = lines.slice(1, close);
  const body = lines.slice(close + 1).join("\n");
  const data: Record<string, string> = {};
  const problems: string[] = [];
  for (let index = 0; index < head.length; index++) {
    const line = head[index] ?? "";
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const match = /^([A-Za-z_][\w.-]*)\s*:(?:\s+(.*)|\s*)$/.exec(line);
    if (!match) {
      problems.push(
        `frontmatter line ${index + 2} is not "key: value": ${line.trim().slice(0, 60)}`,
      );
      continue;
    }
    const key = match[1] as string;
    const rest = (match[2] ?? "").trimEnd();
    if (key in data) problems.push(`frontmatter key "${key}" is repeated`);
    const continuation: string[] = [];
    let cursor = index + 1;
    while (cursor < head.length) {
      const next = head[cursor] ?? "";
      if (next.trim() !== "" && !/^\s/.test(next)) break;
      continuation.push(next);
      cursor++;
    }
    while (continuation.length > 0 && (continuation.at(-1) ?? "").trim() === "") continuation.pop();
    if (BLOCK_SCALAR.test(rest)) {
      const folded = rest.startsWith(">");
      const parts = continuation.map((entry) => entry.trim());
      data[key] = folded ? parts.join(" ").replace(/ {2,}/g, " ").trim() : parts.join("\n").trim();
      index += continuation.length;
    } else if (rest.startsWith('"') || rest.startsWith("'")) {
      const { value, used } = readQuoted(rest, head.slice(index + 1), rest[0] as string);
      if (used < 0) problems.push(`frontmatter key "${key}" has an unclosed quote`);
      data[key] = value;
      index += Math.max(used, 0);
    } else {
      const plain = rest.replace(/\s+#.*$/, "");
      const extra = continuation.map((entry) => entry.trim()).filter(Boolean);
      const isNested = plain === "" && extra.length > 0;
      const joined = [plain, ...extra].filter(Boolean).join(" ");
      if (!isNested && /:(\s|$)/.test(joined)) {
        problems.push(
          `frontmatter key "${key}" has ": " inside an unquoted value, which YAML reads as a nested map; wrap the value in quotes`,
        );
      }
      data[key] = isNested && /^[\w.-]+\s*:/.test(extra[0] ?? "") ? "" : joined;
      index += continuation.length;
    }
  }
  return { data, body, problems };
}
