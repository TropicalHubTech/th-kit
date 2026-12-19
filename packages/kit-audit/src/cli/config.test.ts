import { gzipSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { DEFAULT_FORMAT_PROFILE, appendAuditBatch } from "../hubspot/index.ts";
import { runCli, type CliDeps } from "./cli.ts";
import { CONFIG_FILE } from "./config.ts";
import type { CliFileSystem } from "./files.ts";

const TOKEN = "pat-super-secret-token";
const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);

const legacyValue = (() => {
  const text = appendAuditBatch(
    "",
    {
      sessionId: "sess-aaaa1111",
      openedAt: T0,
      userId: "1",
      userName: "Bia",
      version: "1.0.0",
      screen: "1366x650",
      events: [{ n: 1, at: T0, kind: "open", text: "opened" }],
    },
    { now: T0, env: "staging" },
    DEFAULT_FORMAT_PROFILE,
  ).value;
  return `legacy-gzip:${gzipSync(Buffer.from(text)).toString("base64")}`;
})();

async function run(argv: string[], files: Record<string, string>, cwd = "/project/app") {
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
    readdir: async () => [],
  };
  const urls: string[] = [];
  let stdout = "";
  let stderr = "";
  const deps: CliDeps = {
    fetch: (async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ id: "7", properties: { trail: legacyValue } }), {
        status: 200,
      });
    }) as unknown as typeof fetch,
    env: { HUBSPOT_ACCESS_TOKEN: TOKEN },
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    exit: vi.fn(),
    cwd,
    fs,
    packageRoot: "/cli",
  };
  const code = await runCli(argv, deps);
  return { code, stdout, stderr, urls, store };
}

const config = JSON.stringify({
  readPrefixes: ["legacy-gzip:"],
  property: "trail",
  objectType: "contacts",
  "//note": "comments are ignored",
});

describe("project config", () => {
  it("reads legacy history without flags, found in a parent folder", async () => {
    const out = await run(["read", "7"], {
      [`/project/${CONFIG_FILE}`]: config,
    });
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("## sess-aaaa1111");
    expect(out.urls[0]).toContain("/objects/contacts/7?properties=trail");
  });

  it('reads the "th-audit" field of package.json; flags win over it', async () => {
    const files = {
      "/project/package.json": JSON.stringify({
        "th-audit": JSON.parse(config),
      }),
    };
    expect((await run(["read", "7"], files)).stdout).toContain("sess-aaaa1111");
    const flagged = await run(
      ["read", "7", "--property", "other", "--object-type", "deals"],
      files,
    );
    expect(flagged.urls[0]).toContain("/objects/deals/7?properties=other");
  });

  it("fails with a clear message on an invalid file, without the token", async () => {
    for (const bad of ["{nope", '{"title":3}', '{"unknown":1}', "[]"]) {
      const out = await run(["read", "7"], {
        [`/project/app/${CONFIG_FILE}`]: bad,
      });
      expect(out.code).toBe(1);
      expect(out.stderr).toContain(`/project/app/${CONFIG_FILE}`);
      expect(out.stdout + out.stderr).not.toContain(TOKEN);
      expect(out.urls).toEqual([]);
    }
    const invalidProfile = await run(["read", "7"], {
      [`/project/${CONFIG_FILE}`]: '{"compressedPrefix":"two words"}',
    });
    expect(invalidProfile.code).toBe(1);
    expect(invalidProfile.stderr).toContain("compressedPrefix");
  });
});

describe("th-audit init --config", () => {
  const target = `/project/app/${CONFIG_FILE}`;

  it("creates a valid example once and never overwrites it", async () => {
    const first = await run(["init", "--config"], {});
    const example = first.store.get(target) ?? "";
    expect(example).toContain('"//compressedPrefix"');
    const read = await run(["read", "7"], { [target]: example });
    expect(read.code).toBe(0);
    const second = await run(["init", "--config"], {
      [target]: '{"title":"X"}',
    });
    expect(second.stdout).toContain("já existe");
    expect(second.store.get(target)).toBe('{"title":"X"}');
  });

  it("--dry-run writes nothing", async () => {
    const out = await run(["init", "--config", "--dry-run"], {});
    expect(out.store.has(target)).toBe(false);
  });
});
