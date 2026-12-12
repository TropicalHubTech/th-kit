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

/** Runs `fix` over one source and returns it afterwards with what was reported. */
function fixLine(source: string, name = "a.ts") {
  const folder = project({ [name]: `${source}\n` });
  const { findings } = check([folder], { fix: true, now: NOW });
  return {
    after: readFileSync(join(folder, name), "utf8").trimEnd(),
    findings: findings.map((finding) => [finding.verdict, finding.fixed]),
  };
}

const API = "https://api.hubapi.com";
const OWNERS = `${API}/crm/v3/owners`;
const CONTACTS = `${API}/crm/v3/objects/contacts`;

describe("--fix rewrites a literal HubSpot URL passed straight to fetch or axios", () => {
  const rewritten: [string, string][] = [
    [`fetch("${OWNERS}");`, `fetch("${API}/crm/owners/2026-09");`],
    [
      `await fetch(\n  \`${API}/crm/v3/objects/deals/\${id}\`,\n  { method: "PATCH", headers, body },\n);`,
      `await fetch(\n  \`${API}/crm/objects/2026-09/deals/\${id}\`,\n  { method: "PATCH", headers, body },\n);`,
    ],
    [
      `fetch('${CONTACTS}/batch/upsert', { "method": "post", body: JSON.stringify({ inputs }) });`,
      `fetch('${API}/crm/objects/2026-09/contacts/batch/upsert', { "method": "post", body: JSON.stringify({ inputs }) });`,
    ],
    [
      `axios.get(\`${OWNERS}/\${id}?idProperty=userId\`, { headers });`,
      `axios.get(\`${API}/crm/owners/2026-09/\${id}?idProperty=userId\`, { headers });`,
    ],
    [
      `import axios from "axios";\nawait axios.post("${API}/crm/v3/objects/notes", body);`,
      `import axios from "axios";\nawait axios.post("${API}/crm/objects/2026-09/notes", body);`,
    ],
  ];
  for (const [before, after] of rewritten)
    test(before, () => {
      expect(fixLine(before)).toEqual({ after, findings: [["identical", true]] });
    });

  const extended = `\nfetch(\`\${BASE}/\${id}/associations/deals\`);`;
  const left: [why: string, source: string, name?: string][] = [
    [
      "a wrapper that extends its argument",
      `const fetchDeals = (base: string, id: string) => fetch(\`\${base}/\${id}/associations/deals\`);\nfetchDeals("${CONTACTS}", "1");`,
    ],
    [
      "a local get",
      `const get = (base: string) => fetch(base + "/1/associations/deals");\nget("${CONTACTS}");`,
    ],
    ["a factory", `const contacts = createHubspotResource("${CONTACTS}");`],
    ["a pager", `paginate("${CONTACTS}", (row) => row.id);`],
    ["a logger named like a request", `logHubspotRoute("${CONTACTS}");`],
    ["a route decorator", `class C {\n  @Get("${CONTACTS}")\n  list() {}\n}`],
    ["a route with a named handler", `api.get("${CONTACTS}", listHubspotContacts);`],
    ["a client of the app", `const { data } = await api.get("${CONTACTS}");`],
    ["a method called fetch", `this.fetch("${OWNERS}");`],
    ["a generic axios call", `axios.request("${OWNERS}");`],
    ["fetch declared here", `const fetch = traced(globalThis.fetch);\nfetch("${OWNERS}");`],
    ["fetch as a parameter", `const run = (fetch: Fetcher) => fetch("${OWNERS}");`],
    ["fetch imported", `import { fetch } from "./http.ts";\nfetch("${OWNERS}");`],
    ["fetch taken from an object", `const { fetch } = deps;\nfetch("${OWNERS}");`],
    ["axios made here", `const axios = createClient();\naxios.get("${OWNERS}");`],
    ["axios from elsewhere", `import axios from "./client.ts";\naxios.get("${OWNERS}");`],
    ["a concatenation", `fetch("${CONTACTS}" + suffix);`],
    ["a concat call", `fetch("${CONTACTS}/".concat(id));`],
    ["a ternary", `fetch(flag ? "${CONTACTS}" : other);`],
    ["options from elsewhere", `fetch("${OWNERS}", options);`],
    ["options spread", `fetch("${OWNERS}", { ...defaults });`],
    ["a method from a variable", `fetch("${OWNERS}", { method });`],
    ["a method the path does not have", `fetch("${OWNERS}", { method: "DELETE" });`],
    ["options changed on the way", `fetch("${OWNERS}", { method: "GET" } && retrying);`],
    ["a constant", `export const BASE =\n  "${CONTACTS}";`],
    ["a constant extended later", `const BASE = "${CONTACTS}";${extended}`],
    ["a path without a host", 'fetch("/crm/v3/owners");'],
    ["a variable host", "fetch(`https://${HOST}/crm/v3/owners`);"],
    ["a base variable", "fetch(`${BASE_URL}/crm/v3/owners`);"],
    ["a local stand-in", 'fetch("http://localhost:3000/crm/v3/owners");'],
    ["a comment", `// fetch("${OWNERS}")`],
    ["a block comment", `/*\n fetch("${OWNERS}")\n */`],
    ["Python", `requests.get("${OWNERS}")`, "a.py"],
    ["shell", `curl "${OWNERS}"`, "a.sh"],
    ["a settings file", `HUBSPOT_URL=${OWNERS}`, ".env.example"],
  ];
  for (const [why, source, name] of left)
    test(why, () => {
      const result = fixLine(source, name);
      expect(result.after).toBe(source);
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.findings.every(([, fixed]) => fixed === false)).toBe(true);
    });

  const verdicts: [why: string, path: string, verdict: MigrationVerdict][] = [
    [
      "v3 associations have another shape",
      "/crm/v3/objects/deals/1/associations/contacts",
      "changed",
    ],
    ["one method of the path differs", "/crm/v3/properties/line_items", "changed"],
    ["the date version ends no later than the legacy one", "/crm/v3/lists/folders", "short_lived"],
    ["no date-based version exists", "/marketing/v3/forms", "none"],
    ["no specification", "/email/public/v1/events", "unverified"],
    ["a trailing slash", "/crm/v3/owners/", "unverified"],
  ];
  for (const [why, path, verdict] of verdicts)
    test(why, () => {
      const source = `fetch("${API}${path}");`;
      expect(fixLine(source)).toEqual({ after: source, findings: [[verdict, false]] });
    });

  test("a suffix glued to a segment", () => {
    const source = `fetch(\`${API}/crm/v3/objects/deals\${suffix}\`);`;
    expect(fixLine(source)).toEqual({ after: source, findings: [["unverified", false]] });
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
    ["a.ts", 'fetch("https://api.hubapi.com" + "/crm/v3/owners");'],
  ];
  for (const [name, source] of reported)
    test(`is listed for a person: ${source}`, () => {
      const result = fixLine(source, name);
      expect(result.after).toBe(source);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]![1]).toBe(false);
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
    const clean = project({ "a.ts": `fetch("${CONTACTS}");` });
    expect(runCommand(["check", "--fix", clean], io, NOW)).toBe(0);
    expect(runCommand(["check", clean], io, NOW)).toBe(0);
    const manual = project({ "a.ts": 'get("/crm/v3/pipelines/deals");' });
    expect(runCommand(["check", "--fix", manual], io, NOW)).toBe(1);
    expect(runCommand(["check", join(manual, "missing")], io, NOW)).toBe(2);
    expect(runCommand(["check", "--force", manual], io, NOW)).toBe(2);
  });
});
