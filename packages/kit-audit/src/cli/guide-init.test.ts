import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { runCli, type CliDeps } from "./cli.ts";
import type { CliFileSystem } from "./files.ts";
import { INIT_BEGIN, INIT_END, POLICY_BEGIN, POLICY_END } from "./init-block.ts";

const TOKEN = "pat-super-secret-token";
const CLI_ROOT = "/cli";
const SKILL = "skills/tropicalhub-kit-audit";
const INSTALLED = "/project/node_modules/@tropicalhub/kit-audit";

function memoryFs(files: Record<string, string>) {
  const store = new Map(Object.entries(files));
  const fs: CliFileSystem = {
    readFile: async (path) => {
      const text = store.get(path);
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    writeFile: async (path, text) => {
      store.set(path, text);
    },
    mkdir: async () => undefined,
    readdir: async (path) => {
      const names = [...store.keys()]
        .filter((key) => key.startsWith(`${path}/`))
        .map((key) => key.slice(path.length + 1))
        .filter((name) => !name.includes("/"));
      if (names.length === 0) throw new Error(`ENOENT ${path}`);
      return names;
    },
  };
  return { fs, store };
}

async function run(argv: string[], files: Record<string, string>) {
  const { fs, store } = memoryFs(files);
  let stdout = "";
  let stderr = "";
  const fetchFake = vi.fn();
  const deps: CliDeps = {
    fetch: fetchFake as unknown as typeof fetch,
    env: { HUBSPOT_ACCESS_TOKEN: TOKEN },
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    exit: vi.fn(),
    cwd: "/project/app",
    fs,
    packageRoot: CLI_ROOT,
  };
  const code = await runCli(argv, deps);
  return { code, stdout, stderr, store, fetch: fetchFake };
}

const bundled = {
  [`${CLI_ROOT}/package.json`]: '{"version":"0.2.0"}',
  [`${CLI_ROOT}/${SKILL}/SKILL.md`]: "---\nname: tropicalhub-kit-audit\n---\nskill",
  [`${CLI_ROOT}/${SKILL}/references/browser.md`]: "# bundled browser",
  [`${CLI_ROOT}/${SKILL}/references/otel.md`]: "# bundled otel",
};

const installed = {
  [`${INSTALLED}/package.json`]: '{"version":"0.1.5"}',
  [`${INSTALLED}/${SKILL}/references/browser.md`]: "# installed browser",
};

describe("th-audit guide", () => {
  it("prints the guide of the version installed in a parent node_modules", async () => {
    const out = await run(["guide", "browser", "--json"], { ...bundled, ...installed });
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({
      version: 2,
      package: "@tropicalhub/kit-audit",
      packageVersion: "0.1.5",
      source: "installed",
      guide: "browser",
      content: "# installed browser",
    });
    expect(out.fetch).not.toHaveBeenCalled();
  });

  it("falls back to the guide of this command and says so on stderr", async () => {
    const out = await run(["guide", "browser"], bundled);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("# bundled browser");
    expect(out.stderr).toContain("não está instalado neste projeto");
  });

  it("answers to the names of when each area was a package", async () => {
    for (const name of ["@tropicalhub/audit-browser", "audit-browser"])
      expect((await run(["guide", name], bundled)).stdout).toContain("# bundled browser");
    const otel = await run(["guide", "audit-transport-otel"], bundled);
    expect(otel.stdout).toContain("# bundled otel");
  });

  it("lists the guides of the version in use", async () => {
    const own = await run(["guide", "--list", "--json"], bundled);
    expect(JSON.parse(own.stdout)).toEqual({
      version: 2,
      package: "@tropicalhub/kit-audit",
      packageVersion: "0.2.0",
      source: "bundled",
      guides: ["browser", "otel"],
    });
    const project = await run(["guide", "--list", "--json"], { ...bundled, ...installed });
    expect(JSON.parse(project.stdout)).toMatchObject({ source: "installed", guides: ["browser"] });
  });

  it("fails with the valid names for an unknown area, and never leaves the folder of the guides", async () => {
    for (const name of ["nope", "../SKILL"]) {
      const out = await run(["guide", name], bundled);
      expect(out.code).toBe(1);
      expect(out.stderr).toContain("browser, otel");
    }
  });
});

describe("th-audit init", () => {
  const target = "/project/app/AGENTS.md";

  it("creates the file, and a second run changes nothing", async () => {
    const first = await run(["init"], bundled);
    expect(first.code).toBe(0);
    const text = first.store.get(target) ?? "";
    expect(text.startsWith(INIT_BEGIN)).toBe(true);
    expect(text).toContain("npx -p @tropicalhub/kit-audit th-audit");
    expect(text).toContain(POLICY_BEGIN);
    expect(text).toContain("Decisão do projeto: ____");
    expect(text).toContain("CLI 0.2.0");
    const second = await run(["init"], { ...bundled, [target]: text });
    expect(second.stdout).toContain("sem mudanças em AGENTS.md");
    expect(second.store.get(target)).toBe(text);
  });

  it("appends after the existing text and updates a stale block in place", async () => {
    const appended = await run(["init", "--file", "CLAUDE.md"], {
      ...bundled,
      "/project/app/CLAUDE.md": "# Project\n\nown rules\n",
    });
    const text = appended.store.get("/project/app/CLAUDE.md") ?? "";
    expect(text.startsWith("# Project\n\nown rules\n\n")).toBe(true);
    const stale = `before\n${INIT_BEGIN}\nold\n${INIT_END}\nafter\n`;
    const updated = await run(["init"], { ...bundled, [target]: stale });
    expect(updated.stdout).toContain("atualizado AGENTS.md");
    const result = updated.store.get(target) ?? "";
    expect(result.startsWith("before\n")).toBe(true);
    expect(result.endsWith("\nafter\n")).toBe(true);
    expect(result).not.toContain("\nold\n");
  });

  it("keeps the edited policy and text outside the markers; updates only the fixed block", async () => {
    const first = await run(["init"], bundled);
    const generated = first.store.get(target) ?? "";
    const policyStart = generated.indexOf(POLICY_BEGIN);
    const policyEnd = generated.indexOf(POLICY_END) + POLICY_END.length;
    const editedPolicy = generated
      .slice(policyStart, policyEnd)
      .replace("Decisão do projeto: ____", "Decisão do projeto: manter o padrão");
    const edited =
      `# Mine\n\n` +
      generated.slice(0, policyStart).replace("Regras que", "Regras antigas que") +
      editedPolicy +
      "\n\nOutro texto\n";
    const second = await run(["init"], {
      ...bundled,
      [`${CLI_ROOT}/package.json`]: '{"version":"0.3.0"}',
      [target]: edited,
    });
    const result = second.store.get(target) ?? "";
    expect(second.code).toBe(0);
    expect(result).toContain(editedPolicy);
    expect(result.startsWith("# Mine\n\n")).toBe(true);
    expect(result.endsWith("\n\nOutro texto\n")).toBe(true);
    expect(result).toContain("CLI 0.3.0");
    expect(result).not.toContain("Regras antigas");
    expect(result.split(POLICY_BEGIN)).toHaveLength(2);
    expect(second.stdout).toContain("política do projeto preservada");
  });

  it("adds the policy once to a file that only had the old fixed block", async () => {
    const old = `before\n${INIT_BEGIN}\nold\n${INIT_END}\nafter\n`;
    const out = await run(["init"], { ...bundled, [target]: old });
    const result = out.store.get(target) ?? "";
    expect(result).toContain(POLICY_BEGIN);
    expect(result.endsWith("\nafter\n")).toBe(true);
    expect(out.stdout).toContain("política do projeto criada");
  });

  it("refuses broken policy markers without touching the file", async () => {
    const broken = `${POLICY_END}\nx\n${POLICY_BEGIN}\n`;
    const out = await run(["init"], { ...bundled, [target]: broken });
    expect(out.code).toBe(1);
    expect(out.store.get(target)).toBe(broken);
  });

  it("no longer states absolute rules about userId or personal data", async () => {
    const text = (await run(["init"], bundled)).store.get(target) ?? "";
    const fixed = text.slice(0, text.indexOf(POLICY_BEGIN));
    expect(fixed).not.toContain("não desligue o redator");
    expect(fixed).toContain("Padrões da lib");
  });

  it("--dry-run prints the block and writes nothing", async () => {
    const out = await run(["init", "--dry-run", "--skill"], bundled);
    expect(out.stdout).toContain("(simulação)");
    expect(out.stdout).toContain(INIT_BEGIN);
    expect(out.stdout).toContain(POLICY_BEGIN);
    expect(out.store.has(target)).toBe(false);
    expect(out.store.has("/project/app/.claude/skills/tropicalhub-kit-audit/SKILL.md")).toBe(false);
  });

  it("--skill copies the skill with its guides, once, and points at the old one", async () => {
    const folder = "/project/app/.claude/skills/tropicalhub-kit-audit";
    const first = await run(["init", "--skill"], bundled);
    expect(first.store.get(`${folder}/SKILL.md`)).toContain("name: tropicalhub-kit-audit");
    expect(first.store.get(`${folder}/references/browser.md`)).toBe("# bundled browser");
    expect(first.stdout).not.toContain("skill antiga");
    const second = await run(["init", "--skill"], {
      ...Object.fromEntries(first.store),
      "/project/app/.claude/skills/th-audit/SKILL.md": "old",
    });
    expect(second.stdout).toContain("sem mudanças em .claude/skills/tropicalhub-kit-audit");
    expect(second.stdout).toContain("skill antiga");
    expect(second.store.get("/project/app/.claude/skills/th-audit/SKILL.md")).toBe("old");
  });

  it("refuses unknown files and broken markers without touching the file", async () => {
    expect((await run(["init", "--file", "README.md"], bundled)).code).toBe(1);
    const broken = await run(["init"], {
      ...bundled,
      [target]: `${INIT_END}\nx\n${INIT_BEGIN}\n`,
    });
    expect(broken.code).toBe(1);
    expect(broken.store.get(target)).toBe(`${INIT_END}\nx\n${INIT_BEGIN}\n`);
  });

  it("never prints the token and never uses the network", async () => {
    const out = await run(["init", "--skill"], bundled);
    expect(out.stdout + out.stderr).not.toContain(TOKEN);
    expect(out.store.get(target)).not.toContain(TOKEN);
    expect(out.fetch).not.toHaveBeenCalled();
  });
});
