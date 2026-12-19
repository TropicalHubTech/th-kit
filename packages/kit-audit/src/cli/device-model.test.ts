import { describe, expect, it } from "bun:test";
import { DEFAULT_FORMAT_PROFILE as profile } from "../hubspot/index.ts";
import { dayStartMs, deviceSessionsOf, labelToEpoch, periodOfDays } from "./device-model.ts";
import { deviceFixtures } from "./test-kit.ts";

const record = (): string => deviceFixtures().get("user-01.json")?.record as string;

describe("time of a session", () => {
  it("reads the printed label in the zone of the record, not in UTC", () => {
    expect(labelToEpoch("04/11/2026 09:00:00", "America/Sao_Paulo")).toBe(
      Date.UTC(2026, 10, 4, 12),
    );
    expect(labelToEpoch("04/11/2026 09:00:00", "UTC")).toBe(Date.UTC(2026, 10, 4, 9));
    expect(labelToEpoch("not a label", "UTC")).toBeUndefined();
  });

  it("takes both ends of the period as whole days and refuses dates that do not exist", () => {
    const period = periodOfDays("2026-11-03", "2026-11-03", "America/Sao_Paulo");
    expect(period).toEqual({
      fromMs: Date.UTC(2026, 10, 3, 3),
      toMs: Date.UTC(2026, 10, 4, 3),
    });
    expect(dayStartMs("2026-02-30", "UTC")).toBeUndefined();
    expect(periodOfDays("2026-11-05", "2026-11-03", "UTC")).toEqual({
      error: "--to não pode ser antes de --from.",
    });
  });
});

describe("sessions inside a period", () => {
  it("keeps only the windows of the period and drops sessions outside it", () => {
    const period = periodOfDays("2026-11-10", "2026-11-10", "America/Sao_Paulo");
    if ("error" in period) throw new Error(period.error);
    const sessions = deviceSessionsOf("7001", record(), profile, period);
    expect(sessions.map((session) => session.sessionId)).toEqual(["s01-03"]);
    const day = Date.UTC(2026, 10, 10, 12);
    expect(sessions[0]?.windows.every((w) => w.at >= day)).toBe(true);
    expect(sessions[0]?.windows).toHaveLength(24);
  });

  it("names the user by the id the session declared", () => {
    const [first] = deviceSessionsOf("7001", record(), profile);
    expect(first?.user).toBe("user-01");
  });
});
