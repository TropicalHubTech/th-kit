import { describe, expect, it } from "bun:test";
import { expandCollection, parseBenchLine, parseDeviceLine } from "../../core/index.ts";
import { boot } from "./test-kit/harness.ts";
import { startDeviceCollector } from "./collector.ts";
import {
  createFakePressureObserver,
  createFakeBrowser,
  createFakeWorker,
  createSink,
  settle,
} from "./test-kit/kit.ts";

const on = { groups: { cpuPressure: true } };

describe("cpuPressure group", () => {
  it("is never turned on by `allGroups`, and its API is not touched without it", async () => {
    const fake = createFakePressureObserver();
    const { clock, collector } = boot({}, { PressureObserver: fake.Ctor });
    await clock.advance(60_000);
    expect(fake.state.constructed).toBe(0);
    collector.stop();
  });

  it("needs the health master group like every continuous signal", async () => {
    const fake = createFakePressureObserver();
    const { collector } = boot(
      { allGroups: false, groups: { cpuPressure: true } },
      { PressureObserver: fake.Ctor },
    );
    expect(fake.state.constructed).toBe(0);
    collector.stop();
  });

  it("keeps the worst state of the window and the share of time in serious or critical", async () => {
    const fake = createFakePressureObserver();
    const { clock, summaries, collector } = boot(on, {
      PressureObserver: fake.Ctor,
    });
    expect(fake.state.observed).toEqual([{ source: "cpu", sampleInterval: expect.any(Number) }]);
    fake.emit("nominal");
    await clock.advance(20_000);
    fake.emit("serious");
    await clock.advance(20_000);
    fake.emit("critical");
    await clock.advance(10_000);
    fake.emit("fair");
    await clock.advance(10_000);
    // 30 s of 60 s observed in serious or critical.
    expect(summaries()[0]).toMatchObject({
      cpuPress: "critical",
      cpuPressSer_pct: 50,
    });
    // The next window starts from the state still in force (fair): no serious time.
    await clock.advance(60_000);
    expect(summaries()[1]).toMatchObject({
      cpuPress: "fair",
      cpuPressSer_pct: 0,
    });
    collector.stop();
  });

  it("writes nothing when the browser never reported a state", async () => {
    const fake = createFakePressureObserver();
    const { clock, summaries, collector } = boot(on, {
      PressureObserver: fake.Ctor,
    });
    await clock.advance(60_000);
    expect(summaries()[0]).not.toHaveProperty("cpuPress");
    collector.stop();
  });

  it("ignores records from before the run was allowed to collect", async () => {
    const fake = createFakePressureObserver();
    const { clock, summaries, collector } = boot(
      { ...on, consent: () => Promise.resolve(true) },
      { PressureObserver: fake.Ctor },
    );
    await clock.advance(5_000);
    // `since` is the moment the gate said yes: a record stamped earlier is the past.
    fake.emit("critical", 0);
    await clock.advance(55_000);
    expect(summaries()[0] ?? {}).not.toHaveProperty("cpuPress");
    collector.stop();
  });

  it("stops observing while the tab is hidden and resumes when it is visible", async () => {
    const fake = createFakePressureObserver();
    const { clock, documentApi, documentTarget, collector } = boot(on, {
      PressureObserver: fake.Ctor,
    });
    documentApi.visibilityState = "hidden";
    documentTarget.dispatch("visibilitychange");
    expect(fake.state.unobserved).toBe(1);
    documentApi.visibilityState = "visible";
    documentTarget.dispatch("visibilitychange");
    expect(fake.state.observed).toHaveLength(2);
    await clock.advance(1_000);
    collector.stop();
    expect(fake.state.disconnected).toBeGreaterThan(0);
  });

  it("disconnects on `stop` and on the revocation of the consent", async () => {
    const fake = createFakePressureObserver();
    const { collector } = boot(on, { PressureObserver: fake.Ctor });
    collector.handle.setConsent(false);
    expect(fake.state.disconnected).toBe(1);
    collector.handle.setConsent(true);
    expect(fake.state.observed.length).toBeGreaterThan(1);
    collector.stop();
    expect(fake.state.disconnected).toBe(2);
  });

  it.each([
    ["is absent", { PressureObserver: undefined }],
    [
      "is refused with a rejection",
      {
        PressureObserver: createFakePressureObserver({ refuse: "reject" }).Ctor,
      },
    ],
    [
      "throws on observe",
      {
        PressureObserver: createFakePressureObserver({ refuse: "throw" }).Ctor,
      },
    ],
    [
      "does not know the cpu source",
      {
        PressureObserver: createFakePressureObserver({ knownSources: [] }).Ctor,
      },
    ],
  ] as const)(
    "when the API %s, the field is absent and `na` names the group, never an error",
    async (_name, overrides) => {
      const { clock, sink, summaries, collector } = boot(on, { ...overrides });
      await settle();
      await clock.advance(61_000);
      expect(parseDeviceLine(sink.of("device")[0]!)?.na).toContain("cpuPressure");
      expect(summaries()[0]).not.toHaveProperty("cpuPress");
      collector.stop();
    },
  );

  it("closing the page before the wait still writes the policy line", async () => {
    const fake = createFakePressureObserver();
    const { clock, sink, collector } = boot(on, { PressureObserver: fake.Ctor });
    expect(sink.of("device")).toHaveLength(0);
    collector.flushWindow();
    expect(sink.of("device")).toHaveLength(1);
    await clock.advance(5_000);
    expect(sink.of("device")).toHaveLength(1);
    collector.stop();
  });

  it("is listed in `coleta` as its own name, outside `all`", async () => {
    const fake = createFakePressureObserver();
    const { clock, sink, collector } = boot(on, { PressureObserver: fake.Ctor });
    await clock.advance(2_000);
    const profile = parseDeviceLine(sink.of("device")[0]!)!;
    expect(profile.coleta).toContain("cpuPress");
    expect(expandCollection(["all"])).not.toContain("cpuPress");
    collector.stop();
  });

  it("replaces the drift guess of the benchmark: the pressure state at the start decides `cpuCont`", async () => {
    const run = async (state: string | undefined) => {
      const worker = createFakeWorker([100, 100, 100]);
      const fake = createFakePressureObserver();
      const browser = createFakeBrowser({
        createWorker: worker.create,
        PressureObserver: fake.Ctor,
      });
      const sink = createSink();
      const collector = startDeviceCollector({
        options: {
          groups: { health: true, cpuPressure: true, benchmark: true },
          env: browser.env,
        },
        timers: browser.env,
        record: sink.record,
        buffered: () => 0,
        sessionId: "s1",
        sessionStartedAt: browser.env.now(),
        version: "1",
      });
      if (state) fake.emit(state);
      browser.clock.time += 20_000;
      await browser.clock.advance(1_000);
      const bench = parseBenchLine(sink.of("bench")[0]!);
      collector.stop();
      return bench;
    };
    expect((await run("critical"))?.cpuCont).toBe(true);
    expect((await run("nominal"))?.cpuCont).toBeUndefined();
  });
});
