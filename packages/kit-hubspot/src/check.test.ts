import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, type CheckReport } from "./check.ts";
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

/** The verdict of every path found in one source. */
function verdictsOf(source: string, name = "a.ts"): string[] {
  return check([project({ [name]: `${source}\n` })], { now: NOW }).findings.map(
    (finding) => finding.verdict,
  );
}

const CONTACTS = "https://api.hubapi.com/crm/v3/objects/contacts";

describe("each call carries what is needed to fix it", () => {
  test("in JSON: file, line, path, verdict, replacement, end date and reason", () => {
    const folder = project({
      "a.ts": [
        "get(`/crm/v3/objects/deals/${id}?properties=a`);",
        'get("/crm/v3/pipelines/deals");',
        'get("/email/public/v1/events");',
      ].join("\n"),
    });
    let out = "";
    const io = { out: (text: string) => void (out += text), error: () => {} };
    runCommand(["check", "--json", folder], io, NOW);
    const { findings } = JSON.parse(out) as CheckReport;
    const file = join(folder, "a.ts");
    expect(
      findings.map((f) => [f.file, f.line, f.path, f.verdict, f.replacement, f.end.endsOn]),
    ).toEqual([
      [
        file,
        1,
        "/crm/v3/objects/deals/{}",
        "identical",
        "/crm/objects/2026-09/deals/{}",
        "2027-09-01",
      ],
      [file, 2, "/crm/v3/pipelines/deals", "changed", "/crm/pipelines/2026-09/deals", "2027-09-01"],
      [file, 3, "/email/public/v1/events", "unverified", null, "2027-09-01"],
    ]);
    expect(findings.every((finding) => finding.reason.length > 0)).toBe(true);
  });

  test("what is not the same under a path is named, in the reason and in changedBelow", () => {
    const folder = project({
      "a.ts": `const BASE = "${CONTACTS}";\nfetch(\`\${BASE}/\${id}/associations/deals\`);`,
      "b.ts": 'get("/crm/v3/objects/deals/{id}");\nget("/crm/v3/owners");',
    });
    const [base, record, owners] = check([folder], { now: NOW }).findings;
    expect(base?.verdict).toBe("identical");
    expect(base?.changedBelow).toEqual([
      "/crm/v3/objects/contacts/{}/associations/{}",
      "/crm/v3/objects/contacts/{}/associations/{}/{}/{}",
    ]);
    for (const below of base!.changedBelow) expect(base!.reason).toContain(below);
    expect(record?.changedBelow).toEqual([
      "/crm/v3/objects/deals/{}/associations/{}",
      "/crm/v3/objects/deals/{}/associations/{}/{}/{}",
    ]);
    expect(owners?.changedBelow).toEqual([]);
  });

  test("a long list under a path is cut in the reason and whole in changedBelow", () => {
    const [finding] = check([project({ "a.ts": 'const API = "/crm/v3";' })], { now: NOW }).findings;
    expect(finding!.changedBelow.length).toBeGreaterThan(20);
    expect(finding!.reason.length).toBeLessThan(600);
  });

  const moved: [string, string][] = [
    ["/crm/v3/owners/${id}/?idProperty=userId", "/crm/owners/2026-09/{}"],
    ["/crm/v3/objects/contacts/batch/upsert", "/crm/objects/2026-09/contacts/batch/upsert"],
    [
      "/crm/v4/objects/${from}/${a}/associations/default/${to}/${b}",
      "/crm/objects/2026-09/{}/{}/associations/default/{}/{}",
    ],
  ];
  for (const [legacy, replacement] of moved)
    test(`the version goes where HubSpot puts it: ${legacy}`, () => {
      const folder = project({ "a.ts": `get(\`${legacy}\`);` });
      const [finding] = check([folder], { now: NOW }).findings;
      expect([finding?.verdict, finding?.replacement]).toEqual(["identical", replacement]);
    });

  const verdicts: [why: string, source: string, verdict: MigrationVerdict][] = [
    [
      "v3 associations have another shape",
      "get(`/crm/v3/objects/deals/${id}/associations/contacts`);",
      "changed",
    ],
    ["one method of the path differs", 'get("/crm/v3/properties/line_items");', "changed"],
    [
      "the date version ends no later than the legacy one",
      'get("/crm/v3/lists/folders");',
      "short_lived",
    ],
    ["no date-based version exists", 'post("/marketing/v3/forms");', "none"],
    ["no specification", 'get("/email/public/v1/events");', "unverified"],
    ["a suffix glued to a segment", "get(`/crm/v3/objects/deals${suffix}`);", "unverified"],
    ["a base constant may be extended", 'const OBJECTS = "/crm/v3/objects";', "changed"],
    [
      "a base is not proven even when all under it is",
      'const C = "/conversations/v3/conversations";',
      "unverified",
    ],
    ["what is appended is not proven", 'get("/crm/v3/owners/" + id);', "unverified"],
  ];
  for (const [why, source, verdict] of verdicts)
    test(why, () => {
      expect(verdictsOf(source)).toEqual([verdict]);
    });
});

describe("what is HubSpot's", () => {
  const reported: [name: string, source: string][] = [
    ["a.ts", "fetch(`https://${HUBSPOT_HOST}/crm/v3/objects/contacts`);"],
    ["a.ts", "fetch(`https://${host}/contacts/v1/lists/all`, { headers });"],
    ["a.py", 'requests.get(f"https://{HUBSPOT_DOMAIN}/crm/v3/objects/contacts")'],
    ["a.go", 'u := fmt.Sprintf("%s/crm/v3/objects/contacts", base)'],
    ["a.py", 'requests.get("%s/crm/v3/objects/contacts" % BASE)'],
    ["a.sh", 'curl "$BASE_URL/crm/v3/objects/contacts"'],
    ["a.php", '$url = "$this->baseUrl/crm/v3/objects/contacts";'],
    ["b.php", '$client->get("$baseUrl/crm/v3/objects/contacts");'],
    ["a.ts", 'client.get("/contacts/v1/lists/all");'],
    ["a.ts", 'http.get("/crm-associations/v1/associations/1/HUBSPOT_DEFINED/3");'],
    ["a.ts", 'post("/oauth/v1/token");'],
    ["a.ts", 'app.get("/api/crm/v3/objects/contacts", listOurContacts);'],
    ["a.ts", `fetch("${CONTACTS}");`],
    ["a.ts", `// fetch("${CONTACTS}")`],
    [".env.example", `HUBSPOT_URL=${CONTACTS}`],
  ];
  for (const [name, source] of reported)
    test(`is listed: ${source}`, () => {
      expect(verdictsOf(source, name)).toHaveLength(1);
    });

  test("a literal host that is not HubSpot's silences the path", () => {
    const folder = project({
      "a.ts": [
        'fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events");',
        "fetch(`https://gmail.googleapis.com/gmail/email/v1/send`);",
        'fetch("https://api.pipedrive.com/deals/v1/x");',
        'fetch("https://www.zohoapis.com/crm/v2/Leads");',
        'get("https://api.other-vendor.com/settings/v3/users"); // hubspot',
        'get("https://example.com/shop/api/crm/v3/objects");',
      ].join("\n"),
    });
    expect(check([folder], { now: NOW }).findings).toEqual([]);
  });

  test("kit-hubspot-ignore silences the line below it, and is counted", () => {
    const folder = project({
      "a.ts": '// kit-hubspot-ignore: replayed traffic\nget("/crm/v3/objects/contacts");',
    });
    const report = check([folder], { now: NOW });
    expect([report.findings.length, report.ignored]).toEqual([0, 1]);
  });

  test("a version further along the path is found", () => {
    const folder = project({ "a.ts": 'get("/crm/extensions/calling/v3/connection-statuses");' });
    expect(check([folder], { now: NOW }).findings.map((finding) => finding.path)).toEqual([
      "/crm/extensions/calling/v3/connection-statuses",
    ]);
  });
});

describe("files", () => {
  const io = { out: () => {}, error: () => {} };
  const call = 'fetch("https://api.hubapi.com/crm/v3/owners");\n';

  test("a Latin-1 source is read, and a UTF-16 one is listed as not checked", () => {
    const folder = project({ "a.ts": "", "b.ts": "" });
    const accented = Buffer.concat([Buffer.from("// caf"), Buffer.from([0xe9, 0x0a])]);
    writeFileSync(join(folder, "a.ts"), Buffer.concat([accented, Buffer.from(call)]));
    writeFileSync(join(folder, "b.ts"), Buffer.from(`﻿${call}`, "utf16le"));
    const report = check([folder], { now: NOW });
    expect(report.findings.map((finding) => finding.file)).toEqual([join(folder, "a.ts")]);
    expect(report.skipped.map((entry) => entry.file)).toEqual([join(folder, "b.ts")]);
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

  test("--exclude leaves files and folders out, by path or glob", () => {
    const folder = project({
      "src/a.ts": "export {};",
      "src/big.json": `"${"x".repeat(2 * 1024 * 1024)}"`,
      "src/legacy/b.ts": 'fetch("/crm/v3/owners");',
      "public/app.min.js": 'fetch("/crm/v3/owners");',
    });
    expect(runCommand(["check", folder], io, NOW)).toBe(1);
    const excluded = ["--exclude", join(folder, "src/big.json"), "--exclude", "src/legacy"];
    expect(runCommand(["check", ...excluded, "--exclude", "**/*.min.js", folder], io, NOW)).toBe(0);
    expect(runCommand(["check", "--exclude"], io, NOW)).toBe(2);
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
        'get("https://cdn.example.com/files/v3/thing");',
      ].join("\n"),
    });
    expect(check([folder], { now: NOW }).findings).toEqual([]);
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
    expect(finding?.reason).toContain("no operation at exactly this path");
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
    const clean = project({ "a.ts": 'get("/crm/objects/2026-09/contacts");' });
    expect(runCommand(["check", clean], io, NOW)).toBe(0);
    const manual = project({ "a.ts": 'get("/crm/v3/pipelines/deals");' });
    expect(runCommand(["check", manual], io, NOW)).toBe(1);
    expect(runCommand(["check", join(manual, "missing")], io, NOW)).toBe(2);
    expect(runCommand(["check", "--force", manual], io, NOW)).toBe(2);
  });
});
