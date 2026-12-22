// What an OAuth authorization server keeps: the apps that ask (clients), the codes in flight, the grants a person gave and the
// tokens of each grant. Secrets (codes, tokens) are only ever here as hashes.

export interface OAuthClientRecord {
  /** The `client_id`: random for a registered client, the HTTPS URL of its metadata document for the other kind. */
  id: string;
  kind: "registered" | "metadata";
  /** What the app says it is called. Self-asserted: show it beside `uri` and the redirect host, never alone. */
  name: string;
  uri: string | null;
  logoUri: string | null;
  redirectUris: string[];
  createdAt: Date;
  /** A metadata client is a copy of a document somebody else hosts: it counts until here, then is fetched again. */
  expiresAt: Date | null;
  /** For a registered app: the network that registered it, so one network cannot fill the table. */
  network?: string | null;
}

/** A person's permission to one app: what lets its tokens exist, and what they take back when it ends. */
export interface OAuthGrantRecord {
  id: string;
  /** Raised by every change a screen could show: made, used, revoked. */
  version: number;
  subject: string;
  clientId: string;
  scopes: string[];
  /** The resource (audience) every token of this grant is for. */
  resource: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  /** The last moment tokens may be renewed, however often they are. */
  expiresAt: Date;
}

export interface OAuthCodeRecord {
  hash: string;
  clientId: string;
  subject: string;
  redirectUri: string;
  scopes: string[];
  resource: string;
  /** The PKCE S256 challenge the token request must answer. */
  challenge: string;
  expiresAt: Date;
  /** Set by the one request that spends it. */
  usedAt: Date | null;
  /** The grant its exchange made: what a second use takes back. */
  grantId: string | null;
}

export interface OAuthTokenRecord {
  hash: string;
  kind: "access" | "refresh";
  grantId: string;
  expiresAt: Date;
  /** A refresh token is spent when it is exchanged for the next one; spending it again means somebody copied it. */
  usedAt: Date | null;
}

export type OAuthRotation =
  | { status: "rotated"; grant: OAuthGrantRecord }
  | { status: "reused"; grantId: string }
  | { status: "unknown" };

/** Persistence of the OAuth server. `runOAuthStoreConformance` proves a store of your own. */
export interface OAuthStore {
  /** Inserts or replaces by id. */
  saveClient(client: OAuthClientRecord): Promise<void>;
  findClient(id: string): Promise<OAuthClientRecord | null>;
  /**
   * Registered (not metadata) clients no grant was ever made for: the ones that count against the caps, and that purge removes.
   * Of one network when `network` is given.
   */
  countUnusedRegisteredClients(network?: string): Promise<number>;
  /**
   * Removes up to `count` of those clients, the oldest first, that were registered before `olderThan` (of one network when
   * `network` is given). The number removed. What makes room when a cap is reached, without waiting for the purge.
   */
  evictUnusedRegisteredClients(olderThan: Date, count: number, network?: string): Promise<number>;
  /** Marks a consent request as answered: true for exactly one caller, false for any later one. `expiresAt` is when it can be forgotten. */
  claimTicket(id: string, expiresAt: Date): Promise<boolean>;
  insertCode(code: OAuthCodeRecord): Promise<void>;
  /**
   * Spends the code: the record with `reused: false` for exactly one caller while it is unspent and unexpired. Any later caller
   * gets `reused: true` (its record says which grant to take back). Unknown: null. Atomic. A code presented again before its
   * grant is written is remembered as such: `createGrant` then refuses it.
   */
  takeCode(hash: string, at: Date): Promise<{ code: OAuthCodeRecord; reused: boolean } | null>;
  /**
   * Writes the grant and its first tokens and ties them to the code that made them, as one change. False, and nothing written,
   * when the app no longer exists (a purge came between the check and this): a grant must never outlive its app. The same when
   * the code was presented a second time meanwhile.
   */
  createGrant(
    grant: OAuthGrantRecord,
    tokens: readonly OAuthTokenRecord[],
    codeHash: string,
  ): Promise<boolean>;
  /** A token and its grant as stored, valid or not: the server decides. */
  findToken(hash: string): Promise<{ token: OAuthTokenRecord; grant: OAuthGrantRecord } | null>;
  /**
   * Spends a refresh token and writes the pair `build` makes from its grant, as one change, for exactly one caller while the
   * token is unspent, unexpired and its grant is neither revoked nor expired. The second caller of a spent token gets `reused`.
   */
  rotateRefresh(
    hash: string,
    at: Date,
    build: (grant: OAuthGrantRecord) => readonly OAuthTokenRecord[],
  ): Promise<OAuthRotation>;
  /** Marks the grant as used now and raises its version. Null when it does not exist. */
  touchGrant(id: string, at: Date): Promise<OAuthGrantRecord | null>;
  findGrant(id: string): Promise<OAuthGrantRecord | null>;
  /** The live grants of a person (not revoked, not expired), oldest first. */
  listGrants(subject: string, at: Date): Promise<OAuthGrantRecord[]>;
  /**
   * Ends a grant and deletes its tokens; with `subject`, only if it is that person's. The record after the change, or null when
   * there is none to end (unknown, somebody else's or already revoked).
   */
  revokeGrant(id: string, at: Date, subject?: string): Promise<OAuthGrantRecord | null>;
  /**
   * Ends every live grant of a person and voids the codes they were given that have no grant yet, spent or not: `takeCode` then
   * answers `reused` and `createGrant` refuses. A grant being written at that moment is either refused or ended here.
   */
  revokeGrantsOf(subject: string, at: Date): Promise<OAuthGrantRecord[]>;
  /**
   * Removes what stopped counting: codes, tokens, answered consent requests and ended grants that ended before `before`, and the
   * registered clients nobody ever made a grant for that were registered before `unusedClientsBefore`.
   */
  purge(before: Date, unusedClientsBefore: Date): Promise<void>;
}

const copy = <Record extends object>(record: Record): Record => structuredClone(record) as Record;

/** The in-memory store: tests and local development. */
export function createMemoryOAuthStore(): OAuthStore {
  const clients = new Map<string, OAuthClientRecord>();
  const codes = new Map<string, OAuthCodeRecord>();
  const tokens = new Map<string, OAuthTokenRecord>();
  const grants = new Map<string, OAuthGrantRecord>();
  const tickets = new Map<string, Date>();
  /** Hashes of the codes presented again before their grant was written. */
  const replayed = new Set<string>();

  const unusedRegistered = (network?: string) => {
    const used = new Set([...grants.values()].map((grant) => grant.clientId));
    return [...clients.values()].filter(
      (client) =>
        client.kind === "registered" &&
        !used.has(client.id) &&
        (network === undefined || client.network === network),
    );
  };
  const isLive = (grant: OAuthGrantRecord, at: Date) =>
    grant.revokedAt === null && grant.expiresAt > at;
  const end = (grant: OAuthGrantRecord, at: Date): OAuthGrantRecord => {
    grant.revokedAt = at;
    grant.version += 1;
    for (const [hash, token] of tokens) if (token.grantId === grant.id) tokens.delete(hash);
    return copy(grant);
  };

  return {
    async saveClient(client) {
      clients.set(client.id, copy(client));
    },
    async findClient(id) {
      const client = clients.get(id);
      return client ? copy(client) : null;
    },
    async countUnusedRegisteredClients(network) {
      return unusedRegistered(network).length;
    },
    async evictUnusedRegisteredClients(olderThan, count, network) {
      const oldest = unusedRegistered(network)
        .filter((client) => client.createdAt < olderThan)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, Math.max(0, count));
      for (const client of oldest) clients.delete(client.id);
      return oldest.length;
    },
    async claimTicket(id, expiresAt) {
      if (tickets.has(id)) return false;
      tickets.set(id, expiresAt);
      return true;
    },
    async insertCode(code) {
      codes.set(code.hash, copy(code));
    },
    async takeCode(hash, at) {
      const code = codes.get(hash);
      if (!code) return null;
      if (code.usedAt) {
        if (code.grantId === null) replayed.add(hash);
        return { code: copy(code), reused: true };
      }
      code.usedAt = at;
      return { code: copy(code), reused: false };
    },
    async createGrant(grant, issued, codeHash) {
      if (!clients.has(grant.clientId) || replayed.has(codeHash)) return false;
      grants.set(grant.id, copy(grant));
      for (const token of issued) tokens.set(token.hash, copy(token));
      const code = codes.get(codeHash);
      if (code) code.grantId = grant.id;
      return true;
    },
    async findToken(hash) {
      const token = tokens.get(hash);
      const grant = token && grants.get(token.grantId);
      return token && grant ? { token: copy(token), grant: copy(grant) } : null;
    },
    async rotateRefresh(hash, at, build) {
      const token = tokens.get(hash);
      if (!token || token.kind !== "refresh") return { status: "unknown" };
      if (token.usedAt) return { status: "reused", grantId: token.grantId };
      const grant = grants.get(token.grantId);
      if (!grant || !isLive(grant, at) || token.expiresAt <= at) return { status: "unknown" };
      token.usedAt = at;
      for (const next of build(copy(grant))) tokens.set(next.hash, copy(next));
      return { status: "rotated", grant: copy(grant) };
    },
    async touchGrant(id, at) {
      const grant = grants.get(id);
      if (!grant) return null;
      grant.lastUsedAt = at;
      grant.version += 1;
      return copy(grant);
    },
    async findGrant(id) {
      const grant = grants.get(id);
      return grant ? copy(grant) : null;
    },
    async listGrants(subject, at) {
      return [...grants.values()]
        .filter((grant) => grant.subject === subject && isLive(grant, at))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(copy);
    },
    async revokeGrant(id, at, subject) {
      const grant = grants.get(id);
      if (!grant || grant.revokedAt || (subject !== undefined && grant.subject !== subject))
        return null;
      return end(grant, at);
    },
    async revokeGrantsOf(subject, at) {
      for (const [hash, code] of codes)
        if (code.subject === subject && code.grantId === null) {
          code.usedAt ??= at;
          replayed.add(hash);
        }
      return [...grants.values()]
        .filter((grant) => grant.subject === subject && !grant.revokedAt)
        .map((grant) => end(grant, at));
    },
    async purge(before, unusedClientsBefore) {
      for (const [hash, code] of codes)
        if (code.expiresAt < before) {
          codes.delete(hash);
          replayed.delete(hash);
        }
      for (const [hash, token] of tokens) if (token.expiresAt < before) tokens.delete(hash);
      for (const [id, expiresAt] of tickets) if (expiresAt < before) tickets.delete(id);
      for (const [id, grant] of grants)
        if ((grant.revokedAt ?? grant.expiresAt) < before) grants.delete(id);
      const used = new Set([...grants.values()].map((grant) => grant.clientId));
      for (const [id, client] of clients) {
        const stoppedCounting =
          client.kind === "registered"
            ? client.createdAt < unusedClientsBefore
            : client.expiresAt !== null && client.expiresAt < before;
        if (stoppedCounting && !used.has(id)) clients.delete(id);
      }
    },
  };
}
