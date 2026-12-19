import fc from "fast-check";
import { describe, expect, it } from "bun:test";
import { deviceHealthPtBR } from "../locale/pt-br.ts";
import { HEALTH_LINE_MAX_CHARS } from "./degrade.ts";
import { expandCollection } from "./schema.ts";
import { fullDeviceProfile, fullHealthSummary } from "./test-kit/fixtures.ts";
import {
  DEVICE_LINE_MAX_CHARS,
  formatBenchLine,
  formatDeviceLine,
  LOAD_LINE_MAX_CHARS,
  formatHealthLine,
  formatHealthLines,
  formatLoadLine,
  parseBenchLine,
  parseDeviceLine,
  mergeHealthMore,
  parseHealthLine,
  parseHealthMoreLine,
  parseLoadLine,
} from "./lines.ts";

const everything = [
  "perfil",
  "bench",
  "saude",
  "mem",
  "travas",
  "resp",
  "fluidez",
  "vitais",
  "carga",
  "rede",
  "energia",
  "aba",
  "dom",
  "erros",
  "corr",
  "sonda",
];

describe("report counts on the health line", () => {
  it("round-trips `reports` as id and count, keeps only safe ids and at most three", () => {
    const line = formatHealthLine(
      {
        secs: 60,
        reports_n: 9,
        reports: [
          { name: "dep_PrefixedStorageInfo", n: 5 },
          { name: "int_NavigatorVibrate", n: 2 },
          { name: "ana@acme.com", n: 1 },
          { name: "dep_WebSQL", n: 1 },
          { name: "dep_Fourth", n: 1 },
        ],
      },
      deviceHealthPtBR,
    );
    expect(line).toContain(
      "reports_n=9 reports=dep_PrefixedStorageInfo:5,int_NavigatorVibrate:2,dep_WebSQL:1",
    );
    expect(line).not.toMatch(/ana|acme|Fourth/);
    expect(parseHealthLine(line)?.reports).toEqual([
      { name: "dep_PrefixedStorageInfo", n: 5 },
      { name: "int_NavigatorVibrate", n: 2 },
      { name: "dep_WebSQL", n: 1 },
    ]);
    // A value that is not `id:count` is ignored on reading.
    expect(parseHealthLine("x secs=60 reports=bad,a@b.c:2")).toEqual({
      secs: 60,
    });
  });
});

describe("device line", () => {
  it("writes and reads the memory ceiling flag next to the band", () => {
    const line = formatDeviceLine({ cpu: 8, ram_gb: 8, ramCap: true }, deviceHealthPtBR);
    expect(line).toContain("ram_gb=8 ramCap=1");
    expect(parseDeviceLine(line)).toEqual({ cpu: 8, ram_gb: 8, ramCap: true });
    expect(formatDeviceLine({ ram_gb: 4 }, deviceHealthPtBR)).not.toContain("ramCap");
  });

  it("says what is collected (`coleta`) and the consent state, even with nothing else", () => {
    const line = formatDeviceLine({ coleta: everything, consent: "on" }, deviceHealthPtBR);
    // The long list is written compactly (`all` covers what `allGroups` turns on); readers open it back.
    const read = parseDeviceLine(line)!;
    expect(read.coleta).toEqual(["all", "sonda"]);
    expect(expandCollection(read.coleta!).sort()).toEqual([...everything].sort());
    expect(read.consent).toBe("on");
    // A full profile with every group still fits and keeps both fields.
    const full = formatDeviceLine(
      {
        cpu: 8,
        ram_gb: 8,
        br: "Chrome",
        brv: "126",
        os: "Windows",
        mob: false,
        arch: "x86",
        bits: 64,
        lang: "pt-BR",
        tz: "America/Sao_Paulo",
        scrW: 1920,
        scrH: 1080,
        dpr: 1,
        depth: 24,
        vpW: 1360,
        vpH: 650,
        zoom_pct: 100,
        mon: 1,
        gpu: "intel",
        gpuCls: "integrated",
        hwAccel: true,
        rm: false,
        scheme: "dark",
        saveData: false,
        quota: "100g",
        usage: "500m",
        psave: false,
        discarded: false,
        devClass: "B",
        rec: "base",
        na: ["gpu"],
        coleta: everything,
        consent: "none",
      },
      deviceHealthPtBR,
    );
    expect(full.length).toBeLessThanOrEqual(300);
    expect(parseDeviceLine(full)).toMatchObject({
      coleta: ["all", "sonda"],
      consent: "none",
    });
  });

  it("never exceeds 300 characters and never loses the policy, whatever the profile", () => {
    const names = [...everything, "gpu"];
    fc.assert(
      fc.property(
        fc.record(
          {
            cpu: fc.integer({ min: 1, max: 128 }),
            ram_gb: fc.constantFrom(0.5, 1, 2, 4, 8),
            br: fc.constantFrom("Firefox", "Chrome", "Safari", "Edge"),
            brv: fc.constantFrom("9", "141", "1234"),
            os: fc.constantFrom("Windows", "Linux", "macOS", "Android"),
            tz: fc.constantFrom("America/Argentina/ComodRivadavia", "UTC"),
            lang: fc.constantFrom("pt-BR", "en-US", "zh-Hant-TW"),
            scrW: fc.integer({ min: 100, max: 7680 }),
            scrH: fc.integer({ min: 100, max: 4320 }),
            vpW: fc.integer({ min: 100, max: 7680 }),
            vpH: fc.integer({ min: 100, max: 4320 }),
            gpu: fc.constantFrom("imagination", "nvidia", "intel"),
            gpuCls: fc.constantFrom("integrated", "discrete", "software"),
            quota: fc.constantFrom("100g", "500g", "max"),
            usage: fc.constantFrom("500m", "1g", "max"),
            na: fc.subarray(
              [
                "arch",
                "bits",
                "quota",
                "usage",
                "mon",
                "psave",
                "saveData",
                "gpu",
                "gpuCls",
                "hwAccel",
                "lang",
                "tz",
              ],
              { minLength: 1 },
            ),
            arch: fc.constantFrom("x86", "arm"),
            bits: fc.constantFrom(32, 64),
            devClass: fc.constantFrom("A", "B", "C", "D"),
            rec: fc.constantFrom("base", "full"),
          },
          { requiredKeys: [] },
        ),
        fc.subarray(names, { minLength: 1 }),
        fc.constantFrom("on", "none"),
        (profile, coleta, consent) => {
          const line = formatDeviceLine({ ...profile, coleta, consent } as never, deviceHealthPtBR);
          expect(line.length).toBeLessThanOrEqual(DEVICE_LINE_MAX_CHARS);
          const read = parseDeviceLine(line);
          expect(read?.consent).toBe(consent);
          expect(read?.coleta?.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 300, seed: 20_261_113 },
    );
  });

  it("a Firefox profile with every group on keeps `coleta` and `consent`, dropping `na` first", () => {
    const line = formatDeviceLine(
      {
        cpu: 16,
        ram_gb: 8,
        br: "Firefox",
        brv: "141",
        os: "Windows",
        mob: false,
        arch: "x86",
        bits: 64,
        lang: "pt-BR",
        tz: "America/Argentina/ComodRivadavia",
        scrW: 3840,
        scrH: 2160,
        dpr: 1.25,
        depth: 24,
        vpW: 3840,
        vpH: 2000,
        zoom_pct: 100,
        mon: 3,
        gpu: "imagination",
        gpuCls: "integrated",
        hwAccel: true,
        rm: false,
        scheme: "dark",
        saveData: false,
        quota: "500g",
        usage: "500m",
        psave: false,
        discarded: false,
        devClass: "B",
        rec: "base",
        na: ["arch", "bits", "quota", "usage", "mon", "psave", "saveData"],
        coleta: [...everything, "gpu"],
        consent: "on",
      },
      deviceHealthPtBR,
    );
    expect(line.length).toBeLessThanOrEqual(300);
    expect(line).toContain("consent=on");
    expect(line).toContain("coleta=all,sonda,gpu");
  });

  it("reads back what it wrote", () => {
    const line = formatDeviceLine(
      { cpu: 4, ram_gb: 0.5, mob: false, tz: "America/Sao_Paulo", na: ["gpu"] },
      deviceHealthPtBR,
    );
    expect(line).toBe("perfil do dispositivo cpu=4 ram_gb=0.5 mob=0 tz=America/Sao_Paulo na=gpu");
    expect(parseDeviceLine(line)).toEqual({
      cpu: 4,
      ram_gb: 0.5,
      mob: false,
      tz: "America/Sao_Paulo",
      na: ["gpu"],
    });
  });

  it("never exceeds the budget, even with every field and a long time zone", () => {
    const line = formatDeviceLine(fullDeviceProfile, deviceHealthPtBR);
    expect(line.length).toBeLessThanOrEqual(DEVICE_LINE_MAX_CHARS);
    expect(parseDeviceLine(line)).toMatchObject({
      cpu: 8,
      gpuCls: "integrated",
    });
  });

  it("writes the environment flags only when they are true", () => {
    const line = formatDeviceLine({ forcedColors: false, contrastMore: true }, deviceHealthPtBR);
    expect(line).not.toContain("forcedColors");
    expect(parseDeviceLine(line)).toEqual({ contrastMore: true });
  });
});

describe("bench line", () => {
  it("round-trips the score, the three runs and the drift", () => {
    const result = {
      idx: 62,
      runs_ms: [160.5, 158, 171],
      worker: true,
      drift_pct: -31.2,
      cpuCont: true,
    };
    const line = formatBenchLine(result, deviceHealthPtBR);
    expect(line).toBe(
      "teste de velocidade do processador idx=62 runs_ms=160.5,158,171 worker=1 drift_pct=-31.2 cpuCont=1",
    );
    expect(parseBenchLine(line)).toEqual(result);
  });
});

describe("health line", () => {
  it("round-trips a summary that fits", () => {
    const summary = {
      t0: 120,
      secs: 60,
      bn: "device" as const,
      fps: 14.5,
      loafTop: [{ name: "main.js", ms: 5200 }],
      actions: [{ name: "save", ms: 2300, n: 3 }],
    };
    const line = formatHealthLine(summary, deviceHealthPtBR);
    expect(line).toBe(
      "saúde do dispositivo t0=120 secs=60 bn=device loafTop=main.js:5200 fps=14.5 actions=save:2300:3",
    );
    expect(parseHealthLine(line)).toEqual(summary);
  });

  it("never exceeds 300 characters and marks the degradation", () => {
    const line = formatHealthLine(fullHealthSummary, deviceHealthPtBR);
    expect(line.length).toBeLessThanOrEqual(HEALTH_LINE_MAX_CHARS);
    expect(parseHealthLine(line)).toMatchObject({
      t0: 3540,
      bn: "device",
      inp75_ms: 420,
      degraded: "size",
    });
  });

  it("writes everything when the budget is lifted", () => {
    const line = formatHealthLine(fullHealthSummary, deviceHealthPtBR, {
      maxChars: Infinity,
    });
    expect(line.length).toBeGreaterThan(HEALTH_LINE_MAX_CHARS);
    expect(parseHealthLine(line)).not.toHaveProperty("degraded");
  });

  it("keeps values free of whitespace and separators, whatever the input", () => {
    const line = formatHealthLine(
      { worstTgt: 'save button, "x=1"', lcpEl: "a b" },
      deviceHealthPtBR,
    );
    const pairs = line.split(" ").filter((word) => word.includes("="));
    expect(pairs).toEqual(["worstTgt=save_button_x_1", "lcpEl=a_b"]);
  });
});

describe("tolerant reading", () => {
  it("treats a missing or malformed field as unavailable and ignores unknown keys", () => {
    expect(
      parseHealthLine(
        "saúde do dispositivo secs=60 fps=abc bn=weird lt_ms=12 future=1 x= =3 lt_ms=99",
      ),
    ).toEqual({ secs: 60, lt_ms: 12 });
  });

  it("gives null when the text has no known pair", () => {
    expect(parseDeviceLine("abriu a tela")).toBeNull();
    expect(parseBenchLine("")).toBeNull();
    expect(parseHealthLine("a=b")).toBeNull();
  });
});

describe("initial load line", () => {
  const load = {
    dns_ms: 12,
    tcp_ms: 30,
    tls_ms: 30,
    ttfb_ms: 210,
    dl_ms: 40,
    parse_ms: 180,
    dcl_ms: 900,
    load_ms: 1800,
    xfer_kb: 220,
    dec_kb: 840,
    cache_hit: true,
    jsN: 24,
    jsMs: 4800,
    cssN: 3,
    cssMs: 210,
    apiN: 6,
    apiMs: 1500,
    slowTop: [
      { name: "/a/very/long/path/of/bundle-1.js", ms: 1200 },
      { name: "/a/very/long/path/of/bundle-2.js", ms: 900 },
      { name: "/a/very/long/path/of/bundle-3.js", ms: 700 },
    ],
  };

  it("round-trips every key, and is not mistaken for a minute window", () => {
    const compact = {
      ...load,
      slowTop: [
        { name: "/a/b1.js", ms: 1200 },
        { name: "/a/b2.js", ms: 900 },
      ],
    };
    const line = formatLoadLine(compact, "tempos da carga inicial");
    expect(line).toMatch(/^tempos da carga inicial phase=load dns_ms=12 /);
    expect(parseLoadLine(line)).toEqual(compact);
    expect(parseHealthLine(line)).toBeNull();
    expect(parseLoadLine(formatHealthLine({ t0: 1, secs: 60 }, deviceHealthPtBR))).toBeNull();
  });

  it("never exceeds the size budget, even when asked for a tighter one", () => {
    expect(formatLoadLine(load, "tempos da carga inicial").length).toBeLessThanOrEqual(
      LOAD_LINE_MAX_CHARS,
    );
    const tight = formatLoadLine(load, "tempos da carga inicial", {
      maxChars: 120,
    });
    expect(tight.length).toBeLessThanOrEqual(120);
    expect(parseLoadLine(tight)).toMatchObject({ ttfb_ms: 210, load_ms: 1800 });
  });
});

describe("a minute that does not fit one line", () => {
  const heavy = {
    ...fullHealthSummary,
    loafTop: [
      { name: "main.[hash].chunk.js", ms: 999_999 },
      { name: "framework-[hash].js", ms: 88_888 },
      { name: "vendor.min.js", ms: 7777 },
    ],
    actions: [
      { name: "save_order_long", ms: 123_456, n: 120 },
      { name: "add_line", ms: 90_000, n: 99 },
      { name: "search_products", ms: 40_000, n: 77 },
    ],
    lt_ms: 999_999,
    heapPk_mb: 99_999,
  };

  it("keeps the slow actions and the heaviest scripts on a second line, same window", () => {
    const lines = formatHealthLines(heavy, deviceHealthPtBR);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(HEALTH_LINE_MAX_CHARS);
    }
    const first = parseHealthLine(lines[0]!)!;
    expect(first.actions).toBeUndefined();
    expect(first.loafTop).toBeUndefined();
    expect(parseHealthLine(lines[1]!)).toBeNull();
    const more = parseHealthMoreLine(lines[1]!)!;
    expect(more.t0).toBe(heavy.t0);
    const [merged] = mergeHealthMore([first], [more]);
    expect(merged?.actions).toEqual(heavy.actions);
    expect(merged?.loafTop).toEqual(heavy.loafTop);
    expect(merged?.fps).toBe(heavy.fps);
  });

  it("does not split a window without t0: it takes the normal cut and keeps what fits", () => {
    const { t0: _t0, ...noWindow } = heavy;
    const lines = formatHealthLines(noWindow, deviceHealthPtBR);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.length).toBeLessThanOrEqual(HEALTH_LINE_MAX_CHARS);
    expect(lines[0]).toContain("degraded=size");
  });

  it("stays one line, unchanged, when it fits", () => {
    const small = { t0: 60, secs: 60, fps: 55, actions: heavy.actions };
    expect(formatHealthLines(small, deviceHealthPtBR)).toEqual([
      formatHealthLine(small, deviceHealthPtBR),
    ]);
  });

  it("never writes a continuation line without the window it belongs to", () => {
    expect(parseHealthMoreLine("saúde do dispositivo phase=more actions=a:1:1")).toBeNull();
    expect(parseHealthMoreLine("saúde do dispositivo t0=60 fps=3")).toBeNull();
  });
});
