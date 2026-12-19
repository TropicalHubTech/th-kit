// In-memory stores for tests and development. A restart forgets every token: a project stores connections and credentials in a
// database it protects.
import type {
  ConnectionStore,
  DeliveryJournal,
  DeliveryJournalEntry,
  OAuthState,
  OAuthStateStore,
  SlackConnection,
  SlackCredentials,
} from "./types.ts";

export function createMemoryConnectionStore(): ConnectionStore {
  const connections = new Map<string, SlackConnection>();
  const credentials = new Map<string, SlackCredentials>();
  // The highest version an id ever had, kept after a removal: a version is never reused, so a write from before the removal never
  // matches what was created after it.
  const connectionFloor = new Map<string, number>();
  const credentialsFloor = new Map<string, number>();
  const copy = <T>(value: T): T => structuredClone(value);
  return {
    async get(id) {
      const found = connections.get(id);
      return found ? copy(found) : null;
    },
    async listByTeam(appId, teamId) {
      return [...connections.values()]
        .filter((item) => item.appId === appId && item.teamId === teamId)
        .map(copy);
    },
    async listByOwner(ownerId) {
      return [...connections.values()].filter((item) => item.ownerId === ownerId).map(copy);
    },
    async put(connection, expectedVersion) {
      const current = connections.get(connection.id)?.version ?? null;
      if (current !== expectedVersion) return null;
      const version = Math.max(connection.version, (connectionFloor.get(connection.id) ?? 0) + 1);
      const stored = { ...copy(connection), version };
      connections.set(connection.id, stored);
      connectionFloor.set(connection.id, version);
      return copy(stored);
    },
    async remove(id) {
      connections.delete(id);
      credentials.delete(id);
    },
    async loadCredentials(id) {
      const found = credentials.get(id);
      return found ? copy(found) : null;
    },
    async saveCredentials(id, next, expectedVersion) {
      const current = credentials.get(id)?.version ?? null;
      if (current !== expectedVersion) return null;
      const version = Math.max(next.version, (credentialsFloor.get(id) ?? 0) + 1);
      const stored = { ...copy(next), version };
      credentials.set(id, stored);
      credentialsFloor.set(id, version);
      return copy(stored);
    },
  };
}

export function createMemoryStateStore(): OAuthStateStore {
  const states = new Map<string, OAuthState>();
  return {
    async put(state, value) {
      states.set(state, { ...value });
    },
    async take(state) {
      const found = states.get(state) ?? null;
      states.delete(state);
      return found;
    },
  };
}

/** The journal in memory also shows what it holds, for a test. */
export interface MemoryDeliveryJournal extends DeliveryJournal {
  entries(): DeliveryJournalEntry[];
}

/**
 * A journal in memory: it survives nothing, so it only makes the order right. Production needs one on a database. It is one clock
 * for every process that shares it (`now` may be injected).
 */
export function createMemoryJournal(options: { now?: () => number } = {}): MemoryDeliveryJournal {
  const now = options.now ?? Date.now;
  const entries = new Map<string, DeliveryJournalEntry>();
  const leases = new Map<string, number>();
  const frames = new Map<string, number>();
  const copy = (entry: DeliveryJournalEntry): DeliveryJournalEntry => ({
    ...entry,
    connectionIds: [...entry.connectionIds],
  });
  return {
    entries: () => [...entries.values()].map(copy),
    async record(entry, leaseMs) {
      // A repeat of an id whose lease holds changes nothing: neither its owner nor its lease. Once the lease ended the recorder takes it.
      if (entries.has(entry.id) && (leases.get(entry.id) ?? 0) > now()) return;
      entries.set(entry.id, copy(entry));
      leases.set(entry.id, now() + leaseMs);
    },
    async settle(id) {
      entries.delete(id);
      leases.delete(id);
    },
    async renew(instance, ids, leaseMs) {
      for (const id of ids)
        if (entries.get(id)?.instance === instance) leases.set(id, now() + leaseMs);
    },
    async claimExpired(instance, leaseMs, limit) {
      const taken: DeliveryJournalEntry[] = [];
      for (const entry of entries.values()) {
        if (taken.length >= limit) break;
        if ((leases.get(entry.id) ?? 0) > now()) continue;
        entry.instance = instance;
        leases.set(entry.id, now() + leaseMs);
        taken.push(copy(entry));
      }
      return taken;
    },
    async release(instance) {
      for (const entry of entries.values())
        if (entry.instance === instance) leases.set(entry.id, 0);
    },
    async lastFrame(appId) {
      return frames.get(appId) ?? null;
    },
    async saveLastFrame(appId, at) {
      frames.set(appId, at);
    },
  };
}
