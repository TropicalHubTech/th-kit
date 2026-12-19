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
      if (current !== expectedVersion) return false;
      connections.set(connection.id, copy(connection));
      return true;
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
      if (current !== expectedVersion) return false;
      credentials.set(id, copy(next));
      return true;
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

/** A journal in memory: it survives nothing, so it only makes the order right. Production needs one on a database. */
export function createMemoryJournal(): DeliveryJournal {
  const entries = new Map<string, DeliveryJournalEntry>();
  const frames = new Map<string, number>();
  return {
    async record(entry) {
      entries.set(entry.id, { ...entry });
    },
    async settle(id) {
      entries.delete(id);
    },
    async pending() {
      return [...entries.values()].map((entry) => ({ ...entry }));
    },
    async lastFrame(appId) {
      return frames.get(appId) ?? null;
    },
    async saveLastFrame(appId, at) {
      frames.set(appId, at);
    },
  };
}
