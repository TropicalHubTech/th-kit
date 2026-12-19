import { describe, expect, it } from "bun:test";
import { parseDeviceLine } from "../../core/index.ts";
import { boot } from "./test-kit/harness.ts";
import { createFakeReportingObserver, settle } from "./test-kit/kit.ts";

const on = { groups: { reports: true } };

describe("reports group", () => {
  it("is never turned on by `allGroups`, and its API is not touched without it", async () => {
    const fake = createFakeReportingObserver();
    const { clock, collector } = boot({}, { ReportingObserver: fake.Ctor });
    await clock.advance(60_000);
    expect(fake.state.constructed).toEqual([]);
    collector.stop();
  });

  it("asks only for interventions and deprecations, and nothing from the past", () => {
    const fake = createFakeReportingObserver();
    const { collector } = boot(on, { ReportingObserver: fake.Ctor });
    expect(fake.state.constructed).toEqual([
      { types: ["intervention", "deprecation"], buffered: false },
    ]);
    expect(fake.state.observed).toBe(1);
    collector.stop();
    expect(fake.state.disconnected).toBe(1);
  });

  it("counts per id, keeps the top three and writes the kind plus the id and nothing else", async () => {
    const fake = createFakeReportingObserver();
    const { clock, summaries, sink, collector } = boot(on, {
      ReportingObserver: fake.Ctor,
    });
    const leaky = (type: string, id: unknown) => ({
      type,
      url: "https://app.example.com/orders/12345678909?token=SECRET",
      body: {
        id,
        message: "ana@acme.com sent a password",
        sourceFile: "https://cdn.example.com/private/bundle.js",
        lineNumber: 42,
      },
    });
    fake.emit([
      leaky("deprecation", "PrefixedStorageInfo"),
      leaky("deprecation", "PrefixedStorageInfo"),
      leaky("deprecation", "PrefixedStorageInfo"),
      leaky("intervention", "NavigatorVibrate"),
      leaky("intervention", "NavigatorVibrate"),
      leaky("deprecation", "WebSQL"),
      // Not an id that is safe to write: counted, but only as "other".
      leaky("deprecation", "file.js?a=b@c.com"),
      // A kind we did not ask for is ignored.
      leaky("crash", "Boom"),
    ]);
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({
      reports_n: 7,
      reports: [
        { name: "dep_PrefixedStorageInfo", n: 3 },
        { name: "int_NavigatorVibrate", n: 2 },
        { name: "dep_other", n: 1 },
      ],
    });
    const line = sink.of("health")[0]!;
    expect(line).not.toMatch(/SECRET|ana@|password|bundle|12345|example\.com|lineNumber|42/);
    collector.stop();
  });

  it("starts each window from zero and omits the fields when nothing was reported", async () => {
    const fake = createFakeReportingObserver();
    const { clock, summaries, collector } = boot(on, {
      ReportingObserver: fake.Ctor,
    });
    fake.emit([{ type: "deprecation", body: { id: "WebSQL" } }]);
    await clock.advance(60_000);
    await clock.advance(60_000);
    expect(summaries()[0]).toMatchObject({ reports_n: 1 });
    expect(summaries()[1]).not.toHaveProperty("reports_n");
    expect(summaries()[1]).not.toHaveProperty("reports");
    collector.stop();
  });

  it("without the API the fields are absent and `na` names the group, never an error", async () => {
    const { clock, sink, summaries, collector } = boot(on, {
      ReportingObserver: undefined,
    });
    await settle();
    await clock.advance(61_000);
    expect(parseDeviceLine(sink.of("device")[0]!)?.na).toContain("reports");
    expect(parseDeviceLine(sink.of("device")[0]!)?.coleta).toContain("reports");
    expect(summaries()[0]).not.toHaveProperty("reports_n");
    collector.stop();
  });

  it("a report type that is an Object.prototype name is not a kind", async () => {
    const fake = createFakeReportingObserver();
    const { clock, summaries, collector } = boot(on, {
      ReportingObserver: fake.Ctor,
    });
    fake.emit([
      { type: "constructor", body: { id: "A" } },
      { type: "toString", body: { id: "B" } },
    ]);
    await clock.advance(60_000);
    expect(summaries()[0]).not.toHaveProperty("reports_n");
    collector.stop();
  });
});
