import { expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import type { InstallEvent, InstallReport } from "../install.ts";
import { createSession } from "../picker.ts";
import type { PickerOutcome, PickerSession } from "../picker.ts";
import type { Plan } from "../plan.ts";
import type { Project } from "../project.ts";
import { openPicker } from "./index.ts";

const project: Project = {
  dir: "/work/app",
  name: "app",
  packageManager: "bun",
  isWorkspaceRoot: false,
  installed: new Map([["kit-queue", "^0.3.0"]]),
};

interface FakeInstall {
  plan: Plan;
  guides: boolean;
  isCancelled: boolean;
  emit(event: InstallEvent): void;
  end(status: InstallReport["status"], problem?: string): void;
}

/** The real session, with an installation that the test conducts. */
async function open(options: { project?: Project | null; guides?: boolean } = {}) {
  const where = options.project === undefined ? project : options.project;
  const installs: FakeInstall[] = [];
  const session: PickerSession = {
    ...createSession(where),
    install(plan, { guides, onEvent }) {
      const { promise, resolve } = Promise.withResolvers<InstallReport>();
      const install: FakeInstall = {
        plan,
        guides,
        isCancelled: false,
        emit: (event) => onEvent?.(event),
        end: (status, problem) =>
          resolve({
            status,
            plan,
            versions: new Map(),
            guides: null,
            problem: problem ?? null,
            output: [],
          }),
      };
      installs.push(install);
      return {
        finished: promise,
        cancel: () => {
          install.isCancelled = true;
          install.end("cancelled");
        },
      };
    },
  };
  const screen = await createTestRenderer({ width: 100, height: 30, exitOnCtrlC: false });
  let outcome: PickerOutcome | null = null;
  const closed = openPicker(session, {
    animate: false,
    renderer: screen.renderer,
    guides: options.guides ?? true,
  }).then((value) => (outcome = value));
  const press = async (...keys: string[]): Promise<void> => {
    for (const key of keys) {
      if (key === "enter") screen.mockInput.pressEnter();
      else if (key === "ctrl+c") screen.mockInput.pressCtrlC();
      else await screen.mockInput.typeText(key);
      if (!screen.renderer.isDestroyed) await screen.renderOnce();
    }
  };
  await screen.renderOnce();
  return { closed, installs, press, isOpen: () => outcome === null };
}

/** Finds a kit by its name and stops on it, ready for the space bar. */
const find = (name: string): string[] => ["/", name, "enter"];

test("the chosen kits are installed with the ones used together, and the report comes out", async () => {
  const { press, installs, closed } = await open({ project: { ...project, installed: new Map() } });
  await press(...find("kit-mail"), " ", "enter");
  expect(installs[0]?.plan.kits.map((kit) => kit.slug)).toEqual(["kit-queue", "kit-mail"]);
  expect(installs[0]?.guides).toBe(true);
  installs[0]?.end("installed");
  expect(await closed).toMatchObject({ kind: "report", report: { status: "installed" } });
});

test("a kit the project already has cannot be chosen, and nothing starts without a choice", async () => {
  const { press, installs, isOpen, closed } = await open();
  await press(...find("kit-queue"), " ", "enter");
  expect([installs.length, isOpen()]).toEqual([0, true]);
  await press("ctrl+c");
  await closed;
});

test("leaving with kits chosen asks once before throwing the choice away", async () => {
  const { press, isOpen, closed } = await open();
  await press(...find("kit-slack"), " ", "q");
  expect(isOpen()).toBe(true);
  await press("q");
  expect(await closed).toEqual({ kind: "closed" });
});

test("ctrl+c during the installation stops the package manager", async () => {
  const { press, installs, closed } = await open();
  await press(...find("kit-slack"), " ", "enter", "ctrl+c");
  expect(installs[0]?.isCancelled).toBe(true);
  expect(await closed).toMatchObject({ kind: "report", report: { status: "cancelled" } });
});

test("a failure stays on the screen until the person has read it", async () => {
  const { press, installs, isOpen, closed } = await open({ guides: false });
  await press(...find("kit-slack"), " ", "enter");
  expect(installs[0]?.guides).toBe(false);
  installs[0]?.end("failed", "bun stopped with an error.");
  await Bun.sleep(0);
  expect(isOpen()).toBe(true);
  await press("enter");
  expect(await closed).toMatchObject({ kind: "report", report: { status: "failed" } });
});

test("with no project the choice comes out as a command", async () => {
  const { press, installs, closed } = await open({ project: null });
  await press(...find("kit-slack"), " ", "enter");
  const outcome = await closed;
  expect(installs).toHaveLength(0);
  expect(outcome.kind === "command" && outcome.plan.command).toEqual([
    "bun",
    "add",
    "@tropicalhub/kit-slack",
  ]);
});
