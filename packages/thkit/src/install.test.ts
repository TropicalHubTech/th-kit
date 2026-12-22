import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startInstall } from "./install.ts";
import type { InstallEvent } from "./install.ts";
import { makePlan } from "./plan.ts";
import type { Plan } from "./plan.ts";
import { findProject } from "./project.ts";
import type { Project } from "./project.ts";

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "thkit-"));
  created.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

function projectIn(dir: string, userAgent = ""): Project {
  const project = findProject(dir, userAgent);
  if (!project) throw new Error("the test folder has no project");
  return project;
}

/** The same plan, run by a script that stands in for the package manager. */
const withScript = (plan: Plan, script: string): Plan => ({
  ...plan,
  command: [process.execPath, "-e", script],
});

test("the kits go to the nearest package.json, with the package manager of the workspace", () => {
  const dir = folder({
    "package.json": { name: "root", workspaces: ["apps/*"] },
    "pnpm-lock.yaml": "",
    "apps/web/package.json": {
      name: "web",
      dependencies: { "@tropicalhub/kit-auth": "^0.3.0", react: "19" },
    },
    "apps/web/src/index.ts": "",
  });
  const web = projectIn(join(dir, "apps/web/src"));
  expect([web.name, web.packageManager, web.isWorkspaceRoot]).toEqual(["web", "pnpm", false]);
  expect([...web.installed]).toEqual([["kit-auth", "^0.3.0"]]);
  const root = projectIn(dir);
  expect(makePlan(root, ["kit-queue"]).command).toEqual([
    "pnpm",
    "add",
    "--workspace-root",
    "@tropicalhub/kit-queue",
  ]);
});

test("a project with no lockfile follows whoever started the command", () => {
  const dir = folder({ "package.json": { name: "app" } });
  expect(projectIn(dir, "npm/11.0.0 node/v24").packageManager).toBe("npm");
  expect(projectIn(dir).packageManager).toBe("bun");
});

test("a plan adds the kits used together, once, and leaves out what is already there", () => {
  const dir = folder({
    "package.json": { name: "app", dependencies: { "@tropicalhub/kit-ai": "^0.4.0" } },
  });
  const plan = makePlan(projectIn(dir), ["kit-eval", "kit-workflow", "kit-ai"]);
  expect(plan.kits.map((kit) => kit.slug)).toEqual(["kit-workflow", "kit-eval"]);
  expect(plan.addedAlong).toEqual([]);
  expect(plan.alreadyInstalled.map((kit) => kit.slug)).toEqual(["kit-ai"]);
  expect(makePlan(projectIn(dir), ["kit-mail"]).addedAlong.map((kit) => kit.slug)).toEqual([
    "kit-queue",
  ]);
});

test("a kit is told as arrived when its files are there, and the report carries the versions", async () => {
  const project = projectIn(folder({ "package.json": { name: "app" } }));
  const plan = withScript(
    makePlan(project, ["kit-queue"]),
    `await Bun.write("node_modules/@tropicalhub/kit-queue/package.json", '{"version":"9.9.9"}')`,
  );
  const events: InstallEvent[] = [];
  const report = await startInstall(project, plan, {
    guides: false,
    onEvent: (event) => events.push(event),
  }).finished;
  expect(report.status).toBe("installed");
  expect(events).toEqual([{ type: "arrived", slug: "kit-queue", version: "9.9.9" }]);
  expect(report.versions.get("kit-queue")).toBe("9.9.9");
});

test("a package manager that fails is a failure, with what it said", async () => {
  const project = projectIn(folder({ "package.json": { name: "app" } }));
  const plan = withScript(
    makePlan(project, ["kit-queue"]),
    `console.error("\\u001b[31merror\\u001b[0m: no such version"); process.exit(1)`,
  );
  const report = await startInstall(project, plan, { guides: true }).finished;
  expect([report.status, report.guides]).toEqual(["failed", null]);
  expect(report.output).toEqual(["error: no such version"]);
});

test("a package manager that is not on the machine is named", async () => {
  const project = projectIn(folder({ "package.json": { name: "app" } }));
  const plan = { ...makePlan(project, ["kit-queue"]), command: ["no-such-manager", "add"] };
  const report = await startInstall(project, plan, { guides: false }).finished;
  expect(report.status).toBe("failed");
  expect(report.problem).toContain("no-such-manager");
});

test("cancelling stops the package manager and says so", async () => {
  const project = projectIn(folder({ "package.json": { name: "app" } }));
  const plan = withScript(makePlan(project, ["kit-queue"]), "setInterval(() => {}, 1000)");
  const running = startInstall(project, plan, { guides: true });
  running.cancel();
  expect((await running.finished).status).toBe("cancelled");
});
