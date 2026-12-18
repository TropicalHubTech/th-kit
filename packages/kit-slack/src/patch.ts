import type { ConnectionStore, SlackConnection } from "./types.ts";

/**
 * Changes a connection from its CURRENT state, never from a copy read earlier: a connection forgotten in the meantime stays
 * forgotten (nothing is saved) and a pause or a listening change made in the meantime is kept. Returns null when it is gone.
 */
export async function patchConnection(
  store: ConnectionStore,
  id: string,
  change: (current: SlackConnection) => SlackConnection,
): Promise<SlackConnection | null> {
  const current = await store.get(id);
  if (!current) return null;
  const next = change(current);
  await store.save(next);
  return next;
}
