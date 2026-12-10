import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SkillSource } from "./discover.ts";

export const BLOCK_START = "<!-- th-skills:start -->";
export const BLOCK_END = "<!-- th-skills:end -->";
const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"];

const oneLine = (text: string): string =>
  text
    .replace(/<!--|-->/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const TRIGGER_MAX = 100;

/** Short trigger from a description: one line, cut at a word boundary with an ellipsis. */
export function shortTrigger(description: string, max = TRIGGER_MAX): string {
  const text = oneLine(description);
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const boundary = cut.lastIndexOf(" ");
  const head = (boundary > 0 ? cut.slice(0, boundary) : text.slice(0, max)).replace(
    /[\s,;:.-]+$/,
    "",
  );
  return `${head}…`;
}

/** The managed block (markers included): one short line per skill, or null when there are none. */
export function renderBlock(skills: SkillSource[], folders: string[], eol = "\n"): string | null {
  if (skills.length === 0) return null;
  const paths = folders.map((folder) => `\`${folder}/<name>/SKILL.md\``).join(" or ");
  const lines = [
    BLOCK_START,
    "## Agent skills (@tropicalhub)",
    "",
    `Load a skill on demand: before a task that matches a trigger below, open ${paths} and follow it.`,
    "Managed by `th-skills install`; do not edit by hand, rerun the command.",
    "",
    ...skills.map(
      (skill) =>
        `- **${skill.name}** (\`${skill.packageName}@${skill.version}\`): ${shortTrigger(skill.description)}`,
    ),
    BLOCK_END,
  ];
  return lines.join(eol);
}

export type BlockChange = "updated" | "unchanged" | "malformed";

/** Pure: returns the new file content, replacing, adding or removing only the delimited block. */
export function applyBlock(
  content: string,
  block: string | null,
): { content: string; change: BlockChange } {
  const start = content.indexOf(BLOCK_START);
  const end = content.indexOf(BLOCK_END);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  if (start >= 0 !== end >= 0 || (start >= 0 && end < start))
    return { content, change: "malformed" };
  if (start >= 0) {
    const stop = end + BLOCK_END.length;
    let next: string;
    if (block === null) {
      const before = content.slice(0, start).replace(/(\r?\n)+$/, "");
      const after = content.slice(stop).replace(/^(\r?\n)+/, "");
      next =
        before === "" ? after : after === "" ? `${before}${eol}` : `${before}${eol}${eol}${after}`;
    } else next = content.slice(0, start) + block.replace(/\r?\n/g, eol) + content.slice(stop);
    return { content: next, change: next === content ? "unchanged" : "updated" };
  }
  if (block === null) return { content, change: "unchanged" };
  const body = content.replace(/(\r?\n)*$/, "");
  const next = `${body}${body === "" ? "" : eol + eol}${block.replace(/\r?\n/g, eol)}${eol}`;
  return { content: next, change: "updated" };
}

export interface InstructionFileResult {
  file: string;
  change: BlockChange;
}

/** Syncs the block into the AGENTS.md and CLAUDE.md that already exist in the project (never creates one). */
export function syncInstructionFiles(
  projectRoot: string,
  skills: SkillSource[],
  folders: string[],
  dryRun: boolean,
): InstructionFileResult[] {
  const results: InstructionFileResult[] = [];
  for (const name of INSTRUCTION_FILES) {
    const path = join(projectRoot, name);
    if (!existsSync(path)) continue;
    const original = readFileSync(path, "utf8");
    const eol = original.includes("\r\n") ? "\r\n" : "\n";
    const { content, change } = applyBlock(original, renderBlock(skills, folders, eol));
    if (change === "updated" && !dryRun) writeFileSync(path, content);
    results.push({ file: name, change });
  }
  return results;
}

/** True when an existing AGENTS.md or CLAUDE.md block differs from what `install` would write. */
export function instructionFilesStale(
  projectRoot: string,
  skills: SkillSource[],
  folders: string[],
): InstructionFileResult[] {
  return syncInstructionFiles(projectRoot, skills, folders, true).filter(
    (result) => result.change !== "unchanged",
  );
}
