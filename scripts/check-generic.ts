// `bun run check:generic`: the kit is generic. No product name, no store-specific word and no Portuguese identifier or accent in
// code (`.ts`, `.tsx`, `.sql`) under packages, examples and scripts. Prose docs may be Portuguese; code may not.
// kit-audit is the one place where Portuguese text is the contract: the labels of the record already stored in CRM objects, the
// `pt-br` locale and what the `th-audit` command prints. There the two Portuguese rules look at the names of the code, not at its
// text; the other rules hold as everywhere.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const root = new URL("..", import.meta.url).pathname;
const SKIP = new Set(["node_modules", "dist", "coverage"]);
// Not scanned: this file, the agent-docs generator (which emits pt-BR prose by design) and the check that looks for Portuguese in
// the skills, which lists its words.
const EXEMPT = new Set(["scripts/check-generic.ts", "scripts/agent-docs.ts", "scripts/plugins.ts"]);

const PORTUGUESE_TEXT = "packages/kit-audit/";

// Built from fragments so this file never matches itself.
const word = (...parts: string[]) => parts.join("");
const FORBIDDEN: { name: string; pattern: RegExp; isPortuguese?: boolean }[] = [
  {
    name: "a product name",
    pattern: new RegExp(
      `\\b(${word("mei", "gana")}|${word("Mei", "gana")}|${word("MEI", "GANA")})\\b`,
    ),
  },
  { name: "the persona name", pattern: new RegExp(`\\b${word("A", "na")}\\b`) },
  {
    name: "a store term",
    pattern: new RegExp(
      `\\b(${["semi" + "joia", "joia", "carrinho", "pedido", "cliente", "catalogo", "loja", "frete"].join("|")})s?\\b`,
      "i",
    ),
  },
  {
    name: "an accented letter (user-facing Portuguese belongs to the consumer)",
    pattern: /[À-ÿ]/,
    isPortuguese: true,
  },
  {
    name: "a Portuguese word",
    isPortuguese: true,
    pattern: new RegExp(
      `\\b(${["voce", "nao", "mensagem", "ferramenta", "resultado", "usuario", "preco", "quantidade", "erro"].join("|")})\\b`,
      "i",
    ),
  },
];

/** The names written in a source file, one line for each line of the file. */
function namesByLine(path: string, text: string): string[] {
  const lines = text.split("\n").map(() => "");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      // Split `erroTotal` and `total_erro`, so that a word inside a name counts.
      lines[line] += ` ${node.text.replace(/([a-z\d])([A-Z])/g, "$1 $2").replaceAll("_", " ")}`;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

const hits: string[] = [];
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|tsx|sql)$/.test(entry) && !EXEMPT.has(relative(root, path))) {
      const text = readFileSync(path, "utf8");
      const lines = text.split("\n");
      const names = relative(root, path).startsWith(PORTUGUESE_TEXT)
        ? namesByLine(path, text)
        : lines;
      lines.forEach((line, index) => {
        for (const { name, pattern, isPortuguese } of FORBIDDEN)
          if (pattern.test(isPortuguese ? (names[index] as string) : line))
            hits.push(
              `${relative(root, path)}:${index + 1}: ${name}: ${line.trim().slice(0, 100)}`,
            );
      });
    }
  }
}
for (const dir of ["packages", "examples", "scripts"]) walk(join(root, dir));

if (hits.length > 0) {
  console.error(`The kit must stay generic. Found ${hits.length} problem(s):\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("check:generic: no product name, store term or Portuguese in code");
