// The token of a connection: handed out from the store, refreshed before it expires when rotation is on, and never copied anywhere
// else. One refresh at a time per connection in this process; across processes the store's compare-and-swap decides, and a
// process that lost the race uses the tokens of the winner instead of failing the connection. Tokens that were rotated and stored
// outlive a `needs_reauth` that a loser marked before they landed: that reason (and only that one) is lifted.
import { DeadlineError, outside } from "./deadline.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { patchConnection } from "./patch.ts";
import type { Transport } from "./transport.ts";
import { isObject } from "./transport.ts";
import type {
  ConnectionStore,
  SlackAppConfig,
  SlackConnection,
  SlackCredentials,
} from "./types.ts";

/** A token is refreshed this long before it expires. */
export const REFRESH_MARGIN_MS = 5 * 60_000;

/** A secret given as text or as a function, which must not be empty: an empty secret is a setting that did not arrive. */
export const resolveSecret = async (value: string | (() => string | Promise<string>)) => {
  const secret = typeof value === "function" ? await value() : value;
  if (typeof secret !== "string" || secret === "")
    throw new SlackError({
      kind: "auth",
      operation: "secret",
      hint: "A secret of the app is empty: set it before using the app.",
    });
  return secret;
};

export const basicAuth = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

export const limiterKeyOf = (app: Pick<SlackAppConfig, "appId" | "teamId">, method: string) =>
  `${app.appId}:${app.teamId}:${method}`;

export interface CredentialManager {
  /** The USER token of the connection, refreshed when it is near its end. */
  userToken(connectionId: string): Promise<string>;
  /** Forces one refresh (after `token_expired`). Returns false when the token does not rotate. */
  refresh(connectionId: string): Promise<boolean>;
}

/** How long a process that lost a refresh waits for the tokens of the winner to be stored, in real time. */
export const WINNER_WAIT_MS = 5_000;

export function createCredentialManager(options: {
  store: ConnectionStore;
  apps: ReadonlyMap<string, SlackAppConfig>;
  transport: Transport;
  /** Marks the connection `needs_reauth` (see `markNeedsReauth`). */
  needsReauth: (connectionId: string) => Promise<void>;
  /** Default `WINNER_WAIT_MS`. */
  winnerWaitMs?: number;
}): CredentialManager {
  const { store, apps, transport } = options;
  const winnerWaitMs = options.winnerWaitMs ?? WINNER_WAIT_MS;
  const inFlight = new Map<string, Promise<SlackCredentials>>();

  async function load(connectionId: string): Promise<[SlackConnection, SlackCredentials]> {
    const connection = await store.get(connectionId);
    const credentials = await store.loadCredentials(connectionId);
    if (!connection || !credentials)
      throw new SlackError({
        kind: "auth",
        operation: "credentials",
        hint: "There is no stored connection for this id: the person has to connect.",
      });
    if (connection.status === "revoked" || connection.status === "needs_reauth")
      throw new SlackError({
        kind: "auth",
        operation: "credentials",
        hint: `The connection is ${connection.status}: the person has to connect again.`,
      });
    return [connection, credentials];
  }

  const due = (expiresAt: number | null | undefined) =>
    typeof expiresAt === "number" && expiresAt - transport.now() <= REFRESH_MARGIN_MS;

  async function redeem(connection: SlackConnection, credentials: SlackCredentials) {
    const app = apps.get(connection.appId);
    const refreshToken = credentials.userRefreshToken;
    if (!app || !refreshToken)
      throw new SlackError({
        kind: "auth",
        operation: "oauth.v2.access",
        hint: "Nothing to refresh with.",
      });
    const body = await transport.call({
      method: "oauth.v2.access",
      authorization: basicAuth(app.clientId, await resolveSecret(app.clientSecret)),
      access: "write",
      limiterKey: limiterKeyOf(app, "oauth.v2.access"),
      params: { grant_type: "refresh_token", refresh_token: refreshToken },
    });
    const nested = isObject(body.authed_user) ? body.authed_user : null;
    // The user token is the one that is read from; a bot token at the top of the answer is never taken for it.
    const source = nested?.access_token ? nested : body.token_type === "bot" ? null : body;
    const token = source?.access_token;
    if (source === null || typeof token !== "string" || token === "")
      throw new SlackError({
        kind: "auth",
        operation: "oauth.v2.access",
        hint: "Slack answered a refresh without a user token.",
      });
    const next = typeof source.refresh_token === "string" ? source.refresh_token : refreshToken;
    const expiresIn = typeof source.expires_in === "number" ? source.expires_in : null;
    return {
      ...credentials,
      userToken: token,
      userRefreshToken: next,
      userExpiresAt: expiresIn === null ? null : transport.now() + expiresIn * 1000,
    };
  }

  /**
   * The credentials another process stored after `version`, waiting for them up to `waitMs` of REAL time: a clock or a sleep that
   * is injected (and so instant) never shortens the wait. Null when none appeared.
   */
  async function newerThan(connectionId: string, version: number, waitMs: number) {
    const started = performance.now();
    for (let step = 0; step < 12; step++) {
      const latest = await store.loadCredentials(connectionId);
      if (latest && latest.version !== version) return latest;
      const left = waitMs - (performance.now() - started);
      if (left <= 0) break;
      const delay = Math.min(100 * 2 ** step, 1_000, left);
      await Promise.all([transport.sleep(delay), new Promise((done) => setTimeout(done, delay))]);
    }
    return null;
  }

  /**
   * Valid tokens are stored, so a `needs_reauth` marked by a refresh that lost the race (or by a read that was stale) is wrong and
   * is lifted. Only that reason: a pause, a revocation and a connection the owner removed stay as they are.
   */
  async function liftStaleReauth(connectionId: string) {
    try {
      if ((await store.get(connectionId))?.status !== "needs_reauth") return;
      await patchConnection(store, connectionId, (current) =>
        current.status === "needs_reauth" ? { ...current, status: "active" } : current,
      );
    } catch {
      /* the tokens are stored; the next refresh lifts it */
    }
  }

  async function refreshOnce(connectionId: string): Promise<SlackCredentials> {
    const [connection, credentials] = await load(connectionId);
    try {
      const next = { ...(await redeem(connection, credentials)), version: credentials.version + 1 };
      // The refresh token was spent by `redeem`: a store that blinks must not lose the tokens Slack just rotated, so the save is
      // tried again a few times before giving up.
      let saved: SlackCredentials | null = null;
      for (let attempt = 0; ; attempt++) {
        try {
          saved = await store.saveCredentials(connectionId, next, credentials.version);
          break;
        } catch (error) {
          // A write that answers late may still land: when it does, the tokens it stored are the ones that live.
          if (error instanceof DeadlineError)
            void error.late.then((landed) => (landed ? liftStaleReauth(connectionId) : undefined));
          if (attempt >= 2) throw error;
          await transport.sleep(100 * 2 ** attempt);
        }
      }
      if (saved) {
        await liftStaleReauth(connectionId);
        return saved;
      }
      // Another process refreshed first: its tokens are the ones that live now.
      const [, current] = await load(connectionId);
      return current;
    } catch (error) {
      // A refusal may only mean another process used the single-use refresh token first: when what is stored moved, that process
      // won and its token is good, so the winner is waited for (it may write late) before anybody is told to connect again.
      const refused = isSlackError(error) && (error.kind === "auth" || error.kind === "validation");
      const winner = await newerThan(connectionId, credentials.version, refused ? winnerWaitMs : 0);
      if (winner) return winner;
      // The refusal is what the caller is told, whatever happens to the store meanwhile.
      if (refused) {
        await options.needsReauth(connection.id).catch(() => undefined);
        // The winner may have written between the last look and the mark: its tokens are the ones that live.
        const landed = await newerThan(connectionId, credentials.version, 0).catch(() => null);
        if (landed) {
          await liftStaleReauth(connectionId);
          return landed;
        }
      }
      throw error;
    }
  }

  // Two refreshes of one connection never run at the same time in this process, or the loser of the compare-and-swap would
  // throw away tokens Slack already rotated.
  function singleFlight(connectionId: string): Promise<SlackCredentials> {
    const running = inFlight.get(connectionId);
    if (running) return running;
    // Whoever started it, a refresh runs to its own deadline: a stop never cuts one after Slack rotated the tokens.
    const started = outside(() => refreshOnce(connectionId)).finally(() =>
      inFlight.delete(connectionId),
    );
    inFlight.set(connectionId, started);
    return started;
  }

  return {
    async userToken(connectionId) {
      const [, credentials] = await load(connectionId);
      if (!due(credentials.userExpiresAt)) return credentials.userToken;
      return (await singleFlight(connectionId)).userToken;
    },
    async refresh(connectionId) {
      const [, credentials] = await load(connectionId);
      if (!credentials.userRefreshToken) return false;
      await singleFlight(connectionId);
      return true;
    },
  };
}
