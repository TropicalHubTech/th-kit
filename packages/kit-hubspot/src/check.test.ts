import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** Runs `fix` over one source line and returns the line afterwards with what was reported. */
function fixLine(line: string) {
  const folder = project({ "a.ts": `${line}\n` });
  const { findings } = check([folder], { fix: true, now: NOW });
  return {
    after: readFileSync(join(folder, "a.ts"), "utf8").trimEnd(),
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
      "const THREADS = '/conversations/v3/conversations/threads';",
      "const THREADS = '/conversations/conversations/2026-09/threads';",
    ],
    [
      "post(`/crm/v3/objects/${type}/batch/read`);",
      "post(`/crm/objects/2026-09/${type}/batch/read`);",
    ],
  ];
  test("a path that is only prefixed by a host is complete", () => {
    const line = "const path = '/crm/v3/owners'; fetch(`${host}${path}?limit=1`);";
    expect(fixLine(line).findings).toEqual([["identical", true]]);
  });

  for (const [before, after] of rewritten)
    test(before, () => {
      expect(fixLine(before)).toEqual({ after, findings: [["identical", true]] });
    });

  const left: [string, string, MigrationVerdict][] = [
    [
      "v3 associations have another shape",
      "get(`/crm/v3/objects/deals/${id}/associations/contacts`);",
      "changed",
    ],
    ["a base constant may be extended", "const OBJECTS = '/crm/v3/objects';", "changed"],
    [
      "a record constant used as a base",
      "const DEALS = '/crm/v3/objects/deals'; get(`${DEALS}/${id}/associations/x`);",
      "changed",
    ],
    [
      "a property used as a base",
      "const api = { deals: '/crm/v3/objects/deals' }; get(`${api.deals}/${id}/associations/x`);",
      "changed",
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

  test("an ambiguous root counts once the file mentions HubSpot", () => {
    const folder = project({ "a.ts": '// hubspot\npost("/oauth/v1/token");' });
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
    const clean = project({ "a.ts": 'get("/crm/v3/objects/contacts");' });
    expect(runCommand(["check", "--fix", clean], io, NOW)).toBe(0);
    expect(runCommand(["check", clean], io, NOW)).toBe(0);
    const manual = project({ "a.ts": 'get("/crm/v3/pipelines/deals");' });
    expect(runCommand(["check", "--fix", manual], io, NOW)).toBe(1);
    expect(runCommand(["check", join(manual, "missing")], io, NOW)).toBe(2);
    expect(runCommand(["check", "--force", manual], io, NOW)).toBe(2);
  });
});
