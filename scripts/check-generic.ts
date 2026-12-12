// `bun run check:generic`: the kit is generic. No product name, no store-specific word and no Portuguese identifier or accent in
// code (`.ts`, `.tsx`, `.sql`, `.astro`) under packages, apps, examples and scripts. Prose docs may be Portuguese; code may not.
// The website is bilingual: its Portuguese texts live in one folder, which is still checked for product and persona names.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SKIP = new Set(["node_modules", "dist", "coverage", ".astro"]);
// This file and the agent-docs generator (which emits pt-BR prose by design) are not scanned.
const EXEMPT = new Set(["scripts/check-generic.ts", "scripts/agent-docs.ts"]);
const PORTUGUESE_PROSE = "apps/site/src/content/pt-br/";

// Built from fragments so this file never matches itself.
const word = (...parts: string[]) => parts.join("");
const NAMES: { name: string; pattern: RegExp }[] = [
  {
    name: "a product name",
    pattern: new RegExp(
      `\\b(${word("mei", "gana")}|${word("Mei", "gana")}|${word("MEI", "GANA")})\\b`,
    ),
  },
  { name: "the persona name", pattern: new RegExp(`\\b${word("A", "na")}\\b`) },
];
const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  ...NAMES,
  {
    name: "a store term",
    pattern: new RegExp(
      `\\b(${["semi" + "joia", "joia", "carrinho", "pedido", "cliente", "catalogo", "loja", "frete"].join("|")})s?\\b`,
      "i",
    ),
  },
  { name: "an accented letter (user-facing Portuguese belongs to the consumer)", pattern: /[À-ÿ]/ },
  {
    name: "a Portuguese word",
    pattern: new RegExp(
      `\\b(${["voce", "nao", "mensagem", "ferramenta", "resultado", "usuario", "preco", "quantidade", "erro"].join("|")})\\b`,
      "i",
    ),
  },
];

const hits: string[] = [];
function walk(dir: string): void {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|tsx|sql|astro)$/.test(entry) && !EXEMPT.has(relative(root, path))) {
      const rules = relative(root, path).startsWith(PORTUGUESE_PROSE) ? NAMES : FORBIDDEN;
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          for (const { name, pattern } of rules)
            if (pattern.test(line))
              hits.push(
                `${relative(root, path)}:${index + 1}: ${name}: ${line.trim().slice(0, 100)}`,
              );
        });
    }
  }
}
for (const dir of ["packages", "apps", "examples", "scripts"]) walk(join(root, dir));

if (hits.length > 0) {
  console.error(`The kit must stay generic. Found ${hits.length} problem(s):\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("check:generic: no product name, store term or Portuguese in code");
