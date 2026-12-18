// Tokens of a connection: handed out from the store, refreshed before they expire when rotation is on, and never copied anywhere
// else. One refresh at a time per connection in this process; across processes the store's compare-and-swap decides.
import { patchConnection } from "./patch.ts";
import { SlackError, isSlackError } from "./errors.ts";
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

export const resolveSecret = async (value: string | (() => string | Promise<string>)) =>
  typeof value === "function" ? await value() : value;

export const basicAuth = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

export const limiterKeyOf = (app: Pick<SlackAppConfig, "appId" | "teamId">, method: string) =>
  `${app.appId}:${app.teamId}:${method}`;

export interface CredentialManager {
  /** The USER token of the connection, refreshed when it is near its end. */
  userToken(connectionId: string): Promise<string>;
  /** The bot token, only to send. Null when the app was installed without a bot. */
  botToken(connectionId: string): Promise<string | null>;
  /** Forces one refresh (after `token_expired`). Returns false when the token does not rotate. */
  refresh(connectionId: string): Promise<boolean>;
}

type Kind = "user" | "bot";

export function createCredentialManager(options: {
  store: ConnectionStore;
  apps: ReadonlyMap<string, SlackAppConfig>;
  transport: Transport;
}): CredentialManager {
  const { store, apps, transport } = options;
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

  async function redeem(connection: SlackConnection, credentials: SlackCredentials, kind: Kind) {
    const app = apps.get(connection.appId);
    const refreshToken =
      kind === "user" ? credentials.userRefreshToken : credentials.botRefreshToken;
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
    const source = kind === "user" && nested?.access_token ? nested : body;
    const token = source.access_token;
    if (typeof token !== "string" || token === "")
      throw new SlackError({
        kind: "auth",
        operation: "oauth.v2.access",
        hint: "Slack answered a refresh without a token.",
      });
    const next = typeof source.refresh_token === "string" ? source.refresh_token : refreshToken;
    const expiresIn = typeof source.expires_in === "number" ? source.expires_in : null;
    const expiresAt = expiresIn === null ? null : transport.now() + expiresIn * 1000;
    return kind === "user"
      ? { ...credentials, userToken: token, userRefreshToken: next, userExpiresAt: expiresAt }
      : { ...credentials, botToken: token, botRefreshToken: next, botExpiresAt: expiresAt };
  }

  async function refreshKind(connectionId: string, kind: Kind): Promise<SlackCredentials> {
    const [connection, credentials] = await load(connectionId);
    try {
      const next = {
        ...(await redeem(connection, credentials, kind)),
        version: credentials.version + 1,
      };
      if (await store.saveCredentials(connectionId, next, credentials.version)) return next;
      // Another process refreshed first: its tokens are the ones that live now.
      const [, current] = await load(connectionId);
      return current;
    } catch (error) {
      // A refresh Slack refuses is final: the person has to connect again. A network failure is not.
      if (isSlackError(error) && (error.kind === "auth" || error.kind === "validation"))
        await patchConnection(store, connection.id, (current) => ({
          ...current,
          status: "needs_reauth",
        }));
      throw error;
    }
  }

  // The user token and the bot token share one version: two refreshes of one connection never run at the same time, or the loser of
  // the compare-and-swap would throw away tokens Slack already rotated.
  const turns = new Map<string, Promise<unknown>>();
  function inTurn<T>(connectionId: string, work: () => Promise<T>): Promise<T> {
    const previous = turns.get(connectionId) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    turns.set(connectionId, tail);
    void tail.then(() => {
      if (turns.get(connectionId) === tail) turns.delete(connectionId);
    });
    return run;
  }

  function singleFlight(connectionId: string, kind: Kind): Promise<SlackCredentials> {
    const key = `${connectionId}:${kind}`;
    const running = inFlight.get(key);
    if (running) return running;
    const started = inTurn(connectionId, () => refreshKind(connectionId, kind)).finally(() =>
      inFlight.delete(key),
    );
    inFlight.set(key, started);
    return started;
  }

  return {
    async userToken(connectionId) {
      const [, credentials] = await load(connectionId);
      if (!due(credentials.userExpiresAt)) return credentials.userToken;
      return (await singleFlight(connectionId, "user")).userToken;
    },
    async botToken(connectionId) {
      const [, credentials] = await load(connectionId);
      if (!credentials.botToken) return null;
      if (!due(credentials.botExpiresAt)) return credentials.botToken;
      return (await singleFlight(connectionId, "bot")).botToken ?? null;
    },
    async refresh(connectionId) {
      const [, credentials] = await load(connectionId);
      if (!credentials.userRefreshToken) return false;
      await singleFlight(connectionId, "user");
      return true;
    },
  };
}
