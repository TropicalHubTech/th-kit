import { describe, expect, it } from "bun:test";
import { runCli, type CliDeps } from "./cli.ts";
import type { CliFileSystem } from "./files.ts";
import { deviceFixtures, fakeHubspot, type FakeObject } from "./test-kit.ts";

const ARGV = ["calibrate", "--from", "2026-11-01", "--to", "2026-11-12", "--write"];
const CONFIG = "/project/th-audit.config.json";

/** Enough sessions for a proposal: the first fixture cloned under new users and sessions. */
function manyObjects(): FakeObject[] {
  const base = [...deviceFixtures().values()][0]!;
  return Array.from({ length: 40 }, (_, index) => {
    const tag = String(index).padStart(2, "0");
    return {
      ...base,
      objectId: `9${tag}`,
      record: base.record.replaceAll("user-01", `user-x${tag}`).replaceAll("s01-01", `sx${tag}-01`),
    };
  });
}

async function run(options: {
  files?: Record<string, string>;
  readFailure?: string;
  symlinks?: string[];
}) {
  const store = new Map(Object.entries(options.files ?? {}));
  const operations: string[] = [];
  let stderr = "";
  const fs: CliFileSystem = {
    readFile: async (path) => {
      if (path === options.readFailure) {
        throw Object.assign(new Error("EACCES: permission denied"), {
          code: "EACCES",
        });
      }
      const text = store.get(path);
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    writeFile: async (path, text) => {
      operations.push(`write ${path}`);
      store.set(path, text);
    },
    rename: async (from, to) => {
      operations.push(`rename ${to}`);
      store.set(to, store.get(from) ?? "");
      store.delete(from);
    },
    isSymlink: async (path) => options.symlinks?.includes(path) ?? false,
    mkdir: async () => undefined,
    readdir: async () => {
      throw new Error("ENOENT");
    },
  };
  const deps: CliDeps = {
    fetch: fakeHubspot(manyObjects()),
    env: { HUBSPOT_ACCESS_TOKEN: "example-token-not-real" },
    stdout: { write: () => undefined },
    stderr: { write: (text) => (stderr += text) },
    exit: () => undefined,
    cwd: "/project",
    fs,
  };
  const code = await runCli(ARGV, deps);
  return { code, stderr, store, operations };
}

describe("calibrate --write", () => {
  it("does not touch a config it could not read", async () => {
    const result = await run({
      files: { [CONFIG]: '{"title":"Keep"}' },
      readFailure: CONFIG,
    });
    expect(result.code).not.toBe(0);
    expect(result.operations).toEqual([]);
    expect(result.store.get(CONFIG)).toBe('{"title":"Keep"}');
  });

  it("replaces the config in one step, never writing the real file directly", async () => {
    const result = await run({ files: { [CONFIG]: '{"title":"Keep"}' } });
    expect(result.code).toBe(0);
    expect(result.operations).toHaveLength(2);
    expect(result.operations[0]).not.toBe(`write ${CONFIG}`);
    expect(result.operations[1]).toBe(`rename ${CONFIG}`);
    expect(JSON.parse(result.store.get(CONFIG)!)).toMatchObject({
      title: "Keep",
    });
  });

  it("refuses to write through a symbolic link", async () => {
    const result = await run({
      files: { [CONFIG]: '{"title":"Keep"}' },
      symlinks: [CONFIG],
    });
    expect(result.code).not.toBe(0);
    expect(result.operations).toEqual([]);
  });
});
