/**
 * Test and example kit: the synthetic device-health records of
 * `fixtures/device-health/` served by a fake HubSpot (object read and search),
 * and a runner for the CLI that captures what it prints. Not shipped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { runCli, type CliDeps } from "./cli.ts";
import type { CliFileSystem } from "./files.ts";

const FIXTURE_DIR = new URL("../../fixtures/device-health/", import.meta.url);

/** One fake HubSpot object. */
export type FakeObject = {
  objectId: string;
  modifiedAt: string;
  record: string;
};

/** Every synthetic record of `fixtures/device-health/`, by file name. */
export function deviceFixtures(): Map<string, FakeObject> {
  const files = new Map<string, FakeObject>();
  for (const name of readdirSync(FIXTURE_DIR).sort()) {
    if (!name.endsWith(".json")) continue;
    files.set(name, JSON.parse(readFileSync(new URL(name, FIXTURE_DIR), "utf8")) as FakeObject);
  }
  return files;
}

type SearchFilter = {
  propertyName: string;
  operator: string;
  value?: string;
  values?: string[];
};

/** A `fetch` that answers the object read and the object search for `objects`. */
export function fakeHubspot(objects: readonly FakeObject[], property = "auditoria"): typeof fetch {
  const respond = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    const found = /\/crm\/v3\/objects\/[^/]+\/([^/?]+)\?/.exec(path);
    if (found && !path.includes("/search")) {
      const object = objects.find((item) => item.objectId === found[1]);
      return object
        ? respond({
            id: object.objectId,
            properties: { [property]: object.record },
          })
        : new Response("{}", { status: 404 });
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      filterGroups: Array<{ filters: SearchFilter[] }>;
      after?: string;
      limit: number;
    };
    const filters = body.filterGroups[0]?.filters ?? [];
    const matches = objects
      .filter((object) =>
        filters.every((filter) => {
          if (filter.operator === "GTE") {
            return Date.parse(object.modifiedAt) >= Number(filter.value);
          }
          if (filter.operator === "IN") {
            return (filter.values ?? []).includes(object.objectId);
          }
          return true;
        }),
      )
      .sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
    const start = Number(body.after ?? 0);
    const page = matches.slice(start, start + body.limit);
    return respond({
      results: page.map((object) => ({
        id: object.objectId,
        properties: {
          [property]: object.record,
          hs_lastmodifieddate: object.modifiedAt,
        },
      })),
      ...(start + body.limit < matches.length
        ? { paging: { next: { after: String(start + body.limit) } } }
        : {}),
    });
  }) as typeof fetch;
}

/** What a CLI run printed. */
export type CliRun = {
  code: number;
  stdout: string;
  stderr: string;
  written: Map<string, string>;
};

/** Runs `th-audit` against fake objects, with an in-memory file system. */
export async function runDeviceCli(
  argv: string[],
  options: {
    objects?: readonly FakeObject[];
    files?: Record<string, string>;
    now?: number;
  } = {},
): Promise<CliRun> {
  let stdout = "";
  let stderr = "";
  const written = new Map<string, string>();
  const files = options.files ?? {};
  const fs: CliFileSystem = {
    readFile: async (path) => {
      const text = files[path] ?? written.get(path);
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    writeFile: async (path, text) => {
      written.set(path, text);
    },
    mkdir: async () => undefined,
    readdir: async () => {
      throw new Error("ENOENT");
    },
  };
  const deps: CliDeps = {
    fetch: fakeHubspot(options.objects ?? [...deviceFixtures().values()]),
    env: { HUBSPOT_ACCESS_TOKEN: "example-token-not-real" },
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    exit: () => undefined,
    cwd: "/project",
    fs,
    ...(options.now === undefined ? {} : { now: () => options.now as number }),
  };
  const code = await runCli(argv, deps);
  return { code, stdout, stderr, written };
}
