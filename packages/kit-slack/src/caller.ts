// A call made as one connection: its token (refreshed when rotation is on), the limiter of its app and workspace, and the
// handling of what a dead token means. Every call uses the USER token of the person.
import { patchConnection } from "./patch.ts";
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

export function createCallers(options: {
  store: ConnectionStore;
  apps: ReadonlyMap<string, SlackAppConfig>;
  transport: Transport;
  credentials: CredentialManager;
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
      userToken: () => credentials.userToken(connectionId),
      async call(method, params, access) {
        let usedToken = "";
        const once = async (): Promise<SlackBody> => {
          usedToken = await credentials.userToken(connectionId);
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
            if (
              isSlackError(error, "auth") &&
              error.code === "token_expired" &&
              (await credentials.refresh(connectionId))
            )
              return await once();
            throw error;
          }
        } catch (error) {
          if (!isSlackError(error)) throw error;
          if (error.kind === "auth") {
            // Another process may have rotated the token while this call was in flight: when the stored token is not the one
            // this call used, the call is made again with it before anybody is told to connect again.
            const stored = await credentials.userToken(connectionId).catch(() => "");
            if (stored !== "" && usedToken !== "" && stored !== usedToken) return await once();
            await patchConnection(store, connection.id, (current) => ({
              ...current,
              // A pause is the owner's decision and outlives the token: it is not turned into something else.
              status:
                current.status === "revoked" || current.status === "paused"
                  ? current.status
                  : "needs_reauth",
            }));
            options.log?.({
              event: "connection_needs_reauth",
              appId: app!.appId,
              teamId: app!.teamId,
            });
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
