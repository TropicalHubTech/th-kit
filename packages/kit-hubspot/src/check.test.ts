import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "./check.ts";
import { runCommand } from "./command.ts";
import type { MigrationVerdict } from "./migration.ts";

const NOW = Date.parse("2026-10-01T00:00:00Z");
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "kit-hubspot-check-"));
  folders.push(folder);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(folder, name, ".."), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
  return folder;
}

/** Runs `fix` over one source and returns it afterwards with what was reported. The default name is HubSpot evidence. */
function fixLine(line: string, name = "hubspot/a.ts") {
  const folder = project({ [name]: `${line}\n` });
  const { findings } = check([folder], { fix: true, now: NOW });
  return {
    after: readFileSync(join(folder, name), "utf8").trimEnd(),
    findings: findings.map((finding) => [finding.verdict, finding.fixed]),
  };
}

describe("--fix rewrites only proven paths", () => {
  const rewritten: [string, string][] = [
    [
      "get(`/crm/v3/objects/deals/${encodeURIComponent(String(id))}?${params}`);",
      "get(`/crm/objects/2026-09/deals/${encodeURIComponent(String(id))}?${params}`);",
    ],
    [
      'post("https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert", body);',
      'post("https://api.hubapi.com/crm/objects/2026-09/contacts/batch/upsert", body);',
    ],
    [
      "get(`/crm/v3/owners/${id}/?idProperty=userId`);",
      "get(`/crm/owners/2026-09/${id}/?idProperty=userId`);",
    ],
    [
      "put(`/crm/v4/objects/${from}/${a}/associations/default/${to}/${b}`);",
      "put(`/crm/objects/2026-09/${from}/${a}/associations/default/${to}/${b}`);",
    ],
    [
      "post(`/crm/v3/objects/${type}/batch/read`);",
      "post(`/crm/objects/2026-09/${type}/batch/read`);",
    ],
  ];
  for (const [before, after] of rewritten)
    test(before, () => {
      expect(fixLine(before)).toEqual({ after, findings: [["identical", true]] });
    });

  const left: [string, string, MigrationVerdict | "indirect"][] = [
    [
      "v3 associations have another shape",
      "get(`/crm/v3/objects/deals/${id}/associations/contacts`);",
      "changed",
    ],
    ["a base constant may be extended", "const OBJECTS = '/crm/v3/objects';", "changed"],
    [
      "a record constant used as a base",
      "const DEALS = '/crm/v3/objects/deals'; get(`${DEALS}/${id}/associations/x`);",
      "indirect",
    ],
    [
      "a property used as a base",
      "const api = { deals: '/crm/v3/objects/deals' }; get(`${api.deals}/${id}/associations/x`);",
      "indirect",
    ],
    [
      "a base is left even when everything known under it is identical",
      "const CONVERSATIONS = '/conversations/v3/conversations';",
      "unverified",
    ],
    ["a trailing slash before concatenation", "get('/crm/v3/owners/' + id);", "unverified"],
    ["concatenation may add anything", "get('/crm/v3/objects/deals/' + id + tail);", "changed"],
    ["one method of the path differs", "get('/crm/v3/properties/line_items');", "changed"],
    [
      "the date version on offer ends no later than the legacy one",
      "get('/crm/v3/lists/folders');",
      "short_lived",
    ],
    ["pipelines changed", "get('/crm/v3/pipelines/deals');", "changed"],
    ["no date-based version exists", "hubspot.post('/marketing/v3/forms');", "none"],
    ["no specification", "get('https://api.hubapi.com/email/public/v1/events');", "unverified"],
    ["a suffix glued to a segment", "get(`/crm/v3/objects/deals${suffix}`);", "unverified"],
  ];
  for (const [why, line, verdict] of left)
    test(why, () => {
      expect(fixLine(line)).toEqual({ after: line, findings: [[verdict, false]] });
    });
});

describe("--fix rewrites only a complete string handed to a request call", () => {
  const contacts = "https://api.hubapi.com/crm/v3/objects/contacts";
  const extended = "\nfetch(`${BASE}/${id}/associations/deals`);";
  const left: [why: string, source: string, name?: string][] = [
    ["a constant on its own line", `export const BASE =\n  "${contacts}";`],
    ["a wrapped constant extended later", `const BASE =\n  "${contacts}";${extended}`],
    ["a named export", `const BASE = "${contacts}";\nexport { BASE };`],
    ["a fallback", `const BASE = process.env.URL ?? "${contacts}";${extended}`],
    ["a ternary", `fetch(flag ? "${contacts}" : other);`],
    ["a concatenation", `fetch("${contacts}" + suffix);`],
    ["a value a function returns", "const path = (id) => `/crm/v3/objects/contacts/${id}`;"],
    ["a URL object that can be extended", `const url = new URL("${contacts}");`],
    ["a list joined later", `const parts = ["${contacts}", id];`],
    ["a comment", `// fetch("${contacts}")`],
    ["a block comment", `/*\n fetch("${contacts}")\n */`],
    ["a route of a server", 'app.get("/crm/v3/objects/contacts", listContacts);'],
    [
      "a route of a router named like a client",
      'const api = Router();\napi.get("/crm/v3/objects/contacts", listContacts);',
    ],
    [
      "a route of a framework instance",
      'const http = new Hono();\nhttp.get("/crm/v3/objects/contacts", listContacts);',
    ],
    ["a mock with a handler", `http.get("${contacts}", () => reply);`],
    ["a lookup that is no request", `routes.get("${contacts}");`],
    ["an expectation", `expect(url).toBe("${contacts}");`],
    [
      "Python, f-string over a base",
      `BASE = "${contacts}"\nrequests.get(f"{BASE}/{cid}/associations/deals")`,
      "hubspot.py",
    ],
    [
      "shell, a variable base",
      `BASE=${contacts}\ncurl "$BASE/$ID/associations/deals"`,
      "hubspot.sh",
    ],
    ["shell, a variable and more path", `curl "${contacts}/$ID/associations/deals"`, "hubspot.sh"],
    ["a settings file", `HUBSPOT_URL=${contacts}`, ".env.example"],
  ];
  for (const [why, source, name] of left)
    test(why, () => {
      const result = fixLine(source, name);
      expect(result.after).toBe(source);
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.findings.every(([, fixed]) => fixed === false)).toBe(true);
    });

  const calls: [why: string, source: string][] = [
    ["a later argument", "await request(token, 'post', '/crm/v3/objects/tasks', { properties });"],
    ["a typed call", 'await call<{ results?: Owner[] }>("owners read", "/crm/v3/owners", {});'],
    ["a wrapped argument", "await client.post(\n  '/crm/v3/objects/notes',\n  body,\n);"],
    ["a request object", 'await hubspotRequest({ method: "GET", url: "/crm/v3/owners" });'],
    [
      "a client on an object",
      "await deps.hubspot.patch(`/crm/v3/objects/deals/${id}`, { properties });",
    ],
    ["a callback around the call", "await retrying(() => get('/crm/v3/owners'));"],
  ];
  for (const [why, source] of calls)
    test(why, () => {
      const result = fixLine(source);
      expect(result.after).toContain("2026-09");
      expect(result.findings).toEqual([["identical", true]]);
    });
});

describe("what counts as HubSpot", () => {
  test("an app's own route is neither rewritten nor reported", () => {
    const line = 'app.get("/api/crm/v3/objects/contacts", listOurContacts);';
    expect(fixLine(line, "routes.ts")).toEqual({ after: line, findings: [] });
  });

  test("a comment naming HubSpot nearby does not make a route of the app count", () => {
    const line = '// syncs to hubspot\napp.post("/api/crm/v3/objects/contacts", save);';
    expect(fixLine(line, "routes.ts")).toEqual({ after: line, findings: [] });
    const proxied = 'fetch("/hubspot-proxy/crm/v3/objects/contacts");';
    expect(fixLine(proxied, "routes.ts").findings).toHaveLength(1);
  });

  test("another segment before the root is never rewritten, even in HubSpot code", () => {
    const line = 'hubspot.get("/api/crm/v3/objects/contacts");';
    expect(fixLine(line).after).toBe(line);
    const variable = "hubspot.get(`${prefix}/crm/v3/objects/contacts`);";
    expect(fixLine(variable).after).toBe(variable);
  });

  test("a call with no sign of HubSpot is listed for a person, not rewritten", () => {
    const line = 'get("/crm/v3/objects/contacts");';
    const result = fixLine(line, "gateway.ts");
    expect(result.after).toBe(line);
    expect(result.findings).toEqual([["indirect", false]]);
  });

  test("other vendors' versioned paths are not reported", () => {
    const folder = project({
      "google.ts": [
        "// sync HubSpot meetings into Google Calendar",
        "fetch(`${GOOGLE}/calendar/v3/calendars/${id}/events`);",
        "fetch(`${GA}/analytics/v3/data/ga`);",
        'fetch(GMAIL + "/email/v1/send");',
        "fetch(`${PIPEDRIVE}/deals/v1/x`);",
      ].join("\n"),
      "zoho.ts": "export const leads = () => fetch(`${ZOHO}/crm/v2/Leads`);",
    });
    expect(check([folder], { now: NOW }).findings).toEqual([]);
  });

  test("kit-hubspot-ignore silences the line below it, and is counted", () => {
    const folder = project({
      "hubspot.ts": '// kit-hubspot-ignore: replayed traffic\nget("/crm/v3/objects/contacts");',
    });
    const report = check([folder], { now: NOW });
    expect([report.findings.length, report.ignored]).toEqual([0, 1]);
  });

  test("a version further along the path is found", () => {
    const folder = project({
      "hubspot.ts": 'get("/crm/extensions/calling/v3/connection-statuses");',
    });
    expect(check([folder], { now: NOW }).findings.map((finding) => finding.path)).toEqual([
      "/crm/extensions/calling/v3/connection-statuses",
    ]);
  });
});

describe("files", () => {
  const io = { out: () => {}, error: () => {} };
  const call = 'fetch("https://api.hubapi.com/crm/v3/owners");\n';

  test("a file that is not UTF-8 is left byte for byte and reported", () => {
    const folder = project({ "b.ts": call });
    const bytes = Buffer.concat([
      Buffer.from("// caf"),
      Buffer.from([0xe9, 0x0a]),
      Buffer.from(call),
    ]);
    writeFileSync(join(folder, "a.ts"), bytes);
    const report = check([folder], { fix: true, now: NOW });
    expect(readFileSync(join(folder, "a.ts")).equals(bytes)).toBe(true);
    expect(report.skipped.map((entry) => entry.file)).toEqual([join(folder, "a.ts")]);
    expect(runCommand(["check", "--fix", folder], io, NOW)).toBe(1);
  });

  test("a byte order mark survives a rewrite", () => {
    const folder = project({ "a.ts": `\uFEFF${call}` });
    check([folder], { fix: true, now: NOW });
    const after = readFileSync(join(folder, "a.ts"));
    expect([...after.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(after.toString()).toContain("/crm/owners/2026-09");
  });

  test("a symbolic link given as the root is followed", () => {
    const folder = project({ "real/a.ts": call });
    symlinkSync(join(folder, "real"), join(folder, "link"));
    expect(check([join(folder, "link")], { now: NOW }).findings).toHaveLength(1);
  });

  test("a link inside the tree that leads elsewhere is listed, one that stays inside is not", () => {
    const outside = project({ "a.ts": call });
    const folder = project({ "src/b.ts": "export {};" });
    symlinkSync(outside, join(folder, "src", "shared"));
    symlinkSync(join(folder, "src", "b.ts"), join(folder, "src", "again.ts"));
    const report = check([folder], { now: NOW });
    expect(report.skipped.map((entry) => entry.file)).toEqual([join(folder, "src", "shared")]);
  });

  test("a version held in a variable or joined on is listed as not read", () => {
    const folder = project({
      "hubspot/a.ts": [
        "get(`/crm/${V}/objects/contacts`);",
        "get(`/crm/${config.apiV}/objects/contacts`);",
        'get("https://api.hubapi.com/crm/" + "v3/objects/contacts");',
      ].join("\n"),
    });
    const report = check([folder], { now: NOW });
    expect(report.blindSpots.map((spot) => spot.line)).toEqual([1, 2, 3]);
  });

  test("whatever is left unchecked fails the command", () => {
    const runtime = project({ "hubspot.ts": "get(`/crm/${API_VERSION}/objects`);" });
    const large = project({ "a.ts": `// ${"x".repeat(2 * 1024 * 1024)}` });
    const empty = project({ "readme.md": "nothing to scan" });
    for (const folder of [runtime, large, empty])
      expect(runCommand(["check", folder], io, NOW)).toBe(1);
  });
});

describe("what is reported", () => {
  test("paths of other APIs are not HubSpot paths", () => {
    const folder = project({
      "a.ts": [
        'import { z } from "zod/v4/core";',
        'app.get("/api/v1/profile");',
        'post("/oauth/v1/token");',
        'get("https://cdn.example.com/files/v3/thing");',
      ].join("\n"),
    });
    expect(check([folder], { now: NOW }).findings).toEqual([]);
  });

  test("a path on another host is left alone even beside HubSpot code", () => {
    const line = 'get("https://api.other-vendor.com/settings/v3/users"); // hubspot';
    expect(fixLine(line)).toEqual({ after: line, findings: [] });
  });

  test("an ambiguous root counts once the code, not a comment, mentions HubSpot", () => {
    const comment = project({ "a.ts": '// hubspot\npost("/oauth/v1/token");' });
    expect(check([comment], { now: NOW }).findings).toEqual([]);
    const folder = project({
      "a.ts": 'import { post } from "./hubspot.ts";\npost("/oauth/v1/token");',
    });
    expect(check([folder], { now: NOW }).findings.map((f) => [f.path, f.line])).toEqual([
      ["/oauth/v1/token", 2],
    ]);
  });

  test("scanning writes nothing and prints no query string or surrounding code", () => {
    const line = 'get("/crm/v3/objects/contacts?hapikey=secret-value", { token: "other-secret" });';
    const folder = project({ "a.ts": line });
    let out = "";
    const code = runCommand(
      ["check", folder],
      { out: (t) => void (out += t), error: () => {} },
      NOW,
    );
    expect(code).toBe(1);
    expect(out).toContain("/crm/v3/objects/contacts  v3 ends September 2027");
    expect(out).toContain("-> /crm/objects/2026-09/contacts");
    expect(out).not.toContain("secret");
    expect(readFileSync(join(folder, "a.ts"), "utf8")).toBe(line);
  });

  test("a path the specs do not list as written is not called a base the code extends", () => {
    const folder = project({ "a.ts": 'hubspot.post("/settings/v3/users", body);' });
    const [finding] = check([folder], { now: NOW }).findings;
    expect(finding?.verdict).toBe("unverified");
    expect(finding?.replacement).toBe("/settings/users/2026-09");
    expect(finding?.note).toContain("no operation at exactly this path");
  });

  test("a date version is reported only in its last six months", () => {
    const folder = project({ "a.ts": 'get("/crm/objects/2026-09/contacts");' });
    expect(check([folder], { now: Date.parse("2027-08-31T00:00:00Z") }).findings).toEqual([]);
    const late = check([folder], { now: Date.parse("2027-09-01T00:00:00Z") }).findings;
    expect(late.map((finding) => finding.verdict)).toEqual(["ending"]);
  });

  test("what cannot be read is said, and dependencies and tests are told apart", () => {
    const folder = project({
      "src/a.ts": "get(`/crm/${API_VERSION}/objects`);",
      "src/b.ts": 'import { Client } from "@hubspot/api-client";',
      "src/c.ts": "expect(url).toMatch(/\\/crm\\/v3\\/objects/);",
      "src/a.test.ts": 'mock("/crm/v3/objects/contacts");',
      "node_modules/dependency/index.js": 'get("/crm/v3/objects/contacts");',
    });
    const report = check([folder], { now: NOW });
    expect(report.findings.map((finding) => finding.test)).toEqual([true]);
    expect(report.blindSpots).toHaveLength(3);
  });

  test("the exit code is 0 only when nothing is left to do", () => {
    const io = { out: () => {}, error: () => {} };
    const clean = project({ "hubspot.ts": 'get("/crm/v3/objects/contacts");' });
    expect(runCommand(["check", "--fix", clean], io, NOW)).toBe(0);
    expect(runCommand(["check", clean], io, NOW)).toBe(0);
    const manual = project({ "a.ts": 'get("/crm/v3/pipelines/deals");' });
    expect(runCommand(["check", "--fix", manual], io, NOW)).toBe(1);
    expect(runCommand(["check", join(manual, "missing")], io, NOW)).toBe(2);
    expect(runCommand(["check", "--force", manual], io, NOW)).toBe(2);
  });
});
