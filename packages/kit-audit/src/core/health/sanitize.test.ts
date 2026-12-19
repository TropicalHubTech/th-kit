import { describe, expect, it } from "bun:test";
import { deviceHealthPtBR } from "../locale/pt-br.ts";
import { formatHealthLine, parseHealthLine } from "./lines.ts";
import { DEVICE_FIELDS, safeLabel } from "./schema.ts";
import {
  reduceGpuRenderer,
  sanitizeDeviceSignals,
  sanitizeResourceName,
  sanitizeScriptName,
} from "./sanitize.ts";

describe("sanitizeDeviceSignals", () => {
  it("lets nothing outside the allowlist through, values included", () => {
    const { profile, rejected } = sanitizeDeviceSignals({
      cpu: 8,
      hostname: "pc-da-ana",
      ip: "10.0.0.7",
      extensions: ["adblock"],
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      "weird key!": 1,
    });
    expect(rejected).toEqual(["hostname", "ip", "extensions", "userAgent", "weird_key"]);
    expect(profile).toEqual({ cpu: 8 });
    expect(JSON.stringify(profile)).not.toMatch(/pc-da-ana|10\.0\.0\.7|adblock|Mozilla/);
    for (const key of Object.keys(profile)) expect(DEVICE_FIELDS).toHaveProperty(key);
  });

  it("puts precise values into bands", () => {
    const { profile } = sanitizeDeviceSignals({
      ram_gb: 6,
      scrW: 1923,
      scrH: 1081,
      vpW: 1357,
      vpH: 648,
      zoom_pct: 112,
      dpr: 2.0004,
      quotaBytes: 37 * 1024 ** 3,
      usageBytes: 220 * 1024 ** 2,
      brv: "126.0.6478.127",
      bits: 64,
    });
    expect(profile).toMatchObject({
      ram_gb: 4,
      scrW: 1920,
      scrH: 1080,
      vpW: 1360,
      vpH: 650,
      zoom_pct: 110,
      dpr: 2,
      quota: "100g",
      usage: "500m",
      brv: "126",
      bits: 64,
      dprHigh: true,
      zoomNot100: true,
    });
    expect(profile).not.toHaveProperty("quotaBytes");
  });

  it("marks memory at the browser ceiling as a lower bound (`ramCap`) and never claims real RAM", () => {
    expect(sanitizeDeviceSignals({ ram_gb: 8 }).profile).toEqual({
      ram_gb: 8,
      ramCap: true,
    });
    // A value above the ceiling (not from a browser) is still only "8 or more".
    expect(sanitizeDeviceSignals({ ram_gb: 32 }).profile).toEqual({
      ram_gb: 8,
      ramCap: true,
    });
    expect(sanitizeDeviceSignals({ ram_gb: 4 }).profile).toEqual({ ram_gb: 4 });
    // The flag is derived: it cannot be forced from the outside.
    expect(sanitizeDeviceSignals({ ram_gb: 4, ramCap: true }).profile).toEqual({
      ram_gb: 4,
    });
  });

  it("reduces the graphics renderer to a family and never keeps the model", () => {
    const { profile } = sanitizeDeviceSignals({
      gpuRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Ti Direct3D11 vs_5_0 ps_5_0)",
    });
    expect(profile).toEqual({ gpu: "nvidia", gpuCls: "discrete" });
    expect(reduceGpuRenderer("Google SwiftShader")).toEqual({
      gpuCls: "software",
    });
    expect(reduceGpuRenderer("ANGLE (Intel, Intel(R) UHD Graphics 620)")).toEqual({
      gpu: "intel",
      gpuCls: "integrated",
    });
    expect(reduceGpuRenderer("Radeon RX 6600")).toMatchObject({
      gpuCls: "discrete",
    });
    expect(reduceGpuRenderer("???")).toEqual({
      gpu: "other",
      gpuCls: "unknown",
    });
  });

  it("lets through only the known group names in `coleta` and the two consent states", () => {
    expect(
      sanitizeDeviceSignals({
        coleta: ["saude", "travas", "cookies", "user@x.com"],
        consent: "on",
      }).profile,
    ).toEqual({ coleta: ["saude", "travas"], consent: "on" });
    const result = sanitizeDeviceSignals({ consent: "maybe", coleta: ["x"] });
    expect(result.profile).toEqual({});
    expect(result.invalid).toEqual(["consent"]);
  });

  it("lets `na` name the groups whose API was not there, and nothing else", () => {
    expect(
      sanitizeDeviceSignals({
        na: ["cpuPressure", "reports", "gpu", "user@x.com", "cookies"],
      }).profile,
    ).toEqual({ na: ["cpuPressure", "reports", "gpu"] });
  });

  it("drops unusable values and reports them instead of throwing", () => {
    const result = sanitizeDeviceSignals({
      cpu: "many",
      bits: 48,
      lang: "not a language tag",
      mob: "yes",
      scheme: "purple",
      na: ["gpu", "password"],
      quota: "huge",
    });
    expect(result.profile).toEqual({ na: ["gpu"] });
    expect(result.invalid.sort()).toEqual(["bits", "cpu", "lang", "mob", "quota", "scheme"]);
    expect(sanitizeDeviceSignals(null).profile).toEqual({});
    expect(sanitizeDeviceSignals([1]).profile).toEqual({});
  });
});

describe("sanitizeResourceName hides what could identify a person", () => {
  it("masks segments with digits, hyphens or long text, and e-mails, before any character is replaced", () => {
    expect(sanitizeResourceName("/api/customers/12345678909/orders")).toBe(
      "/api/customers/_x/orders",
    );
    expect(sanitizeResourceName("/api/customers/maria-silva/orders")).toBe(
      "/api/customers/_x/orders",
    );
    expect(sanitizeResourceName("/files/ana@acme.com/app.js")).toBe("/files/_x/app.js");
    expect(sanitizeResourceName("/files/Contrato_Joao_Silva.pdf")).toBe("/files/_x");
    const names = [
      "/api/customers/12345678909/orders",
      "/api/customers/maria-silva/orders",
      "ana@acme.com",
      "/files/Contrato_Joao_Silva.pdf",
    ].map((name) => sanitizeResourceName(name));
    for (const name of names) {
      expect(name).not.toMatch(/12345678909|maria|silva|ana|acme|Joao/i);
    }
  });

  it("keeps the file name of a script or style, hashed names included", () => {
    expect(sanitizeResourceName("/assets/main.4f3a9c1d.js")).toBe("/assets/main.4f3a9c1d.js");
    expect(sanitizeResourceName("/static/v2/app.css")).toBe("/static/v2/app.css");
  });
});

describe("labels chosen by the host (`worstTgt`, `actions`)", () => {
  it("keep word-like labels and drop anything that looks like data about a person", () => {
    expect(safeLabel("save-order")).toBe("save-order");
    expect(safeLabel("add_line")).toBe("add_line");
    for (const bad of [
      "ana@acme.com",
      "Contrato_Joao_Silva.pdf",
      "12345678909",
      "cliente12345678909",
      "",
    ]) {
      expect(safeLabel(bad)).toBe("");
    }
    const line = formatHealthLine(
      {
        worstTgt: "ana@acme.com",
        actions: [
          { name: "Contrato_Joao_Silva.pdf", ms: 10, n: 1 },
          { name: "save", ms: 20, n: 2 },
        ],
      },
      deviceHealthPtBR,
    );
    expect(line).not.toMatch(/ana|acme|Joao|worstTgt/);
    expect(parseHealthLine(line)?.actions).toEqual([{ name: "save", ms: 20, n: 2 }]);
  });
});

describe("closed lists of the profile", () => {
  it("a GPU without a renderer is accepted only as one of the families the reducer can return", () => {
    expect(sanitizeDeviceSignals({ gpu: "geforce_rtx" }).profile).toEqual({});
    expect(sanitizeDeviceSignals({ gpu: "nvidia" }).profile).toEqual({
      gpu: "nvidia",
    });
  });

  it("browser, system, architecture and time zone only come from closed lists and patterns", () => {
    expect(
      sanitizeDeviceSignals({
        br: "MariaBrowser 9",
        os: "Windows 11 de Maria",
        arch: "x86-ana",
        tz: "Casa da Maria",
      }).profile,
    ).toEqual({});
    expect(
      sanitizeDeviceSignals({
        br: "chrome",
        os: "Chrome OS",
        arch: "arm64",
        tz: "America/Sao_Paulo",
      }).profile,
    ).toEqual({
      br: "Chrome",
      os: "ChromeOS",
      arch: "arm64",
      tz: "America/Sao_Paulo",
    });
  });
});

describe("sanitizeResourceName", () => {
  it("cuts the host, the query and the hash", () => {
    expect(
      sanitizeResourceName("https://user:pw@cdn.example.com/app/main.js?token=abc123&x=1#frag"),
    ).toBe("/app/main.js");
    expect(sanitizeResourceName("/assets/app.js?auth=secret")).toBe("/assets/app.js");
  });

  it("masks opaque segments and keeps the end of a long name", () => {
    expect(sanitizeResourceName("/files/0123456789abcdef0123456789abcdef/app.js")).toBe(
      "/files/_opaque/app.js",
    );
    const long = sanitizeResourceName("/a/".repeat(30) + "main.js", {
      maxChars: 12,
    });
    expect(long).toHaveLength(12);
    expect(long.startsWith("~")).toBe(true);
    expect(long.endsWith("main.js")).toBe(true);
  });

  it("keeps only the file name when asked and refuses non-text", () => {
    expect(sanitizeResourceName("https://x.dev/a/b/c.js?q=1", { fileOnly: true })).toBe("c.js");
    expect(sanitizeResourceName(42)).toBe("");
  });
});

describe("sanitizeScriptName", () => {
  it("names the usual bundler files so the heavy script can be told apart", () => {
    const cases: Array<[string, string]> = [
      ["https://cdn.example.com/assets/index-DiwrgTda.js?v=2", "index-[hash].js"],
      ["/assets/index-a1b2c3d4.js", "index-[hash].js"],
      ["/assets/vendor.min.js", "vendor.min.js"],
      ["/static/chunks/chunk-XYZ.js", "chunk-XYZ.js"],
      ["/_next/static/chunks/main-abc123def4567890.js", "main-[hash].js"],
      ["/static/js/main.8f3a1c2d.chunk.js", "main.[hash].chunk.js"],
      ["/js/app.123456.js", "app.[id].js"],
      ["/x/550e8400-e29b-41d4-a716-446655440000.js", "[id].js"],
    ];
    for (const [input, expected] of cases) {
      expect(sanitizeScriptName(input)).toBe(expected);
      expect(sanitizeResourceName(input, { fileOnly: true })).toBe(expected);
    }
  });

  it("groups releases of the same file and keeps the extension when cutting", () => {
    expect(sanitizeScriptName("/a/index-a1b2c3d4.js")).toBe(
      sanitizeScriptName("/a/index-e5f6a7b8.js"),
    );
    const cut = sanitizeScriptName("/a/very-long-bundle-name-for-the-app.js", 16);
    expect(cut).toHaveLength(16);
    expect(cut.endsWith(".js")).toBe(true);
  });

  it("still refuses what could be data about a person", () => {
    for (const input of [
      "/files/ana@acme.com.js",
      "/files/123.456.789-09.js",
      "/files/Contrato_Joao_Silva.pdf",
      "/files/maria%20silva.js",
      "https://cdn.example.com/",
    ]) {
      expect(sanitizeScriptName(input)).toBe("");
    }
  });

  it("counts the digits of the whole name, not only a contiguous run", () => {
    for (const input of [
      "/f/111-222-333-44.js",
      "/f/1234_5678_9012_3456.js",
      "/f/111.222.333.44.js",
      "/f/111-222-333-44",
    ]) {
      expect(sanitizeScriptName(input)).toBe("");
    }
    expect(sanitizeScriptName("/a/chunk-123.js")).toBe("chunk-123.js");
    expect(sanitizeScriptName("/a/vendor-2.min.js")).toBe("vendor-2.min.js");
  });

  it("never writes a bare label that is only a hash or a token", () => {
    for (const input of ["a1b2c3d4e5", "eyJhbGciOiJIUzI1NiJ9"]) {
      expect(sanitizeScriptName(input)).toBe("");
    }
    expect(sanitizeScriptName("saveOrder")).toBe("saveOrder");
  });

  it("keeps library names that carry a version digit", () => {
    expect(sanitizeScriptName("/a/bootstrap5.bundle.js")).toBe("bootstrap5.bundle.js");
    expect(sanitizeScriptName("/a/vue3.runtime.js")).toBe("vue3.runtime.js");
    expect(sanitizeScriptName("/a/es2020.js")).toBe("es2020.js");
    expect(sanitizeScriptName("/a/app.a1b2c3d4.js")).toBe("app.[hash].js");
  });
});
