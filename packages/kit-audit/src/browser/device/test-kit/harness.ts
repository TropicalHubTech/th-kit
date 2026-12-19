/** Shared setup of the collector tests. */
import {
  mergeHealthMore,
  parseHealthLine,
  parseHealthMoreLine,
  type HealthMore,
  type HealthSummary,
} from "../../../core/index.ts";
import { startDeviceCollector } from "../collector.ts";
import type { DeviceEnv } from "../env.ts";
import { createFakeBrowser, createSink } from "./kit.ts";
import type { DeviceOptions } from "../types.ts";

/** Starts a collector on a fake browser with the profile and the benchmark off (they have their own tests). */
export function boot(
  options: Partial<DeviceOptions> = {},
  overrides:
    | Partial<DeviceEnv>
    | ((kit: ReturnType<typeof createFakeBrowser>) => Partial<DeviceEnv>) = {},
  extra: { buffered?: () => number; enabled?: () => boolean } = {},
) {
  const browser = createFakeBrowser();
  Object.assign(browser.env, typeof overrides === "function" ? overrides(browser) : overrides);
  const sink = createSink();
  const collector = startDeviceCollector({
    options: {
      allGroups: true,
      ...options,
      groups: { profile: false, benchmark: false, ...options.groups },
      env: browser.env,
    },
    timers: browser.env,
    record: sink.record,
    buffered: extra.buffered ?? (() => sink.lines.length),
    sessionId: "s1",
    sessionStartedAt: browser.env.now(),
    version: "1.2.3",
    enabled: extra.enabled,
  });
  const summaries = (): HealthSummary[] =>
    mergeHealthMore(
      sink
        .of("health")
        .map((line) => parseHealthLine(line))
        .filter((summary): summary is HealthSummary => summary !== null),
      sink
        .of("health")
        .map((line) => parseHealthMoreLine(line))
        .filter((more): more is HealthMore => more !== null),
    );
  return { ...browser, sink, collector, summaries };
}
