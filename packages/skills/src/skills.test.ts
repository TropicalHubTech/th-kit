import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyBlock, BLOCK_END, BLOCK_START, renderBlock } from "./agents-md.ts";
import type { SkillSource } from "./discover.ts";
import { checkSkills, defaultOptions, installSkills } from "./install.ts";
import type { SkillOptions } from "./install.ts";
import { findSkillDirs, validateSkillDir } from "./validate.ts";

let sandbox: string;
let project: string;

beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), "th-skills-test-")));
  project = join(sandbox, "project");
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true }));
  writeFileSync(join(project, "bun.lock"), "");
});
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

function write(path: string, content: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

function skillText(
  name: string,
  description = `Use when working with ${name}.`,
  body = "Do the thing.\n",
): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
}

/** Creates a package folder with skills; returns its path. */
function makePackage(
  where: string,
  shortName: string,
  version: string,
  skills: Record<string, string | Record<string, string>>,
): string {
  const dir = join(where, shortName);
  write(join(dir, "package.json"), JSON.stringify({ name: `@tropicalhub/${shortName}`, version }));
  for (const [name, files] of Object.entries(skills)) {
    const map = typeof files === "string" ? { "SKILL.md": files } : files;
    for (const [file, content] of Object.entries(map))
      write(join(dir, "skills", name, file), content);
  }
  return dir;
}

const hoisted = (): string => join(project, "node_modules", "@tropicalhub");
const options = (patch: Partial<SkillOptions> = {}): SkillOptions => ({
  ...defaultOptions(project),
  ...patch,
});
const claude = (name: string): string => join(project, ".claude", "skills", name);
const agents = (name: string): string => join(project, ".agents", "skills", name);

describe("discovery and install", () => {
  test("finds hoisted, symlinked and workspace packages and installs to both targets with a marker", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": { "SKILL.md": skillText("mail-usage"), "references/api.md": "# api\n" },
    });
    // pnpm/bun style: the scope entry is a symlink into a store
    const store = makePackage(join(project, "node_modules", ".store"), "kit-queue", "0.2.1", {
      "queue-usage": skillText("queue-usage"),
    });
    symlinkSync(store, join(hoisted(), "kit-queue"));
    // workspace member with its own node_modules
    makePackage(
      join(project, "apps", "web", "node_modules", "@tropicalhub"),
      "kit-react",
      "0.1.0",
      {
        "react-usage": skillText("react-usage"),
      },
    );
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name: "c", workspaces: ["apps/*"] }),
    );

    const result = installSkills({ ...options(), cwd: join(project, "apps", "web") });
    expect(result.ok).toBe(true);
    expect(result.discovery.skills.map((skill) => skill.name)).toEqual([
      "mail-usage",
      "queue-usage",
      "react-usage",
    ]);
    for (const name of ["mail-usage", "queue-usage", "react-usage"]) {
      expect(existsSync(join(claude(name), "SKILL.md"))).toBe(true);
      expect(existsSync(join(agents(name), "SKILL.md"))).toBe(true);
    }
    expect(readFileSync(join(claude("mail-usage"), "references", "api.md"), "utf8")).toBe(
      "# api\n",
    );
    const marker = JSON.parse(readFileSync(join(claude("mail-usage"), ".th-skills.json"), "utf8"));
    expect(marker).toMatchObject({
      managedBy: "th-skills",
      package: "@tropicalhub/kit-mail",
      version: "0.3.0",
      skill: "mail-usage",
    });
    expect(marker.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a second run changes nothing", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    installSkills(options());
    const again = installSkills(options());
    expect(again.actions.every((action) => action.kind === "unchanged")).toBe(true);
    expect(checkSkills(options()).ok).toBe(true);
  });

  test("dry run reports the plan and writes nothing", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    write(join(project, "AGENTS.md"), "# Project\n");
    const result = installSkills(options({ dryRun: true }));
    expect(result.actions.map((action) => action.kind)).toEqual(["installed", "installed"]);
    expect(existsSync(join(project, ".claude"))).toBe(false);
    expect(existsSync(join(project, ".agents"))).toBe(false);
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe("# Project\n");
  });

  test("--target limits the folders", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    installSkills(options({ target: "claude" }));
    expect(existsSync(claude("mail-usage"))).toBe(true);
    expect(existsSync(join(project, ".agents"))).toBe(false);
  });

  test("an updated package replaces only the managed folder, atomically and without leftovers", () => {
    const dir = makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage"),
    });
    installSkills(options());
    write(
      join(dir, "skills", "mail-usage", "SKILL.md"),
      skillText("mail-usage", "Use for new things."),
    );
    write(
      join(dir, "package.json"),
      JSON.stringify({ name: "@tropicalhub/kit-mail", version: "0.4.0" }),
    );
    const result = installSkills(options());
    expect(result.actions.map((action) => action.kind)).toEqual(["updated", "updated"]);
    expect(readFileSync(join(claude("mail-usage"), "SKILL.md"), "utf8")).toContain("new things");
    expect(readdirSync(join(project, ".claude", "skills"))).toEqual(["mail-usage"]);
  });

  test("never overwrites a folder the user made, unless --force", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    write(join(claude("mail-usage"), "SKILL.md"), "mine\n");
    const refused = installSkills(options());
    expect(refused.ok).toBe(false);
    expect(refused.actions.find((action) => action.folder === ".claude/skills")?.kind).toBe(
      "refused",
    );
    expect(readFileSync(join(claude("mail-usage"), "SKILL.md"), "utf8")).toBe("mine\n");
    expect(existsSync(join(agents("mail-usage"), "SKILL.md"))).toBe(true); // the other target still proceeds
    const forced = installSkills(options({ force: true }));
    expect(forced.ok).toBe(true);
    expect(readFileSync(join(claude("mail-usage"), "SKILL.md"), "utf8")).toContain("mail-usage");
  });

  test("prunes managed skills whose package left, and leaves user folders alone", () => {
    const dir = makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage"),
    });
    installSkills(options());
    write(join(claude("my-own"), "SKILL.md"), "mine\n");
    rmSync(dir, { recursive: true });
    const result = installSkills(options());
    expect(result.actions.filter((action) => action.kind === "pruned")).toHaveLength(2);
    expect(existsSync(claude("mail-usage"))).toBe(false);
    expect(readFileSync(join(claude("my-own"), "SKILL.md"), "utf8")).toBe("mine\n");
  });

  test("a declared package that is not installed yet keeps its committed skills, and says what to run", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    makePackage(hoisted(), "kit-old", "1.0.0", { "old-usage": skillText("old-usage") });
    write(join(project, "AGENTS.md"), "# Mine\n");
    write(
      join(project, "apps", "web", "package.json"),
      JSON.stringify({ name: "web", dependencies: { "@tropicalhub/kit-mail": "^0.3.0" } }),
    );
    installSkills(options());
    const instructions = readFileSync(join(project, "AGENTS.md"), "utf8");
    // A fresh clone: the skills are committed, node_modules is not.
    rmSync(join(project, "node_modules"), { recursive: true });
    const result = installSkills(options());
    expect(result.ok).toBe(true);
    expect(result.actions.find((action) => action.skill === "mail-usage")).toMatchObject({
      kind: "kept",
      detail: expect.stringContaining("@tropicalhub/kit-mail"),
    });
    expect(checkSkills(options()).ok).toBe(false);
    expect(existsSync(join(claude("mail-usage"), "SKILL.md"))).toBe(true);
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe(instructions);
    // Nobody declares this one any more.
    expect(existsSync(claude("old-usage"))).toBe(false);
  });

  test("two packages with the same skill name is a clear error and nothing is written", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { shared: skillText("shared") });
    makePackage(hoisted(), "kit-queue", "0.2.0", { shared: skillText("shared") });
    const result = installSkills(options());
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(/name conflict.*shared.*kit-mail.*kit-queue/s);
    expect(existsSync(join(project, ".claude"))).toBe(false);
  });

  test("ignores packages outside the @tropicalhub scope", () => {
    makePackage(join(project, "node_modules", "@other"), "pkg", "1.0.0", { x: skillText("x") });
    const result = installSkills(options());
    expect(result.discovery.skills).toEqual([]);
    expect(existsSync(join(project, ".claude"))).toBe(false);
  });

  test("a symlink inside a skill that points outside is refused, not copied", () => {
    const dir = makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage"),
    });
    write(join(sandbox, "outside.txt"), "private\n");
    symlinkSync(join(sandbox, "outside.txt"), join(dir, "skills", "mail-usage", "leak.txt"));
    const result = installSkills(options());
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain("outside the skill");
    expect(existsSync(join(project, ".claude"))).toBe(false);
  });

  test("a .claude folder that is a symlink out of the project is refused", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    mkdirSync(join(sandbox, "elsewhere"));
    symlinkSync(join(sandbox, "elsewhere"), join(project, ".claude"));
    const result = installSkills(options({ target: "claude" }));
    expect(result.ok).toBe(false);
    expect(readdirSync(join(sandbox, "elsewhere"))).toEqual([]);
  });

  test("--global writes under the home folder only", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    write(join(project, "AGENTS.md"), "# Project\n");
    const home = join(sandbox, "home");
    mkdirSync(home);
    const result = installSkills(options({ global: true, homeDir: home }));
    expect(result.ok).toBe(true);
    expect(existsSync(join(home, ".claude", "skills", "mail-usage", "SKILL.md"))).toBe(true);
    expect(existsSync(join(home, ".agents", "skills", "mail-usage", ".th-skills.json"))).toBe(true);
    expect(existsSync(join(project, ".claude"))).toBe(false);
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe("# Project\n");
  });
});

describe("check", () => {
  test("detects missing, modified, outdated and orphaned skills", () => {
    const dir = makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage"),
    });
    expect(checkSkills(options()).problems.map((problem) => problem.problem)).toEqual([
      "missing",
      "missing",
    ]);
    installSkills(options());
    expect(checkSkills(options()).ok).toBe(true);

    writeFileSync(join(claude("mail-usage"), "SKILL.md"), "tampered\n");
    expect(checkSkills(options()).problems).toEqual([
      expect.objectContaining({ folder: ".claude/skills", problem: "outdated" }),
    ]);
    installSkills(options());

    write(
      join(dir, "package.json"),
      JSON.stringify({ name: "@tropicalhub/kit-mail", version: "0.9.0" }),
    );
    expect(checkSkills(options()).problems.every((problem) => problem.problem === "outdated")).toBe(
      true,
    );
    installSkills(options());

    rmSync(dir, { recursive: true });
    expect(checkSkills(options()).problems.map((problem) => problem.problem)).toEqual([
      "orphan",
      "orphan",
    ]);
  });

  test("a user folder in the way is reported as blocked", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    write(join(claude("mail-usage"), "SKILL.md"), "mine\n");
    expect(checkSkills(options({ target: "claude" })).problems[0]?.problem).toBe("blocked");
  });
});

describe("AGENTS.md block", () => {
  test("is added to existing files only, updated without duplicating, and leaves the rest alone", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage", "Use for mail."),
    });
    write(join(project, "AGENTS.md"), "# Rules\n\nKeep this.\n");
    installSkills(options());
    const first = readFileSync(join(project, "AGENTS.md"), "utf8");
    expect(first.startsWith("# Rules\n\nKeep this.\n\n")).toBe(true);
    expect(first).toContain("**mail-usage** (`@tropicalhub/kit-mail@0.3.0`): Use for mail.");
    expect(existsSync(join(project, "CLAUDE.md"))).toBe(false);

    installSkills(options());
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe(first);

    write(
      join(hoisted(), "kit-mail", "package.json"),
      JSON.stringify({ name: "@tropicalhub/kit-mail", version: "0.4.0" }),
    );
    installSkills(options());
    const next = readFileSync(join(project, "AGENTS.md"), "utf8");
    expect(next.split(BLOCK_START)).toHaveLength(2);
    expect(next).toContain("kit-mail@0.4.0");
    expect(next).not.toContain("kit-mail@0.3.0");
  });

  test("--no-agents-md leaves the files untouched and the block is removed when no skills remain", () => {
    const dir = makePackage(hoisted(), "kit-mail", "0.3.0", {
      "mail-usage": skillText("mail-usage"),
    });
    write(join(project, "CLAUDE.md"), "# Claude\n");
    installSkills(options({ updateInstructionFiles: false }));
    expect(readFileSync(join(project, "CLAUDE.md"), "utf8")).toBe("# Claude\n");
    installSkills(options());
    expect(readFileSync(join(project, "CLAUDE.md"), "utf8")).toContain(BLOCK_START);
    rmSync(dir, { recursive: true });
    installSkills(options());
    expect(readFileSync(join(project, "CLAUDE.md"), "utf8")).toBe("# Claude\n");
  });

  test("check flags a missing or stale block", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    installSkills(options());
    write(join(project, "AGENTS.md"), "# Added later\n");
    expect(checkSkills(options()).problems).toEqual([
      expect.objectContaining({ problem: "instructions" }),
    ]);
  });

  test("unbalanced markers are never rewritten and CRLF files keep their line endings", () => {
    const broken = `# x\n${BLOCK_START}\nno end\n`;
    expect(applyBlock(broken, `${BLOCK_START}\nb\n${BLOCK_END}`)).toEqual({
      content: broken,
      change: "malformed",
    });
    const windows = applyBlock("# x\r\n", `${BLOCK_START}\nb\n${BLOCK_END}`);
    expect(windows.content).toBe(`# x\r\n\r\n${BLOCK_START}\r\nb\r\n${BLOCK_END}\r\n`);
  });
});

describe("validate", () => {
  const skillDir = (name: string, files: Record<string, string>): string => {
    for (const [file, content] of Object.entries(files))
      write(join(sandbox, "authoring", "skills", name, file), content);
    return join(sandbox, "authoring", "skills", name);
  };
  const errorsOf = (directory: string): string => validateSkillDir(directory).errors.join("\n");

  test("accepts a good skill with references and links in code fences ignored", () => {
    const dir = skillDir("good-skill", {
      "SKILL.md": skillText(
        "good-skill",
        "Use when testing.",
        "See [api](references/api.md) and [site](https://example.com).\n\n```md\n[nope](missing.md)\n```\n",
      ),
      "references/api.md": "# api\n",
    });
    expect(validateSkillDir(dir).errors).toEqual([]);
    expect(findSkillDirs(join(sandbox, "authoring"))).toEqual([dir]);
  });

  test("refuses a wrong name, empty description, long description and empty body", () => {
    expect(errorsOf(skillDir("folder-a", { "SKILL.md": skillText("other-name") }))).toContain(
      "must equal the folder name",
    );
    expect(errorsOf(skillDir("Bad_Name", { "SKILL.md": skillText("Bad_Name") }))).toContain(
      "kebab-case",
    );
    expect(
      errorsOf(skillDir("no-desc", { "SKILL.md": "---\nname: no-desc\n---\nbody\n" })),
    ).toContain("description");
    expect(
      errorsOf(skillDir("long-desc", { "SKILL.md": skillText("long-desc", "x".repeat(1025)) })),
    ).toContain("1025 characters");
    expect(
      errorsOf(skillDir("no-body", { "SKILL.md": "---\nname: no-body\ndescription: d\n---\n\n" })),
    ).toContain("body");
    expect(errorsOf(skillDir("no-front", { "SKILL.md": "# just markdown\n" }))).toContain(
      "frontmatter",
    );
  });

  test("reads quoted, folded and block descriptions, and flags an unquoted colon", () => {
    const folded = skillDir("folded", {
      "SKILL.md": "---\nname: folded\ndescription: >\n  Use when a\n  thing happens.\n---\nbody\n",
    });
    expect(validateSkillDir(folded)).toMatchObject({
      errors: [],
      description: "Use when a thing happens.",
    });
    const quoted = skillDir("quoted", {
      "SKILL.md": '---\nname: "quoted"\ndescription: "Use: always"\n---\nbody\n',
    });
    expect(validateSkillDir(quoted).description).toBe("Use: always");
    expect(
      errorsOf(
        skillDir("colon", {
          "SKILL.md": "---\nname: colon\ndescription: Use when: things\n---\nbody\n",
        }),
      ),
    ).toContain("quotes");
  });

  test("a link that is not a valid address is an error of that skill, not a crash of the command", () => {
    expect(
      errorsOf(skillDir("odd", { "SKILL.md": skillText("odd", "d", "[x](100%.md)\n") })),
    ).toContain('link "100%.md"');
  });

  test("refuses broken and escaping relative links, oversized files and obvious secrets", () => {
    expect(
      errorsOf(
        skillDir("broken", { "SKILL.md": skillText("broken", "d", "[x](references/none.md)\n") }),
      ),
    ).toContain("does not exist");
    write(join(sandbox, "authoring", "secret.md"), "x");
    expect(
      errorsOf(
        skillDir("escape", { "SKILL.md": skillText("escape", "d", "[x](../../secret.md)\n") }),
      ),
    ).toContain("leaves the skill folder");
    expect(
      errorsOf(skillDir("huge", { "SKILL.md": skillText("huge", "d", "line\n".repeat(600)) })),
    ).toContain("lines");
    expect(
      errorsOf(
        skillDir("leaky", { "SKILL.md": skillText("leaky", "d", "key AKIAABCDEFGHIJKLMNOP\n") }),
      ),
    ).toContain("AWS");
    expect(
      errorsOf(
        skillDir("leaky-ref", {
          "SKILL.md": skillText("leaky-ref"),
          "references/env.md": 'password = "hunter2hunter2hunter2"\n',
        }),
      ),
    ).toContain("references/env.md");
  });

  test("finds skills from a package folder", () => {
    const pkg = makePackage(join(sandbox, "authoring"), "kit-x", "1.0.0", {
      "x-usage": skillText("x-usage"),
      "y-usage": skillText("y-usage"),
    });
    expect(findSkillDirs(pkg).map((dir) => dir.split("/").at(-1))).toEqual(["x-usage", "y-usage"]);
  });
});

describe("command line", () => {
  const cli = join(import.meta.dir, "cli.ts");
  const run = (args: string[], cwd: string) => {
    const result = Bun.spawnSync(["bun", cli, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1" },
    });
    return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
  };

  test("exit codes: check 1 then 0, usage error 2, version and help 0, no color under NO_COLOR", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    expect(run(["check"], project).code).toBe(1);
    const installed = run(["install"], project);
    expect(installed.code).toBe(0);
    expect(installed.out).not.toContain("\u001b[");
    expect(run(["check"], project).code).toBe(0);
    expect(run(["bogus"], project).code).toBe(2);
    expect(run(["install", "--target", "nope"], project).code).toBe(2);
    expect(run(["--version"], project).out.trim()).toMatch(/^\d+\.\d+\.\d+/);
    expect(run(["--help"], project).out).toContain("th-skills validate");
    expect(run(["list"], project).out).toContain("mail-usage");
  });

  test("a postinstall that skips the devDependencies keeps their skills and exits 0, while check exits 1", () => {
    makePackage(hoisted(), "kit-mail", "0.3.0", { "mail-usage": skillText("mail-usage") });
    write(
      join(project, "package.json"),
      JSON.stringify({ name: "app", devDependencies: { "@tropicalhub/kit-mail": "^0.3.0" } }),
    );
    expect(run(["install"], project).code).toBe(0);
    rmSync(join(project, "node_modules"), { recursive: true });
    const again = run(["install"], project);
    expect(again.code).toBe(0);
    expect(again.out).toContain("kept      .claude/skills/mail-usage");
    expect(existsSync(join(claude("mail-usage"), "SKILL.md"))).toBe(true);
    expect(run(["check"], project).code).toBe(1);
  });

  test("validate exits 1 on a bad skill and 0 on a good one", () => {
    const good = join(sandbox, "authoring", "skills", "ok-skill");
    write(join(good, "SKILL.md"), skillText("ok-skill"));
    expect(run(["validate", good], sandbox).code).toBe(0);
    write(join(sandbox, "authoring", "skills", "bad-skill", "SKILL.md"), skillText("wrong"));
    expect(run(["validate", join(sandbox, "authoring")], sandbox).code).toBe(1);
  });
});

describe("managed block size", () => {
  const folders = [".claude/skills", ".agents/skills"];
  const longDescription = `Use when ${"working with a very detailed capability that needs many words to explain ".repeat(20)}end.`;
  const fakeSkills = (count: number): SkillSource[] =>
    Array.from({ length: count }, (_, index) => ({
      name: `skill-${index}`,
      description: longDescription,
      packageName: "@tropicalhub/pkg",
      version: "1.0.0",
      directory: `/x/${index}`,
      hash: "h",
    }));

  test("one line per skill: size grows linearly and stays small, however long the descriptions", () => {
    const small = renderBlock(fakeSkills(1), folders) ?? "";
    const big = renderBlock(fakeSkills(19), folders) ?? "";
    const perSkill = (big.length - small.length) / 18;
    expect(perSkill).toBeLessThan(200);
    expect(big.length).toBeLessThan(small.length + 19 * 200);
    expect(big.split("\n").filter((line) => line.startsWith("- ")).length).toBe(19);
    expect(big).not.toContain(longDescription);
  });

  test("cuts the trigger at a word boundary with an ellipsis, and keeps short descriptions whole", () => {
    const [skill] = fakeSkills(1);
    const line = (renderBlock([skill as SkillSource], folders) ?? "")
      .split("\n")
      .find((entry) => entry.startsWith("- ")) as string;
    const trigger = line.slice(line.indexOf("): ") + 3);
    expect(trigger.length).toBeLessThanOrEqual(101);
    expect(trigger.endsWith("…")).toBe(true);
    expect(trigger.slice(0, -1)).toBe(trigger.slice(0, -1).trim());
    expect(longDescription.startsWith(trigger.slice(0, -1))).toBe(true);
    expect(longDescription[trigger.length - 1]).toBe(" ");
    const short = renderBlock(
      [{ ...(skill as SkillSource), description: "Use when short." }],
      folders,
    );
    expect(short).toContain("): Use when short.\n");
  });

  test("tells the agent to load the skill file on demand and stays idempotent", () => {
    const block = renderBlock(fakeSkills(3), folders) as string;
    expect(block).toContain(".claude/skills/<name>/SKILL.md");
    expect(block).toContain(".agents/skills/<name>/SKILL.md");
    const first = applyBlock("# Mine\n\ntext\n", block);
    const second = applyBlock(first.content, block);
    expect(second.change).toBe("unchanged");
    expect(second.content.startsWith("# Mine\n\ntext\n")).toBe(true);
  });
});
