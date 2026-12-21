// A call made as one connection: its token (refreshed when rotation is on), the limiter of its app and workspace, and the
// handling of what a dead token means. Every call uses the USER token of the person.
import type { CredentialManager } from "./credentials.ts";
import { limiterKeyOf } from "./credentials.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { METHOD_SCOPES } from "./scopes.ts";
import type { SlackBody, Transport } from "./transport.ts";
import { hintFor } from "./transport.ts";
import type { ConnectionStore, SlackAppConfig, SlackConnection, SlackLogger } from "./types.ts";

export interface Caller {
  readonly connection: SlackConnection;
  call(
    method: string,
    params: Record<string, unknown>,
    access: "read" | "write",
  ): Promise<SlackBody>;
  /** The user token, for the one fetch that is not a Web API call (a file download). */
  userToken(): Promise<string>;
  readonly transport: Transport;
}

// Failing to get a token (or to refresh it) happens before the request leaves: whatever the refresh was unsure of, this request
// was not sent.
const notSent = (error: unknown, operation: string) =>
  isSlackError(error, "unknown_outcome")
    ? new SlackError({
        kind: "unavailable",
        operation,
        failure: error.failure,
        hint: hintFor("unavailable"),
        cause: error,
      })
    : error;

export function createCallers(options: {
  store: ConnectionStore;
  apps: ReadonlyMap<string, SlackAppConfig>;
  transport: Transport;
  credentials: CredentialManager;
  /** Marks the connection `needs_reauth` (see `markNeedsReauth`). */
  needsReauth: (connectionId: string) => Promise<void>;
  log?: SlackLogger | undefined;
}): (connectionId: string) => Promise<Caller> {
  const { store, apps, transport, credentials } = options;
  return async (connectionId) => {
    const connection = await store.get(connectionId);
    if (!connection)
      throw new SlackError({
        kind: "not_found",
        operation: "connection",
        hint: "There is no such connection.",
      });
    const app = apps.get(connection.appId);
    if (!app)
      throw new SlackError({
        kind: "unsupported",
        operation: "connection",
        hint: "The app of this connection is not declared.",
      });
    if (connection.status !== "active" && connection.status !== "paused")
      throw new SlackError({
        kind: "auth",
        operation: "connection",
        hint: `The connection is ${connection.status}: the person has to connect again.`,
      });

    return {
      connection,
      transport,
      userToken: () =>
        credentials.userToken(connectionId).catch((error) => {
          throw notSent(error, "files.download");
        }),
      async call(method, params, access) {
        let usedToken = "";
        // The owner may have paused it since the connection was read: a paused connection reads nothing, with any token.
        if (access === "read" && (await store.get(connectionId))?.status === "paused")
          throw new SlackError({
            kind: "forbidden",
            operation: method,
            hint: "This connection is paused: it reads nothing.",
          });
        const once = async (): Promise<SlackBody> => {
          try {
            usedToken = await credentials.userToken(connectionId);
          } catch (error) {
            throw notSent(error, method);
          }
          return transport.call({
            method,
            token: usedToken,
            params,
            access,
            limiterKey: limiterKeyOf(app!, method),
          });
        };
        try {
          try {
            return await once();
          } catch (error) {
            if (isSlackError(error, "auth") && error.code === "token_expired") {
              const refreshed = await credentials.refresh(connectionId).catch((failure) => {
                throw notSent(failure, method);
              });
              if (refreshed) return await once();
            }
            throw error;
          }
        } catch (error) {
          if (!isSlackError(error)) throw error;
          if (error.kind === "auth") {
            // Another process may have rotated the token while this call was in flight: when the stored token is not the one
            // this call used, the call is made again with it before anybody is told to connect again.
            const stored = await credentials.userToken(connectionId).catch(() => "");
            if (stored !== "" && usedToken !== "" && stored !== usedToken) return await once();
            // The answer to the caller is the auth error, whatever happens to the store meanwhile.
            await options.needsReauth(connection.id).then(
              () =>
                options.log?.({
                  event: "connection_needs_reauth",
                  appId: app!.appId,
                  teamId: app!.teamId,
                }),
              () => options.log?.({ event: "connection_needs_reauth_failed", appId: app!.appId }),
            );
          }
          if (error.kind === "missing_scope") {
            const scopes = METHOD_SCOPES[method] ?? [];
            throw new SlackError({
              kind: "missing_scope",
              operation: method,
              status: error.status,
              code: error.code,
              missingScopes: scopes,
              hint:
                scopes.length > 0
                  ? `${hintFor("missing_scope")} ${method} needs ${scopes.join(" or ")} (the one of the conversation kind).`
                  : hintFor("missing_scope"),
            });
          }
          throw error;
        }
      },
    };
  };
}
