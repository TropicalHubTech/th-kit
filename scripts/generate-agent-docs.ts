/** `bun run docs:agents` rewrites AGENTS.md exports blocks, llms.txt and llms-full.txt; `--check` only compares. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildAgentDocs } from "./agent-docs.ts";

const root = new URL("..", import.meta.url).pathname;
const checkOnly = process.argv.includes("--check");
const files = buildAgentDocs(root);
let changed = 0;
for (const [relative, content] of files) {
  const target = join(root, relative);
  if (existsSync(target) && readFileSync(target, "utf8") === content) continue;
  changed += 1;
  if (checkOnly) console.log(`stale: ${relative}`);
  else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    console.log(`written: ${relative}`);
  }
}
if (checkOnly && changed > 0) {
  console.log("Run `bun run docs:agents` and commit the result.");
  process.exit(1);
}
console.log(`${files.size} files checked, ${changed} ${checkOnly ? "stale" : "updated"}.`);
