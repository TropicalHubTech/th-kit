/** What the guides import exists: an agent copies those lines as they are. */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "bun:test";
import manifest from "../package.json";

const root = join(import.meta.dir, "..");
const skill = join(root, "skills/tropicalhub-kit-audit");
const guides = readdirSync(join(skill, "references")).map((name) =>
  join(skill, "references", name),
);

/** Names an entry file exports, types included. */
function exportedNames(file: string): Set<string> {
  const source = readFileSync(file, "utf8");
  const names = new Set<string>();
  for (const [, name] of source.matchAll(
    /^export (?:declare )?(?:async )?(?:function|const|class|interface|type|enum) (\w+)/gm,
  ))
    names.add(name as string);
  for (const [, list] of source.matchAll(/^export (?:type )?\{([^}]*)\}/gm))
    for (const part of (list as string).split(","))
      names.add(
        part
          .trim()
          .replace(/^type /, "")
          .split(" as ")
          .pop() as string,
      );
  for (const [, from] of source.matchAll(/^export \* from "([^"]+)"/gm))
    for (const name of exportedNames(resolve(dirname(file), from as string))) names.add(name);
  return names;
}

const entries = new Map(
  Object.entries(manifest.exports).flatMap(([path, entry]) =>
    typeof entry === "string"
      ? []
      : [[path.replace(/^\./, manifest.name), exportedNames(join(root, entry.bun))] as const],
  ),
);

it.each([join(root, "AGENTS.md"), join(root, "README.md"), join(skill, "SKILL.md"), ...guides])(
  "every import in %s exists",
  (file) => {
    const missing: string[] = [];
    for (const [, list, from] of readFileSync(file, "utf8").matchAll(
      /import (?:type )?\{([^}]*)\} from "(@tropicalhub\/kit-audit[^"]*)"/g,
    )) {
      for (const part of (list as string).split(",")) {
        const name = part
          .trim()
          .replace(/^type /, "")
          .split(" as ")[0] as string;
        if (name && !entries.get(from as string)?.has(name)) missing.push(`${name} from ${from}`);
      }
    }
    expect(missing).toEqual([]);
  },
);

it("every area with a guide is in the skill, so an agent finds it", () => {
  const index = readFileSync(join(skill, "SKILL.md"), "utf8");
  for (const guide of guides) expect(index).toContain(`references/${guide.split("/").pop()}`);
});
