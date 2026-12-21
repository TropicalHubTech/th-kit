// Protected resource metadata (RFC 9728): the document an MCP server serves so an OAuth client finds the authorization server.

export interface ProtectedResourceMetadata {
  /** The URL clients enter for this server, exactly (for example `https://app.example.com/mcp`). */
  resource: string;
  /** Issuers of the authorization servers that issue tokens for it. Clients that read only one use the first. */
  authorizationServers: readonly string[];
  /** The scopes a token for this resource may carry. */
  scopes?: readonly string[];
  /** A name a person recognizes. */
  name?: string;
}

/** Where RFC 9728 places the metadata of `resource`: the well-known suffix goes between the host and the path. */
export function resourceMetadataUrl(resource: string): string {
  const url = new URL(resource);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/** The JSON document of RFC 9728 for one resource. Serve it with `Response.json` at `resourceMetadataUrl(resource)`. */
export function protectedResourceMetadata(
  input: ProtectedResourceMetadata,
): Record<string, unknown> {
  if (input.authorizationServers.length === 0)
    throw new Error(
      "protectedResourceMetadata: name at least one authorization server (its issuer URL) in authorizationServers.",
    );
  return {
    resource: input.resource,
    authorization_servers: [...input.authorizationServers],
    bearer_methods_supported: ["header"],
    ...(input.scopes ? { scopes_supported: [...input.scopes] } : {}),
    ...(input.name ? { resource_name: input.name } : {}),
  };
}
