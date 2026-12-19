import { describe, expect, it } from "bun:test";
import { analyzeFleet } from "./device-analysis.ts";
import { defaultDeviceSettings } from "./device-config.ts";
import { csvField, fmt, renderFleetCsv, renderFleetHtml, UNAVAILABLE } from "./device-render.ts";
import type { DeviceSession } from "./device-model.ts";

const session = (user: string): DeviceSession => ({
  user,
  objectId: "1",
  sessionId: "s",
  startMs: 0,
  version: "1.0.0",
  benchRuns: [],
  device: { cpu: 4, ram_gb: 4, os: "Windows", br: "Chrome", brv: "126" },
  windows: [{ at: 0, summary: { secs: 60, lt_ms: 6500, inp75_ms: 300 } }],
});
const users = (names: string[]) => analyzeFleet(names.map(session), defaultDeviceSettings());

describe("CSV for Excel", () => {
  it("starts with the BOM, uses the separator and ends lines with CRLF", () => {
    const csv = renderFleetCsv(users(["ana"]), ";");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const [header, row] = csv.slice(1).split("\r\n");
    expect(header?.split(";")).toHaveLength(13);
    expect(row?.split(";")[0]).toBe("ana");
  });

  it("writes decimals with a comma unless the separator is a comma", () => {
    const semicolon = renderFleetCsv(users(["ana"]), ";").split("\r\n")[1] ?? "";
    expect(semicolon).toContain("10,8");
    const comma = renderFleetCsv(users(["ana"]), ",").split("\r\n")[1] ?? "";
    expect(comma).toContain("10.8");
  });

  it("leaves a missing signal empty instead of writing text in a numeric column", () => {
    const row = renderFleetCsv(users(["ana"]), ";").split("\r\n")[1] ?? "";
    expect(row).not.toContain(UNAVAILABLE);
    expect(row.split(";")[6]).toBe("");
  });

  it("quotes fields with the separator or quotes and defuses spreadsheet formulas", () => {
    expect(csvField("a;b", ";")).toBe('"a;b"');
    expect(csvField('say "hi"', ";")).toBe('"say ""hi"""');
    expect(csvField('=HYPERLINK("x")', ";")).toBe('"\'=HYPERLINK(""x"")"');
  });

  it("defuses a user name or version that starts with a minus sign, but never a number", () => {
    const attack = "-2+3+cmd|' /C calc'!A0";
    const fleet = analyzeFleet(
      [{ ...session(attack), version: "-1+1" }, session("=1+1")],
      defaultDeviceSettings(),
    );
    const csv = renderFleetCsv(fleet, ";");
    const rows = csv.slice(1).split("\r\n");
    const first = rows.find((row) => row.includes("cmd")) ?? "";
    expect(first.startsWith(`'${attack}`)).toBe(true);
    const cells = (rows[1] ?? "").split(";");
    expect(cells[0]!.startsWith("'")).toBe(true);
    for (const row of rows.slice(1)) {
      expect(row).not.toMatch(/(^|;)[-=+@]/);
    }
    // Numbers keep their sign: a negative trend is data, not text.
    expect(csvField("-5,2", ";", true)).toBe("-5,2");
    expect(csvField("-5,2", ";")).toBe("'-5,2");
  });
});

describe("HTML report", () => {
  it("is self-contained: nothing is loaded from outside", () => {
    const html = renderFleetHtml(users(["ana", "bia"]), {
      from: "2026-11-01",
      to: "2026-11-12",
    });
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<link|<img|src=|@import|url\(/);
    expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr>/g)).toHaveLength(2);
  });

  it("escapes what the application declared", () => {
    const html = renderFleetHtml(users(["<script>x</script>"]), {
      from: "a",
      to: "b",
    });
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;script&gt;x");
  });
});

describe("numbers", () => {
  it("formats pt-BR and shows a missing value as unavailable", () => {
    expect(fmt(1234.56, 1)).toBe("1.234,6");
    expect(fmt(null)).toBe(UNAVAILABLE);
    expect(fmt(Number.NaN)).toBe(UNAVAILABLE);
  });
});
