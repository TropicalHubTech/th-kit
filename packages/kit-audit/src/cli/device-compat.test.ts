import { formatLoadLine } from "../core/index.ts";
import { describe, expect, it } from "bun:test";
import { deviceFixtures, runDeviceCli, type CliRun, type FakeObject } from "./test-kit.ts";

const TITLE = "Registro de auditoria (formato 2)";
const HEADER = "## s1 · 04/11/2026 09:00:00 · usuário u1 · prod · v1.0.0 · - · eventos 4 · erros 0";
const PERIOD = ["--from", "2026-11-01", "--to", "2026-11-12"];

const record = (lines: string[]): FakeObject => ({
  objectId: "1",
  modifiedAt: "2026-11-12T18:00:00.000Z",
  record: `${TITLE}\n\n${HEADER}\n${lines.join("\n")}`,
});

const LOAD_LINE = formatLoadLine(
  {
    ttfb_ms: 210,
    load_ms: 1800,
    jsN: 24,
    jsMs: 4800,
    slowTop: [{ name: "/assets/app.js", ms: 1200 }],
  },
  "tempos da carga inicial",
);

const withPolicy = record([
  "09:00:01 disp   perfil do dispositivo cpu=4 coleta=perfil,saude,carga consent=on",
  `09:00:02 saude  ${LOAD_LINE}`,
  "09:01:00 saude  saúde do dispositivo t0=0 secs=60 inp75_ms=200 fps=50",
]);

// A record written before the policy and the load line existed.
const oldRecord = record([
  "09:00:01 disp   perfil do dispositivo cpu=4",
  "09:01:00 saude  saúde do dispositivo t0=0 secs=60 inp75_ms=200 fps=50",
]);

const json = (run: CliRun) => JSON.parse(run.stdout) as Record<string, any>;

describe("collection policy and initial load in the CLI", () => {
  it("shows what was collected, the consent and the initial load", async () => {
    const text = await runDeviceCli(["device", "1"], { objects: [withPolicy] });
    expect(text.stdout).toContain("coleta: perfil, saude, carga · consent: on");
    expect(text.stdout).toContain("primeiro byte 210 ms");
    expect(text.stdout).toContain("scripts 24 (4.800 ms)");
    const user = json(await runDeviceCli(["device", "1", "--json"], { objects: [withPolicy] }))[
      "users"
    ][0];
    expect(user.collection).toEqual({
      groups: ["perfil", "saude", "carga"],
      consent: "on",
    });
    expect(user.load).toMatchObject({ ttfb_ms: 210, jsN: 24 });
    expect(user.windows).toBe(1);
  });

  it("shows the policy per user in the fleet and in the read summary", async () => {
    const fleet = json(
      await runDeviceCli(["fleet", ...PERIOD, "--json"], {
        objects: [withPolicy],
      }),
    );
    expect(fleet["users"][0].collection.groups).toContain("carga");
    const html = await runDeviceCli(["fleet", ...PERIOD, "--html"], {
      objects: [withPolicy],
    });
    expect(html.stdout).toContain("coleta: perfil, saude, carga · consent: on");
    const read = await runDeviceCli(["read", "1"], { objects: [withPolicy] });
    expect(read.stdout).toContain("coleta: perfil, saude, carga · consent: on");
  });
});

describe("compatibility checklist: a record without any new line", () => {
  const commands: Array<[string, string[]]> = [
    ["device", ["device", "1"]],
    ["device --json", ["device", "1", "--json"]],
    ["fleet", ["fleet", ...PERIOD]],
    ["fleet --json", ["fleet", ...PERIOD, "--json"]],
    ["fleet --html", ["fleet", ...PERIOD, "--html"]],
    ["fleet --csv", ["fleet", ...PERIOD, "--csv"]],
    ["alerts", ["alerts", ...PERIOD]],
    ["compare-versions", ["compare-versions", ...PERIOD]],
    ["read", ["read", "1"]],
    ["read --health", ["read", "1", "--health"]],
    ["read --json", ["read", "1", "--json"]],
  ];

  it.each(commands)("%s runs and says the policy was not registered", async (_name, argv) => {
    const run = await runDeviceCli(argv, { objects: [oldRecord] });
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    // These outputs do not carry the policy (the CSV keeps its columns; the text table is narrow).
    const showsPolicy =
      argv[0] === "device" ||
      argv[0] === "read" ||
      argv.includes("--json") ||
      argv.includes("--html");
    if (!showsPolicy || argv[0] === "compare-versions") return;
    if (argv.includes("--json")) {
      const body = json(run);
      const user = body["users"]?.[0] ?? body["telemetry"]?.[0]?.summary;
      expect(user.collection).toBeNull();
      expect(user.load).toBeNull();
      return;
    }
    expect(run.stdout).toContain("política não registrada");
  });

  it("shows the missing initial load as unavailable", async () => {
    const run = await runDeviceCli(["device", "1"], { objects: [oldRecord] });
    expect(run.stdout).toMatch(/Carga inicial\n {2}indisponível/);
  });

  it("does not break on any of the existing synthetic records", async () => {
    const objects = [...deviceFixtures().values()];
    for (const argv of [
      ["fleet", ...PERIOD, "--json"],
      ["fleet", ...PERIOD, "--html"],
      ["alerts", ...PERIOD],
      ["compare-versions", ...PERIOD, "--json"],
    ]) {
      const run = await runDeviceCli(argv, { objects });
      expect(run.code).toBe(0);
    }
    for (const object of objects) {
      const run = await runDeviceCli(["device", object.objectId], {
        objects: [object],
      });
      expect(run.code).toBe(0);
      expect(run.stdout).toContain("política não registrada");
    }
  });
});
