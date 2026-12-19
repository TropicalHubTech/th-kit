import { SlackError } from "./errors.ts";
import type { ConnectionStore, SlackConnection } from "./types.ts";

/**
 * Changes a connection from its CURRENT state and writes it only if nobody changed it meanwhile (compare-and-swap on `version`);
 * when somebody did, it reads again and applies the change to what is there. A connection forgotten in the meantime stays
 * forgotten. Returns null when it is gone.
 */
export async function patchConnection(
  store: ConnectionStore,
  id: string,
  change: (current: SlackConnection) => SlackConnection,
  attempts = 8,
): Promise<SlackConnection | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const current = await store.get(id);
    if (!current) return null;
    const next: SlackConnection = { ...change(current), version: current.version + 1 };
    if (await store.put(next, current.version)) return next;
  }
  throw new SlackError({
    kind: "unavailable",
    operation: "connection",
    hint: "The connection kept changing while it was being updated: try again.",
  });
}
