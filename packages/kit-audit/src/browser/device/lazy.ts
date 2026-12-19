/**
 * Loads the device collector on demand. The collector is the heaviest part of
 * the package and is opt-in, so the entry point never imports it statically:
 * only an audit started with the `device` option fetches the chunk.
 *
 * Until the chunk arrives, what the page asks of the collector (on-demand
 * recording, call/error/span signals) is queued and replayed in order. A
 * consent revocation is applied at once: it drops the queue and, if the chunk
 * is still loading, the collector starts already denied.
 */
import type { DeviceCollector, DeviceCollectorArgs, startDeviceCollector } from "./collector.ts";

/** Signals kept while the chunk loads; beyond this the newest are dropped. */
const MAX_PENDING = 500;

type CollectorModule = { startDeviceCollector: typeof startDeviceCollector };

/** Loads the module that holds the collector; replaced in tests. */
export type CollectorLoader = () => Promise<CollectorModule>;

const defaultLoader: CollectorLoader = () => import("./collector.ts");

/**
 * Starts the collector as soon as its chunk loads and returns a handle that is
 * safe to use right away. A chunk that fails to load leaves it inert, without
 * retries and without touching the audit.
 */
export function startLazyDeviceCollector(
  args: DeviceCollectorArgs,
  loadCollector: CollectorLoader = defaultLoader,
): DeviceCollector {
  let collector: DeviceCollector | undefined;
  let settled = false;
  let stopped = false;
  let denied = args.startDenied === true;
  let everDenied = denied;
  let pending: Array<(target: DeviceCollector) => void> = [];

  const enqueue = (replay: (target: DeviceCollector) => void): void => {
    if (settled || stopped || pending.length >= MAX_PENDING) return;
    pending.push(replay);
  };

  new Promise<CollectorModule>((resolve) => resolve(loadCollector())).then(
    (module) => {
      settled = true;
      const queued = pending;
      pending = [];
      if (stopped) return;
      try {
        collector = module.startDeviceCollector({
          ...args,
          startDenied: everDenied,
        });
        // Revoked and then granted again while loading: the later run must not read the past.
        if (everDenied && !denied) collector.handle.setConsent(true);
        for (const replay of queued) replay(collector);
      } catch {
        collector = undefined;
      }
    },
    () => {
      // A chunk that did not load (network) leaves the audit without device lines.
      settled = true;
      pending = [];
    },
  );

  return {
    handle: {
      setConsent: (allowed) => {
        if (stopped) return;
        denied = allowed !== true;
        if (denied) {
          everDenied = true;
          pending = [];
        }
        collector?.handle.setConsent(allowed);
      },
      recordFull: (minutes) => {
        if (collector) collector.handle.recordFull(minutes);
        else enqueue((target) => target.handle.recordFull(minutes));
      },
    },
    hooks: {
      onCall: (call) => {
        if (collector) collector.hooks.onCall?.(call);
        else if (!denied) enqueue((target) => target.hooks.onCall?.(call));
      },
      onError: (kind) => {
        if (collector) collector.hooks.onError?.(kind);
        else if (!denied) enqueue((target) => target.hooks.onError?.(kind));
      },
      onSpan: (label, startedAt) => {
        if (collector) collector.hooks.onSpan?.(label, startedAt);
        else if (!denied) {
          enqueue((target) => target.hooks.onSpan?.(label, startedAt));
        }
      },
      ignoreUrl: (url) => collector?.hooks.ignoreUrl?.(url) === true,
    },
    // Nothing was collected before the chunk arrived, so there is nothing to flush.
    flushWindow: () => collector?.flushWindow(),
    stop: () => {
      if (stopped) return;
      stopped = true;
      pending = [];
      collector?.stop();
    },
  };
}
