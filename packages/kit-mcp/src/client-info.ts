// Which application is talking, as it says itself. Revision 2026-07-28 sends it in the `_meta` of every request. Earlier revisions
// send it once, in `initialize`, and this server keeps nothing between requests, so it writes it into the `Mcp-Session-Id` it
// hands out there: those revisions have the client send that header back on every later request, to whichever process answers.
// Either way it is the client's own word: good to show and to record, never to decide what a caller may do.

/** The `Implementation` a client declares. */
export interface McpClientInfo {
  name: string;
  version?: string;
  /** The name for people, when the client gives one. */
  title?: string;
}

/** Longest value kept of each field, in characters: with three of them the session id stays a header anybody accepts. */
const MAX_FIELD = 100;
const MAX_SESSION_ID = 2_048;
const SESSION_PREFIX = "mcp1";

/** Control characters and the ones that reorder text on a screen. */
const isHidden = (code: number): boolean =>
  code <= 0x1f ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x200e ||
  code === 0x200f ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

const clean = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  let text = "";
  let length = 0;
  for (const char of value) {
    if (isHidden(char.codePointAt(0) as number)) continue;
    text += char;
    length += 1;
    if (length === MAX_FIELD) break;
  }
  return text.trim() || undefined;
};

/** What a client declared, cleaned for a screen and a log. Undefined without a name. */
export function readClientInfo(value: unknown): McpClientInfo | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const declared = value as Record<string, unknown>;
  const name = clean(declared.name);
  if (!name) return undefined;
  const version = clean(declared.version);
  const title = clean(declared.title);
  return { name, ...(version ? { version } : {}), ...(title ? { title } : {}) };
}

export const sessionIdFor = (client: McpClientInfo): string =>
  `${SESSION_PREFIX}.${crypto.randomUUID()}.${Buffer.from(JSON.stringify(client)).toString("base64url")}`;

/**
 * The client a session id of this server carries, for a route beside the MCP endpoint that takes the same credential (a file
 * upload): the `Mcp-Session-Id` header the program sends back. Undefined for none, or for one this server did not write; a program
 * on revision 2026-07-28 has no session. The id is not signed: like `call.client`, it is the client's own word, never proof.
 */
export function clientInfoOfSession(sessionId: string | null): McpClientInfo | undefined {
  if (sessionId === null || sessionId.length > MAX_SESSION_ID) return undefined;
  const [prefix, , payload] = sessionId.split(".");
  if (prefix !== SESSION_PREFIX || !payload) return undefined;
  try {
    return readClientInfo(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  } catch {
    return undefined;
  }
}
