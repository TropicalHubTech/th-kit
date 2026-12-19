import { SlackError } from "./errors.ts";
import type { ConnectionStore, SlackConnection } from "./types.ts";

export interface PatchOptions {
  /** Tries before it gives up. Default 20. */
  attempts?: number;
  /** Waits between tries (real time). */
  sleep?: (ms: number) => Promise<void>;
  /** In [0, 1): the variation of the wait, so writers that collided do not collide again together. */
  random?: () => number;
}

/** The wait before the next try: short, growing a little, and never the same for two writers (full jitter, 50 ms at most). */
export const patchWaitMs = (attempt: number, random: () => number): number =>
  Math.floor(random() * Math.min(50, 2 ** (attempt + 1)));

/**
 * Changes a connection from its CURRENT state and writes it only if nobody changed it meanwhile (compare-and-swap on `version`);
 * when somebody did, it waits a moment (a short, varied wait: many changes arriving together all get through), reads again and
 * applies the change to what is there. A connection forgotten in the meantime stays forgotten. Returns null when it is gone.
 */
export async function patchConnection(
  store: ConnectionStore,
  id: string,
  change: (current: SlackConnection) => SlackConnection,
  options: PatchOptions = {},
): Promise<SlackConnection | null> {
  const attempts = options.attempts ?? 20;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const current = await store.get(id);
    if (!current) return null;
    const next: SlackConnection = { ...change(current), version: current.version + 1 };
    const stored = await store.put(next, current.version);
    if (stored) return stored;
    await sleep(patchWaitMs(attempt, random));
  }
  throw new SlackError({
    kind: "unavailable",
    operation: "connection",
    hint: "The connection kept changing while it was being updated: try again.",
  });
}

/**
 * A token that stopped working: an active connection becomes `needs_reauth` and `lost` is called ONCE, by the write that did it. A
 * pause is the owner's decision and a revocation is final: neither is turned into something else, and neither calls `lost`.
 */
export async function markNeedsReauth(
  store: ConnectionStore,
  id: string,
  lost?: (connection: SlackConnection) => void,
): Promise<void> {
  let moved = false;
  const next = await patchConnection(store, id, (current) => {
    moved = current.status === "active";
    return moved ? { ...current, status: "needs_reauth" } : current;
  });
  if (moved && next) lost?.(next);
}
