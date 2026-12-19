import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import {
  compareVersions,
  ensureUpToDate,
  parseVersion,
  type UpdateDeps,
  type VersionInfo,
} from "./update.ts";

function setup(overrides: Partial<UpdateDeps> & { info?: VersionInfo | Error } = {}) {
  const warnings: string[] = [];
  const { info = { latest: "1.2.0" }, ...rest } = overrides;
  let cache: Awaited<ReturnType<UpdateDeps["readCache"]>>;
  const deps: UpdateDeps = {
    name: "@scope/cli",
    current: "1.0.0",
    env: {},
    isInteractive: true,
    now: () => 1_000_000,
    readCache: async () => cache,
    writeCache: async (entry) => {
      cache = entry;
    },
    lookup: vi.fn(async () => {
      if (info instanceof Error) throw info;
      return info;
    }),
    install: vi.fn(async () => true),
    rerun: vi.fn(async () => 0),
    warn: (message) => warnings.push(message),
    ...rest,
  };
  return { deps, warnings };
}

describe("versions", () => {
  it("parses and compares", () => {
    expect(parseVersion("v1.2.3-beta.1")).toEqual([1, 2, 3]);
    expect(parseVersion("nope")).toBeUndefined();
    expect(compareVersions("1.2.3", "1.10.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("x", "1.0.0")).toBeUndefined();
  });
});

describe("ensureUpToDate", () => {
  it("installs the newer version and reruns the command with it", async () => {
    const { deps } = setup({ rerun: vi.fn(async () => 7) });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: false, code: 7 });
    expect(deps.install).toHaveBeenCalledWith("@scope/cli");
  });

  it("proceeds when already on the latest version", async () => {
    const { deps } = setup({ info: { latest: "1.0.0" } });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
    expect(deps.install).not.toHaveBeenCalled();
  });

  it("is off for CI, the opt-out variable and the rerun guard", async () => {
    for (const env of [{ CI: "true" }, { TH_AUDIT_NO_UPDATE: "1" }, { TH_AUDIT_UPDATED: "1" }]) {
      const { deps } = setup({ env });
      expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
      expect(deps.lookup).not.toHaveBeenCalled();
    }
  });

  it("only warns when there is no terminal", async () => {
    const { deps, warnings } = setup({ isInteractive: false });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
    expect(deps.install).not.toHaveBeenCalled();
    expect(warnings.join()).toContain("npm install -g @scope/cli@latest");
  });

  it("keeps working when the lookup fails or hangs", async () => {
    const failing = setup({ info: new Error("offline") });
    expect(await ensureUpToDate(failing.deps)).toEqual({ proceed: true });

    vi.useFakeTimers();
    const hanging = setup({ lookup: () => new Promise(() => {}) });
    const pending = ensureUpToDate(hanging.deps);
    await vi.advanceTimersByTimeAsync(3100);
    expect(await pending).toEqual({ proceed: true });
    vi.useRealTimers();
  });

  it("keeps working when the optional update fails", async () => {
    const { deps, warnings } = setup({ install: vi.fn(async () => false) });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
    expect(warnings.at(-1)).toContain("Não consegui atualizar");
  });

  it("stops when below the minimum and the update fails, even without a terminal", async () => {
    const { deps, warnings } = setup({
      info: { latest: "1.2.0", minimum: "1.1.0" },
      isInteractive: false,
      install: vi.fn(async () => {
        throw new Error("EACCES");
      }),
    });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: false, code: 1 });
    expect(warnings.at(-1)).toContain("mínima: 1.1.0");
  });

  it("looks up once a day", async () => {
    const { deps } = setup({ info: { latest: "1.0.0" } });
    await ensureUpToDate(deps);
    await ensureUpToDate(deps);
    expect(deps.lookup).toHaveBeenCalledTimes(1);
    const later = { ...deps, now: () => 1_000_000 + 25 * 3600 * 1000 };
    await ensureUpToDate(later);
    expect(deps.lookup).toHaveBeenCalledTimes(2);
  });
});

describe("ensureUpToDate resilience", () => {
  it("does not repeat a failed lookup within the interval", async () => {
    let cache: unknown;
    const { deps } = setup({
      info: new Error("offline"),
      readCache: async () => cache,
      writeCache: async (entry) => {
        cache = entry;
      },
    });
    await ensureUpToDate(deps);
    await ensureUpToDate(deps);
    expect(deps.lookup).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a failed install within the interval", async () => {
    let cache: unknown;
    const { deps } = setup({
      install: vi.fn(async () => false),
      readCache: async () => cache,
      writeCache: async (entry) => {
        cache = entry;
      },
    });
    await ensureUpToDate(deps);
    await ensureUpToDate(deps);
    expect(deps.install).toHaveBeenCalledTimes(1);
  });

  it("ignores a malformed cache and a malformed registry answer", async () => {
    const { deps } = setup({
      readCache: async () => ({ checkedAt: 1_000_000, info: { latest: 5 } }),
      info: { latest: 7 } as unknown as VersionInfo,
    });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
    expect(deps.lookup).toHaveBeenCalledTimes(1);
    expect(deps.install).not.toHaveBeenCalled();
  });

  it("proceeds with the current version when the rerun cannot start", async () => {
    const { deps } = setup({ rerun: vi.fn(async () => undefined) });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: true });
  });

  it("still stops below the minimum when the rerun cannot start", async () => {
    const { deps } = setup({
      info: { latest: "1.2.0", minimum: "1.1.0" },
      rerun: vi.fn(async () => undefined),
    });
    expect(await ensureUpToDate(deps)).toEqual({ proceed: false, code: 1 });
  });
});
