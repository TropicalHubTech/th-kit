import { describe, expect, it } from "bun:test";
import { deviceFixtures, runDeviceCli, type FakeObject } from "./test-kit.ts";

const TITLE = "Registro de auditoria (formato 2)";

const bareObject = (lines: string[]): FakeObject => ({
  objectId: "1",
  modifiedAt: "2026-11-12T18:00:00.000Z",
  record: `${TITLE}\n\n## s1 · 04/11/2026 09:00:00 · usuário u1 · prod · v1.0.0 · - · eventos 2 · erros 0\n${lines.join("\n")}`,
});

const json = (stdout: string) => JSON.parse(stdout) as Record<string, any>;

describe("th-audit device", () => {
  it("shows a signal that was not collected as unavailable and never breaks", async () => {
    const out = await runDeviceCli(["device", "1"], {
      objects: [bareObject(["09:00:01 disp   perfil do dispositivo cpu=4"])],
    });
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("Classe: B (confiança 17%)");
    expect(out.stdout).toContain("INP p75 indisponível");
    expect(out.stdout).toContain("Gargalo provável: indisponível");
    expect(out.stdout).toContain("4 núcleos");
  });

  it("tells the weighted cause, the culprits and the baseline for a heavy user", async () => {
    const out = await runDeviceCli(["device", "7006", "--session", "s06-04"]);
    expect(out.stdout).toContain("Classe: D");
    expect(out.stdout).toContain("Gargalo provável: 100% dispositivo");
    expect(out.stdout).toContain("1. main.js");
    expect(out.stdout).toContain("save:");
  });

  it("says so when the object has no telemetry, and filters by user", async () => {
    const empty = await runDeviceCli(["device", "7006", "--user", "nobody"]);
    expect(empty.stdout).toContain("não tem telemetria de dispositivo para esse filtro");
    const some = json(
      (await runDeviceCli(["device", "7006", "--user", "user-06", "--json"])).stdout,
    );
    expect(some["version"]).toBe(1);
    expect(some["users"]).toHaveLength(1);
  });
});

describe("th-audit fleet", () => {
  it("limits the sessions to the days asked (both ends included)", async () => {
    const out = json(
      (await runDeviceCli(["fleet", "--from", "2026-11-03", "--to", "2026-11-06", "--json"]))
        .stdout,
    );
    expect(out["users"]).toHaveLength(12);
    expect(out["users"][0]).toMatchObject({ sessions: 2, versions: ["2.14.0"] });
    const day = json(
      (await runDeviceCli(["fleet", "--from", "2026-11-10", "--to", "2026-11-10", "--json"]))
        .stdout,
    );
    expect(day["users"][0]).toMatchObject({ sessions: 1, versions: ["2.15.0"] });
    const none = json(
      (await runDeviceCli(["fleet", "--from", "2026-11-07", "--to", "2026-11-08", "--json"]))
        .stdout,
    );
    expect(none["users"]).toEqual([]);
  });

  it("honors the object limit of the search and says it was cut", async () => {
    const out = json(
      (
        await runDeviceCli([
          "fleet",
          "--from",
          "2026-11-01",
          "--to",
          "2026-11-12",
          "--limit",
          "3",
          "--json",
        ])
      ).stdout,
    );
    expect(out["users"]).toHaveLength(3);
    expect(out["truncated"]).toBe(true);
  });

  it("searches only the ids given", async () => {
    const out = json(
      (
        await runDeviceCli([
          "fleet",
          "--from",
          "2026-11-01",
          "--to",
          "2026-11-12",
          "--ids",
          "7001,7002",
          "--json",
        ])
      ).stdout,
    );
    expect(out["users"].map((user: { user: string }) => user.user).sort()).toEqual([
      "user-01",
      "user-02",
    ]);
  });

  it("writes the CSV to the file and prints only the summary", async () => {
    const out = await runDeviceCli([
      "fleet",
      "--from",
      "2026-11-01",
      "--to",
      "2026-11-12",
      "--csv",
      "--sep",
      "|",
      "--out",
      "frota.csv",
    ]);
    expect(out.stdout).toContain("12 usuários gravados em frota.csv");
    const file = out.written.get("frota.csv") ?? "";
    expect(file.startsWith("\uFEFF")).toBe(true);
    expect(file.split("\r\n")[1]?.split("|")[0]).toBe("user-06");
  });

  it.each([
    [["fleet"], "Uso: th-audit fleet"],
    [["fleet", "--from", "2026-11-01"], "Informe --from e --to juntos."],
    [["fleet", "--from", "2026-13-01", "--to", "2026-11-02"], "--from pede uma data real"],
    [["fleet", "--from", "2026-11-05", "--to", "2026-11-01"], "--to não pode ser antes"],
    [
      ["fleet", "--since", "7d", "--from", "2026-11-01", "--to", "2026-11-02"],
      "--since não combina",
    ],
    [["fleet", "--since", "7d", "--sep", ";"], "--sep só vale com --csv"],
    [["fleet", "--since", "7d", "--csv", "--sep", "x"], "--sep aceita"],
    [["fleet", "--since", "7d", "--csv", "--json"], "Use só um"],
  ])("refuses a bad call (%#)", async (argv, message) => {
    const out = await runDeviceCli(argv);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain(message);
  });

  it("accepts --since relative to the clock", async () => {
    const out = json(
      (
        await runDeviceCli(["fleet", "--since", "2d", "--json"], {
          now: Date.UTC(2026, 10, 13),
        })
      ).stdout,
    );
    expect(out["users"][0]).toMatchObject({ sessions: 1 });
  });

  it("prints a self-contained HTML report on --html", async () => {
    const out = await runDeviceCli([
      "fleet",
      "--from",
      "2026-11-01",
      "--to",
      "2026-11-12",
      "--html",
    ]);
    expect(out.stdout.startsWith("<!doctype html>")).toBe(true);
    expect(out.stdout).toContain("user-06");
  });
});

describe("th-audit alerts", () => {
  const period = ["--from", "2026-11-01", "--to", "2026-11-12"];

  it("lists the alerts with the evidence and exits 0 when no level is asked", async () => {
    const out = await runDeviceCli(["alerts", ...period]);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("user-07 · aviso · memória crescendo");
    expect(out.stdout).toContain("Nada foi gravado no HubSpot");
  });

  it("exits 2 only when an alert reaches the level asked", async () => {
    const rules = JSON.stringify({
      inpStreak: { enabled: false },
      stalledTime: { enabled: false },
    });
    const files = { "/project/rules.json": rules };
    const warning = await runDeviceCli(
      ["alerts", ...period, "--rules", "rules.json", "--fail-on", "warning"],
      { files },
    );
    expect(warning.code).toBe(2);
    const critical = await runDeviceCli(
      ["alerts", ...period, "--rules", "rules.json", "--fail-on", "critical"],
      { files },
    );
    expect(critical.code).toBe(0);
    const everyone = await runDeviceCli(["alerts", ...period, "--fail-on", "critical"]);
    expect(everyone.code).toBe(2);
  });

  it("reports the failure in the JSON", async () => {
    const out = await runDeviceCli(["alerts", ...period, "--fail-on", "warning", "--json"]);
    expect(out.code).toBe(2);
    expect(json(out.stdout)).toMatchObject({ failed: true, failOn: "warning" });
  });

  it("a cut search is never a clean pass: `--fail-on` exits 3 and the JSON says the data is partial", async () => {
    const calm = ["alerts", ...period, "--ids", "7001", "--limit", "1", "--fail-on", "warning"];
    const out = await runDeviceCli(calm);
    expect(out.code).toBe(0);
    const cut = await runDeviceCli(
      [
        "alerts",
        ...period,
        "--limit",
        "2",
        "--rules",
        "rules.json",
        "--fail-on",
        "critical",
        "--json",
      ],
      {
        files: {
          "/project/rules.json": JSON.stringify({
            inpStreak: { enabled: false },
            stalledTime: { enabled: false },
          }),
        },
      },
    );
    expect(cut.code).toBe(3);
    expect(json(cut.stdout)).toMatchObject({
      incomplete: true,
      truncated: true,
      failed: false,
    });
    expect(json(cut.stdout)["scanned"]).toBeGreaterThan(0);
    const text = await runDeviceCli(["alerts", ...period, "--limit", "2"], {});
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("Há mais objetos no período");
  });

  it("has no alert in a calm period", async () => {
    const out = await runDeviceCli([
      "alerts",
      "--from",
      "2026-11-01",
      "--to",
      "2026-11-12",
      "--ids",
      "7001",
      "--fail-on",
      "warning",
    ]);
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("Nenhum alerta");
  });

  it.each([
    [["--fail-on", "error"], "--fail-on pede warning ou critical"],
    [["--rules", "missing.json"], "Não foi possível ler missing.json"],
    [["--rules", "bad.json"], "JSON inválido"],
    [["--rules", "wrong.json"], 'campo desconhecido "regras.other"'],
  ])("refuses a bad call (%#)", async (extra, message) => {
    const files = {
      "/project/bad.json": "{",
      "/project/wrong.json": '{"other":{}}',
    };
    const out = await runDeviceCli(["alerts", ...period, ...extra], { files });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain(message);
  });
});

describe("th-audit compare-versions", () => {
  it("compares the versions and calls the deploy worse", async () => {
    const out = json(
      (
        await runDeviceCli([
          "compare-versions",
          "--from",
          "2026-11-01",
          "--to",
          "2026-11-12",
          "--json",
        ])
      ).stdout,
    );
    expect(out["comparisons"][0]).toMatchObject({
      from: "2.14.0",
      to: "2.15.0",
      verdict: "worse",
    });
    const text = await runDeviceCli([
      "compare-versions",
      "--from",
      "2026-11-01",
      "--to",
      "2026-11-12",
    ]);
    expect(text.stdout).toContain("2.14.0 para 2.15.0: pior");
  });

  it("has nothing to compare inside one version", async () => {
    const out = json(
      (
        await runDeviceCli([
          "compare-versions",
          "--from",
          "2026-11-03",
          "--to",
          "2026-11-06",
          "--json",
        ])
      ).stdout,
    );
    expect(out["versions"]).toHaveLength(1);
    expect(out["comparisons"]).toEqual([]);
  });
});

describe("th-audit read with telemetry", () => {
  const record = (): string => deviceFixtures().get("user-06.json")?.record as string;

  it("keeps the timeline clean and adds one health line per session", async () => {
    const out = await runDeviceCli(["read", "7006"]);
    expect(out.stdout).not.toMatch(/\d\d:\d\d:\d\d (disp|bench|saude)/);
    expect(out.stdout.match(/ saúde: travado/g)).toHaveLength(4);
    expect(out.stdout).toContain("gargalo: dispositivo");
  });

  it("shows the telemetry lines on --health", async () => {
    const out = await runDeviceCli(["read", "7006", "--health"]);
    expect(out.stdout).toMatch(/\d\d:\d\d:\d\d saude/);
    expect(out.stdout).toMatch(/\d\d:\d\d:\d\d disp/);
  });

  it("brings the telemetry structured in the JSON, only for the sessions shown", async () => {
    const out = json((await runDeviceCli(["read", "7006", "--last", "1", "--json"])).stdout);
    expect(out["telemetry"]).toHaveLength(1);
    expect(out["telemetry"][0]).toMatchObject({
      sessionId: "s06-04",
      user: "user-06",
    });
    expect(out["telemetry"][0].health).toHaveLength(24);
    expect(out["telemetry"][0].summary.deviceClass).toBe("D");
    expect(record()).toContain("saude");
  });

  it("does not add a health line to a session without telemetry", async () => {
    const plain = `${TITLE}\n\n## s1 · 04/11/2026 09:00:00 · usuário u1 · prod · v1.0.0 · - · eventos 1 · erros 0\n09:00:00 abre   tela`;
    const out = await runDeviceCli(["read", "1"], {
      objects: [{ objectId: "1", modifiedAt: "2026-11-12T18:00:00.000Z", record: plain }],
    });
    expect(out.stdout).not.toContain("saúde:");
  });
});
