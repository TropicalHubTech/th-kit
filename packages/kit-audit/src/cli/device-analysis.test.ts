import { describe, expect, it } from "bun:test";
import { DEFAULT_FORMAT_PROFILE as profile } from "../hubspot/index.ts";
import type { HealthSummary } from "../core/index.ts";
import { alertsOf, analyzeFleet, analyzeUser, fleetScore, versionsOf } from "./device-analysis.ts";
import { defaultDeviceSettings, defaultFleetScoreWeights } from "./device-config.ts";
import { deviceSessionsOf, type DeviceSession } from "./device-model.ts";
import { deviceFixtures } from "./test-kit.ts";

const settings = defaultDeviceSettings();

function sessionOf(
  user: string,
  id: string,
  startMs: number,
  summaries: HealthSummary[],
): DeviceSession {
  return {
    user,
    objectId: "1",
    sessionId: id,
    startMs,
    version: "1.0.0",
    benchRuns: [],
    windows: summaries.map((summary, index) => ({
      at: startMs + index * 60_000,
      summary,
    })),
  };
}

const fixtureSessions = (): DeviceSession[] =>
  [...deviceFixtures().values()].flatMap((item) =>
    deviceSessionsOf(item.objectId, item.record, profile),
  );

describe("who slows the screen down", () => {
  it("weighs each cause by the seconds of its windows, not by the number of windows", () => {
    const health = analyzeUser(
      "u",
      [
        sessionOf("u", "s", 0, [
          { secs: 60, bn: "device" },
          { secs: 60, bn: "device" },
          { secs: 120, bn: "server" },
        ]),
      ],
      settings,
    );
    expect(health.bottleneck).toMatchObject({
      device: 50,
      server: 50,
      network: 0,
    });
  });

  it("counts windows with no verdict apart and gives no share when nothing was judged", () => {
    const judged = analyzeUser(
      "u",
      [sessionOf("u", "s", 0, [{ secs: 60, bn: "device" }, { secs: 60 }])],
      settings,
    );
    expect(judged.bottleneck?.undeterminedPct).toBe(50);
    const none = analyzeUser("u", [sessionOf("u", "s", 0, [{ secs: 60 }])], settings);
    expect(none.bottleneck).toBeNull();
  });

  it("reports a missing signal as null and still builds the report", () => {
    const health = analyzeUser("u", [sessionOf("u", "s", 0, [])], settings);
    expect(health.score).toBeNull();
    expect(health.inp.p75Ms).toBeNull();
    expect(health.fps).toBeNull();
    expect(health.benchmark.index).toBeNull();
    expect(health.deviceClass).toBeNull();
    expect(health.memory.leakSuspected).toBeNull();
    expect(health.baseline).toBeNull();
  });
});

describe("fleet score", () => {
  it("spreads the weight of a missing component over the ones that exist", () => {
    const only = {
      stalledPct: 20,
      inp75: null,
      deviceSharePct: null,
      deviceClass: null,
      fps: null,
    };
    expect(fleetScore(only, defaultFleetScoreWeights)).toBe(100);
    expect(fleetScore({ ...only, stalledPct: 10 }, defaultFleetScoreWeights)).toBe(50);
    expect(fleetScore({ ...only, stalledPct: null }, defaultFleetScoreWeights)).toBeNull();
  });

  it("follows the weights from the config", () => {
    const signals = {
      stalledPct: 20,
      inp75: 0,
      deviceSharePct: null,
      deviceClass: null,
      fps: null,
    };
    const even = { ...defaultFleetScoreWeights, stalled: 1, inp: 1 };
    expect(fleetScore(signals, even)).toBe(50);
  });

  it("ranks the fleet from the worst to the best and puts users without a score last", () => {
    const ranked = analyzeFleet([...fixtureSessions(), sessionOf("ghost", "g", 0, [])], settings);
    expect(ranked[0]?.user).toBe("user-06");
    expect(ranked.at(-2)?.user).toBe("user-01");
    expect(ranked.at(-1)?.user).toBe("ghost");
    const scores = ranked.map((user) => user.score).filter((s) => s !== null);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("adds up the sessions of the same user found in different objects", () => {
    const record = deviceFixtures().get("user-01.json")?.record as string;
    const sessions = [
      ...deviceSessionsOf("7001", record, profile),
      ...deviceSessionsOf("9999", record, profile),
    ];
    const [only] = analyzeFleet(sessions, settings);
    expect(only?.sessions).toBe(8);
    expect(only?.objectIds).toEqual(["7001", "9999"]);
  });
});

describe("against the user normal", () => {
  const window = (inp: number): HealthSummary => ({
    secs: 60,
    inp75_ms: inp,
    fps: 55,
  });

  it("flags the recent minutes that are far worse than his own history", () => {
    const history = Array.from({ length: 10 }, () => window(100));
    const worse = analyzeUser(
      "u",
      [sessionOf("u", "s", 0, [...history, window(900), window(900), window(900)])],
      settings,
    );
    expect(worse.baseline?.worseThanUsual).toBe(true);
    expect(worse.baseline?.worst?.metric).toBe("inp75_ms");
    const same = analyzeUser(
      "u",
      [sessionOf("u", "s", 0, [...history, window(100), window(110), window(100)])],
      settings,
    );
    expect(same.baseline?.worseThanUsual).toBe(false);
  });
});

describe("alerts", () => {
  it("evaluates each user alone: another person sessions never complete a streak", () => {
    const slow: HealthSummary = { secs: 60, inp75_ms: 800 };
    const sessions = [
      sessionOf("a", "a1", 1, [slow]),
      sessionOf("a", "a2", 2, [slow]),
      sessionOf("b", "b1", 3, [slow]),
    ];
    expect(alertsOf(sessions, {})).toEqual([]);
    const third = [...sessions, sessionOf("a", "a3", 4, [slow])];
    expect(alertsOf(third, {}).map((a) => [a.user, a.rule])).toEqual([["a", "inp-streak"]]);
  });

  it("finds the leak, the blocked time and the INP streak of the synthetic fleet", () => {
    const found = alertsOf(fixtureSessions(), {});
    const pairs = found.map((alert) => `${alert.user}:${alert.rule}`);
    expect(pairs).toContain("user-07:memory-leak");
    expect(pairs).toContain("user-06:stalled-time");
    expect(pairs).toContain("user-06:inp-streak");
    expect(found[0]?.severity).toBe("critical");
  });
});

describe("versions", () => {
  it("shows that the deploy made things worse", () => {
    const report = versionsOf(fixtureSessions(), settings);
    expect(report.versions.map((v) => v.version)).toEqual(["2.14.0", "2.15.0"]);
    expect(report.comparisons[0]).toMatchObject({
      from: "2.14.0",
      to: "2.15.0",
      verdict: "worse",
    });
  });
});

describe("reported RAM", () => {
  const withRam = (ram: number) => ({
    ...sessionOf("u", "s", 0, [{ secs: 60 }]),
    device: { ram_gb: ram },
  });

  it("treats 8 GB or more as a lower bound even when the cap flag was lost", () => {
    expect(analyzeUser("u", [withRam(8)], settings).profile.ramCapped).toBe(true);
    expect(analyzeUser("u", [withRam(4)], settings).profile.ramCapped).toBe(false);
  });
});
