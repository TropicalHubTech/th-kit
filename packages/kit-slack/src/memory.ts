// In-memory stores for tests and development. A restart forgets every token: a project stores connections and credentials in a
// database it protects.
import type {
  ConnectionStore,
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
    async save(connection) {
      connections.set(connection.id, copy(connection));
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
