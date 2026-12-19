import { describe, expect, it } from "bun:test";
import { parseConfig } from "./config.ts";
import { parseDeviceSettings } from "./device-config.ts";

const SOURCE = "th-audit.config.json";

describe("device block of the config", () => {
  it("accepts a partial block and keeps the defaults for the rest", () => {
    const settings = parseDeviceSettings(
      {
        thresholds: { bottleneck: { stalledPctHigh: 8 }, deviationZ: 3 },
        alertRules: { inpStreak: { limitMs: 400 } },
        fleetScoreWeights: { stalled: 50 },
      },
      SOURCE,
    );
    if ("error" in settings) throw new Error(settings.error);
    expect(settings.thresholds.bottleneck).toEqual({ stalledPctHigh: 8 });
    expect(settings.thresholds.deviationZ).toBe(3);
    expect(settings.alertRules).toEqual({ inpStreak: { limitMs: 400 } });
    expect(settings.fleetScoreWeights).toMatchObject({ stalled: 50, inp: 25 });
  });

  it.each([
    [
      { thresholds: { bottleneck: { stalledPctHigh: "alto" } } },
      'device.thresholds.bottleneck.stalledPctHigh" deve ser um número',
    ],
    [
      { thresholds: { bottleneck: { doesNotExist: 1 } } },
      'campo desconhecido "device.thresholds.bottleneck.doesNotExist"',
    ],
    [
      { thresholds: { deviationZ: 0 } },
      '"device.thresholds.deviationZ" deve ser um número maior que zero',
    ],
    [
      { alertRules: { inpStreak: { enabled: "sim" } } },
      '"device.alertRules.inpStreak.enabled" deve ser verdadeiro ou falso',
    ],
    [{ alertRules: { other: {} } }, 'campo desconhecido "device.alertRules.other"'],
    [
      { fleetScoreWeights: { stalled: -1 } },
      '"device.fleetScoreWeights.stalled" deve ser um número',
    ],
    [
      {
        fleetScoreWeights: {
          stalled: 0,
          inp: 0,
          deviceShare: 0,
          deviceClass: 0,
          fps: 0,
        },
      },
      "ao menos um peso maior que zero",
    ],
    [{ extra: 1 }, 'campo desconhecido "device.extra"'],
    ["texto", '"device" deve ser um objeto'],
  ])("refuses an invalid block with a clear message (%#)", (block, message) => {
    const result = parseConfig({ device: block }, SOURCE);
    expect("error" in result && result.error).toContain(SOURCE);
    expect("error" in result && result.error).toContain(message);
  });
});
