# Protocol behaviour of kit-mcp

## Endpoint

One path (`/mcp` by default, `path` option). Only `POST` carries JSON-RPC; `GET` and `DELETE` answer `405` with `Allow: POST`. A path other than the endpoint answers `404`. One JSON-RPC 2.0 message per request: batches are refused with `400`. A message without an `id` is a notification and answers `202` with no body.

## Era detection

- **Legacy** (2025-03-26, 2025-06-18, 2025-11-25): the request is `initialize`, or has no `MCP-Protocol-Version` header, or names a legacy version. `initialize` answers the negotiated legacy version, `capabilities: { tools: {} }`, `serverInfo` and optional `instructions`; when the request declares `clientInfo`, the response also has an `Mcp-Session-Id` header that carries it (`mcp1.<random>.<base64url JSON>`), read back on later requests and never required.
- **Modern** (2026-07-28, per-request metadata, no session): requires header `MCP-Protocol-Version: 2026-07-28`, header `Mcp-Method` equal to the body method, `params._meta["io.modelcontextprotocol/protocolVersion"]` equal to the version, and for `tools/call` header `Mcp-Name` equal to `params.name` (non-ASCII names travel as `=?base64?...?=`). `params._meta["io.modelcontextprotocol/clientInfo"]`, when present, names the calling application. A mismatch is `-32020` (HTTP 400); an unknown version is `-32022` with the supported list in `error.data`. Modern results carry `resultType: "complete"`.

## Methods

| Method            | Result                                                                      |
| ----------------- | --------------------------------------------------------------------------- |
| `initialize`      | Legacy handshake                                                            |
| `ping`            | `{}`                                                                        |
| `server/discover` | `supportedVersions`, `capabilities`, server info in `_meta`, `instructions` |
| `tools/list`      | Public tools for an anonymous caller, all tools for a caller with principal |
| `tools/call`      | A tool result, or a JSON-RPC error for an unknown or hidden tool            |
| anything else     | `-32601 Method not found`                                                   |

## What each revision carries of the presentation

| Revision               | Server identity (`serverInfo`, or `_meta` in 2026-07-28) | Tool                                             |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------------ |
| 2025-03-26             | `name`, `version`                                        | `annotations` (the title as `annotations.title`) |
| 2025-06-18             | adds `title`                                             | adds `title`                                     |
| 2025-11-25, 2026-07-28 | adds `description`, `websiteUrl`, `icons`                | adds `icons`                                     |

## Error codes (`ErrorCode`)

`ParseError` -32700, `InvalidRequest` -32600, `MethodNotFound` -32601, `InvalidParams` -32602, `InternalError` -32603, `HeaderMismatch` -32020, `UnsupportedProtocolVersion` -32022, `RateLimited` -32029 (HTTP 429). Exported constants: `MODERN_VERSION`, `LEGACY_VERSIONS`, `SUPPORTED_VERSIONS`, `DEFAULT_MCP_LIMITS`.

## Tool results

Success: `{ content: [{ type: "text", text: JSON }], structuredContent? }`. `structuredContent` is the output object only when `outputSchema.type` is `"object"` and the request speaks `2025-06-18` or later; `2025-03-26` (the default when no version header is sent) gets the text only. Failure: the same shape with `isError: true` and text `<reason>: <schema problems>` where `reason` is `forbidden`, `bad_input`, `failed` or `bad_output`, or `failed: the tool took too long`; a `ToolRefusal` is `refused: <its message>`.

## Order of checks on a request

path, `Origin`, method (`POST` only), body size (`413`), `authenticate` (`401` with `WWW-Authenticate: Bearer realm="<realm>"`), JSON parse (`400`), JSON-RPC shape (`400`), notification (`202`), era and header checks, method dispatch. For `tools/call`: `params.name` string, then concurrency and per-minute limits (`429`), then the tool.
