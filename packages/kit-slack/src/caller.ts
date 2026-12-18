// A call made as one connection: its token (refreshed when rotation is on), the limiter of its app and workspace, and the
// handling of what a dead token means. Reads always use the USER token; the bot token only sends.
import { patchConnection } from "./patch.ts";
import type { CredentialManager } from "./credentials.ts";
import { limiterKeyOf } from "./credentials.ts";
import { SlackError, isSlackError } from "./errors.ts";
import { METHOD_SCOPES } from "./scopes.ts";
import type { SlackBody, Transport } from "./transport.ts";
import { hintFor } from "./transport.ts";
import type { ConnectionStore, SlackAppConfig, SlackConnection, SlackLogger } from "./types.ts";

export interface CallOptions {
  /** `bot` only for sending as the bot. Default `user`. */
  as?: "user" | "bot";
}

export interface Caller {
  readonly connection: SlackConnection;
  call(
    method: string,
    params: Record<string, unknown>,
    access: "read" | "write",
    options?: CallOptions,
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

    async function once(
      method: string,
      params: Record<string, unknown>,
      access: "read" | "write",
      as: "user" | "bot",
    ) {
      const token =
        as === "bot"
          ? await credentials.botToken(connectionId)
          : await credentials.userToken(connectionId);
      if (token === null)
        throw new SlackError({
          kind: "unsupported",
          operation: method,
          hint: "The app was installed without a bot: ask for the bot scope when connecting.",
        });
      return transport.call({
        method,
        token,
        params,
        access,
        limiterKey: limiterKeyOf(app!, method),
      });
    }

    return {
      connection,
      transport,
      userToken: () => credentials.userToken(connectionId),
      async call(method, params, access, callOptions = {}) {
        const as = callOptions.as ?? "user";
        try {
          try {
            return await once(method, params, access, as);
          } catch (error) {
            if (
              as === "user" &&
              isSlackError(error, "auth") &&
              error.code === "token_expired" &&
              (await credentials.refresh(connectionId))
            )
              return await once(method, params, access, as);
            throw error;
          }
        } catch (error) {
          if (!isSlackError(error)) throw error;
          if (error.kind === "auth" && as === "user") {
            await patchConnection(store, connection.id, (current) => ({
              ...current,
              status: "needs_reauth",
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
