// Connecting a person: OAuth v2 with user scopes. The `state` is random, works once, expires in 10 minutes (the code does too) and
// is tied to the person who started it; the exchange is refused for another workspace, an org-wide install or an account that
// another person already connected.
import { basicAuth, limiterKeyOf, resolveSecret, revokeToken } from "./credentials.ts";
import { SlackDeclarationError, SlackError } from "./errors.ts";
import { isOwnerId } from "./ids.ts";
import { scopesFor, checkScopes, type ScopeCheck } from "./scopes.ts";
import type { Transport } from "./transport.ts";
import { hintFor, isObject } from "./transport.ts";
import type {
  ConnectionStore,
  OAuthState,
  OAuthStateStore,
  SlackAppConfig,
  SlackCapability,
  SlackConnection,
  SlackCredentials,
} from "./types.ts";

/** The state expires with the code Slack hands back: 10 minutes. */
export const STATE_TTL_MS = 10 * 60_000;
const AUTHORIZE_URL = "https://slack.com/oauth/v2/authorize";

export interface AuthorizeInput {
  appId: string;
  /** The person in the project who is connecting. */
  ownerId: string;
  capabilities: readonly SlackCapability[];
  /** An HTTPS URL registered in the app. Slack requires HTTPS for the redirect: in development use an https tunnel. */
  redirectUri: string;
}

export interface CompleteInput {
  appId: string;
  code: string;
  state: string;
  /** What the project needs from this connection: the result says which scopes are still missing. */
  capabilities?: readonly SlackCapability[];
  /** The person logged in at the callback: it must be the one who started. */
  ownerId: string;
  redirectUri: string;
}

export interface Connected {
  connection: SlackConnection;
  scopeCheck: ScopeCheck;
}

export interface OAuth {
  authorizeUrl(input: AuthorizeInput): Promise<{ url: string; state: string }>;
  complete(input: CompleteInput): Promise<Connected>;
  /** Revokes the tokens at Slack and forgets the connection. A token Slack already revoked is not an error. */
  disconnect(connectionId: string, ownerId: string): Promise<void>;
}

/** What to tell the person when Slack sends them back with `?error=`. Plain text, no Slack message. */
export function explainOAuthError(code: string): string {
  if (code === "access_denied") return "The person declined the authorization.";
  if (code === "invalid_team_for_non_distributed_app") return hintFor("not_distributed");
  return `Slack could not complete the authorization (${/^[a-z0-9_]{1,60}$/.test(code) ? code : "unknown"}).`;
}

const asString = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export function createOAuth(options: {
  apps: ReadonlyMap<string, SlackAppConfig>;
  store: ConnectionStore;
  states: OAuthStateStore;
  transport: Transport;
  /** Tokens Slack rotated that the store has not taken yet: live, so a disconnect revokes them too. */
  held?: (connectionId: string) => SlackCredentials | undefined;
  /** Drops them once the connection is removed. */
  forget?: (connectionId: string) => void;
  /** Stops the refreshes of a connection while it is disconnected (see `CredentialManager.quiesce`). */
  quiesce?: (connectionId: string) => Promise<() => void>;
  /** Fixed keys only; never a code, token or text. */
  log?: (entry: Record<string, string | number | boolean | null>) => void;
}): OAuth {
  const { apps, store, states, transport } = options;
  const appOf = (appId: string): SlackAppConfig => {
    const app = apps.get(appId);
    if (!app)
      throw new SlackDeclarationError(
        `no app "${appId}" is declared: add it to createSlack({ apps })`,
      );
    return app;
  };
  const requireHttps = (redirectUri: string) => {
    let url: URL;
    try {
      url = new URL(redirectUri);
    } catch {
      throw new SlackDeclarationError("redirectUri is not a URL");
    }
    if (url.protocol !== "https:" || url.hash !== "")
      throw new SlackDeclarationError(
        "redirectUri must be an https URL without a fragment (Slack requires HTTPS; in development use an https tunnel)",
      );
  };

  return {
    async authorizeUrl(input) {
      const app = appOf(input.appId);
      if (!isOwnerId(input.ownerId))
        throw new SlackDeclarationError("ownerId is empty: say which person is connecting");
      requireHttps(input.redirectUri);
      if (input.capabilities.length === 0)
        throw new SlackDeclarationError("declare at least one capability to ask for");
      const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
      await states.put(state, {
        appId: app.appId,
        ownerId: input.ownerId,
        expiresAt: transport.now() + STATE_TTL_MS,
      });
      const query = new URLSearchParams({
        client_id: app.clientId,
        user_scope: scopesFor(input.capabilities).join(","),
        redirect_uri: input.redirectUri,
        team: app.teamId,
        state,
      });
      return { url: `${AUTHORIZE_URL}?${query.toString()}`, state };
    },

    async complete(input) {
      const app = appOf(input.appId);
      const refuse = (kind: SlackError["kind"], hint: string): never => {
        throw new SlackError({ kind, operation: "oauth.complete", hint });
      };
      if (!isOwnerId(input.ownerId))
        return refuse("forbidden", "The person who is connecting is not named: ownerId is empty.");
      const taken: OAuthState | null = await states.take(input.state);
      // The state is spent whatever happens next.
      if (!taken || taken.expiresAt <= transport.now() || taken.appId !== app.appId)
        return refuse("auth", "The authorization link is unknown, used or expired: start again.");
      if (taken.ownerId !== input.ownerId)
        return refuse("forbidden", "The authorization was started by another person.");
      const body = await transport.call({
        method: "oauth.v2.access",
        authorization: basicAuth(app.clientId, await resolveSecret(app.clientSecret)),
        access: "write",
        limiterKey: limiterKeyOf(app, "oauth.v2.access"),
        params: { code: input.code, redirect_uri: input.redirectUri },
      });
      const team = isObject(body.team) ? body.team : {};
      const authed = isObject(body.authed_user) ? body.authed_user : {};
      if (body.is_enterprise_install === true || asString(team.id) === null)
        return refuse(
          "unsupported",
          "Enterprise org-wide installs are not supported: install the app in one workspace.",
        );
      if (team.id !== app.teamId)
        return refuse(
          "not_distributed",
          "The person authorized in a workspace this app does not belong to.",
        );
      const slackUserId = asString(authed.id);
      const userToken = asString(authed.access_token);
      if (!slackUserId || !userToken)
        return refuse("validation", "Slack returned no user token: ask for user scopes.");

      // The token must belong to the person and the workspace the exchange claimed.
      const me = await transport.call({
        method: "auth.test",
        token: userToken,
        access: "read",
        limiterKey: limiterKeyOf(app, "auth.test"),
      });
      if (me.user_id !== slackUserId || me.team_id !== app.teamId)
        return refuse("auth", "The token does not belong to the person Slack named.");

      const id = `${app.appId}:${app.teamId}:${slackUserId}`;
      // The token of the installation's bot, if Slack sent one, is not kept: this version only acts as the person.
      for (let attempt = 0; attempt < 5; attempt++) {
        const existing = await store.get(id);
        if (existing && existing.ownerId !== input.ownerId)
          return refuse("forbidden", "This Slack account is already connected by another person.");
        const previous = await store.loadCredentials(id);
        const credentials: SlackCredentials = {
          userToken,
          userRefreshToken: asString(authed.refresh_token),
          userExpiresAt:
            typeof authed.expires_in === "number"
              ? transport.now() + authed.expires_in * 1000
              : null,
          version: (previous?.version ?? 0) + 1,
        };
        if (!(await store.saveCredentials(id, credentials, previous?.version ?? null))) continue;
        const scopes = (asString(authed.scope) ?? "").split(",").filter(Boolean);
        // Connecting again (to add a scope, say) keeps what the person decided: a pause stays a pause and the listening stays.
        // Only a connection that had stopped working (revoked, needing the person) starts hearing again.
        const connection: SlackConnection = {
          id,
          appId: app.appId,
          teamId: app.teamId,
          slackUserId,
          ownerId: input.ownerId,
          status: existing?.status === "paused" ? "paused" : "active",
          scopes,
          listening: existing?.listening ?? { kinds: [] },
          createdAt: existing?.createdAt ?? transport.now(),
          version: (existing?.version ?? 0) + 1,
        };
        const stored = await store.put(connection, existing?.version ?? null);
        if (stored) {
          options.log?.({ event: "connected", appId: app.appId, teamId: app.teamId });
          return { connection: stored, scopeCheck: checkScopes(scopes, input.capabilities ?? []) };
        }
      }
      return refuse("unavailable", "Another request is connecting this account: try again.");
    },

    async disconnect(connectionId, ownerId) {
      const connection = await store.get(connectionId);
      // The same answer for a connection that is not there and one that is somebody else's.
      if (!connection || !isOwnerId(ownerId) || connection.ownerId !== ownerId)
        throw new SlackError({
          kind: "not_found",
          operation: "disconnect",
          hint: "There is no such connection for this person.",
        });
      const app = apps.get(connection.appId);
      const release = await options.quiesce?.(connectionId);
      try {
        // `auth.revoke` ends one token: revoking the access token leaves the refresh token working (seen in a real workspace), so
        // each is given to it, the access tokens first. The store is read again afterwards: another process may have saved a
        // rotated pair meanwhile.
        const revoked = new Set<string>();
        for (let pass = 0; app && pass < 3; pass++) {
          const credentials = await store.loadCredentials(connectionId);
          // The tokens Slack rotated and the store has not taken yet are live too.
          const held = options.held?.(connectionId);
          const live = [
            credentials?.userToken,
            held?.userToken,
            credentials?.userRefreshToken,
            held?.userRefreshToken,
          ].filter((token): token is string => !!token && !revoked.has(token));
          if (live.length === 0) break;
          for (const token of new Set(live)) {
            await revokeToken(transport, app, token);
            revoked.add(token);
          }
        }
        await store.remove(connectionId);
        options.forget?.(connectionId);
      } finally {
        release?.();
      }
    },
  };
}
