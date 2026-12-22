import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SCOPE } from "./catalog.ts";
import type { Plan } from "./plan.ts";
import { foldersUp } from "./project.ts";
import type { Project } from "./project.ts";

export type InstallEvent =
  /** The files of a kit reached node_modules. The package manager may still be working. */
  | { type: "arrived"; slug: string; version: string }
  /** The package manager ended well and the guides for coding agents are being copied. */
  | { type: "guides" }
  /** One line the package manager printed. */
  | { type: "output"; line: string };

export interface InstallReport {
  status: "installed" | "failed" | "cancelled";
  plan: Plan;
  /** The version of each kit now in node_modules. */
  versions: ReadonlyMap<string, string>;
  /** How many guides for coding agents the project has now; null when they were not asked for. */
  guides: number | null;
  /** What went wrong, in words for the person. Guides can fail after the kits went in. */
  problem: string | null;
  /** The last lines of the package manager, to show when it failed. */
  output: readonly string[];
}

export interface RunningInstall {
  finished: Promise<InstallReport>;
  /** Stops the package manager. `finished` then answers `cancelled`. */
  cancel(): void;
}

const ARRIVAL_CHECK_MS = 60;
const OUTPUT_LINES_KEPT = 40;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

function installedVersion(project: Project, slug: string): string | null {
  for (const folder of foldersUp(project.dir)) {
    const path = join(folder, "node_modules", SCOPE, slug, "package.json");
    if (!existsSync(path)) continue;
    try {
      return (JSON.parse(readFileSync(path, "utf8")) as { version: string }).version;
    } catch {
      return null; // Still being written.
    }
  }
  return null;
}

async function copyGuides(project: Project): Promise<{ count: number; problem: string | null }> {
  const { defaultOptions, installSkills } = await import("@tropicalhub/skills");
  const result = installSkills(defaultOptions(project.dir));
  const refused = result.actions.filter((action) => action.kind === "refused");
  const problem =
    result.errors[0] ??
    (refused.length > 0
      ? `${refused.length} guide(s) not copied: a folder of yours has the same name (${refused.map((action) => action.skill).join(", ")}).`
      : null);
  return { count: result.discovery.skills.length, problem };
}

/** Runs the plan in the project, telling what happens as it happens. It never throws: the report says how it ended. */
export function startInstall(
  project: Project,
  plan: Plan,
  options: { guides: boolean; onEvent?: (event: InstallEvent) => void },
): RunningInstall {
  const onEvent = options.onEvent ?? (() => {});
  const versions = new Map<string, string>();
  const output: string[] = [];
  let isCancelled = false;

  const checkArrivals = (): void => {
    for (const { slug } of plan.kits) {
      if (versions.has(slug)) continue;
      const version = installedVersion(project, slug);
      if (!version) continue;
      versions.set(slug, version);
      onEvent({ type: "arrived", slug, version });
    }
  };
  const report = (
    status: InstallReport["status"],
    problem: string | null,
    guides: number | null = null,
  ): InstallReport => ({ status, plan, versions, guides, problem, output });

  if (plan.kits.length === 0 && !options.guides)
    return { finished: Promise.resolve(report("installed", null)), cancel: () => {} };

  let stop = (): void => {};
  const runManager = (): Promise<string | null> => {
    if (plan.kits.length === 0) return Promise.resolve(null);
    const [program, ...args] = plan.command as [string, ...string[]];
    return new Promise((resolve) => {
      const child = spawn(program, args, {
        cwd: project.dir,
        stdio: ["ignore", "pipe", "pipe"],
        // npm, pnpm and yarn are .cmd files on Windows. The arguments come from the catalog, never from the person.
        shell: process.platform === "win32",
      });
      stop = () => child.kill();
      const timer = setInterval(checkArrivals, ARRIVAL_CHECK_MS);
      for (const stream of [child.stdout, child.stderr]) {
        let rest = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          const lines = (rest + chunk).split(/[\r\n]+/);
          rest = lines.pop() ?? "";
          for (const raw of lines) keep(raw);
        });
        stream.on("end", () => keep(rest));
      }
      const end = (problem: string | null): void => {
        clearInterval(timer);
        resolve(problem);
      };
      child.on("error", (error: NodeJS.ErrnoException) =>
        end(
          error.code === "ENOENT"
            ? `${program} was not found. Install it, or run the command with the package manager you have.`
            : error.message,
        ),
      );
      child.on("close", (code) => end(code === 0 ? null : `${program} stopped with an error.`));
    });
  };
  const keep = (raw: string): void => {
    const line = raw.replace(ANSI, "").trimEnd();
    if (!line.trim()) return;
    output.push(line);
    if (output.length > OUTPUT_LINES_KEPT) output.shift();
    onEvent({ type: "output", line });
  };

  const run = async (): Promise<InstallReport> => {
    const problem = await runManager();
    if (isCancelled) return report("cancelled", null);
    if (problem) return report("failed", problem);
    checkArrivals();
    if (!options.guides) return report("installed", null);
    onEvent({ type: "guides" });
    try {
      const guides = await copyGuides(project);
      return report("installed", guides.problem, guides.count);
    } catch (error) {
      return report("installed", error instanceof Error ? error.message : String(error), 0);
    }
  };
  return {
    finished: run(),
    cancel: () => {
      isCancelled = true;
      stop();
    },
  };
}
