import type { ChannelFormat } from "./protocol.ts";

// The declared channels. A channel is one `defineChannel(format, authorize)`: the hub never learns about a kind. Authorization is
// declared, never implicit, and checked on every subscribe (never remembered from an earlier one):
//  - `token`: a secret in the name is the credential; the thing must also exist (`exists`).
//  - `same_user`: the key is a person id and the signed-in person must be exactly that one.
//  - `owner`: the signed-in person must own the thing the key names (`owns`); `open` names things with no owner, which
//    whoever holds the key may hear.
//  - `owner_or_admin`: like `owner`, and an administrator may listen too.
//  - `admin`: administrators only.
//  - `public`: anyone (declare it on purpose; the conformance suite lists it).
// "Forbidden" and "does not exist" answer the same to the caller, so nothing can be probed through the socket.

export interface Viewer {
  userId: string | number | null;
  isAdmin: boolean;
}

export type Authorization =
  | { by: "token"; exists(key: string): Promise<boolean> | boolean }
  | { by: "same_user" }
  | {
      by: "owner";
      owns(key: string, userId: string | number): Promise<boolean> | boolean;
      open?(key: string): Promise<boolean> | boolean;
    }
  | { by: "owner_or_admin"; owns(key: string, userId: string | number): Promise<boolean> | boolean }
  | { by: "admin" }
  | { by: "public" };

export interface ChannelDeclaration<Format extends ChannelFormat<any> = ChannelFormat<any>> {
  format: Format;
  authorize: Authorization;
}

/** Declares a channel: its format plus how a subscription is authorised. */
export function defineChannel<Format extends ChannelFormat<any>>(
  format: Format,
  authorize: Authorization,
): ChannelDeclaration<Format> {
  const who = `channel "${format.kind}"`;
  switch (authorize.by) {
    case "token":
      if (typeof authorize.exists !== "function")
        throw new Error(`${who}: a "token" channel needs exists(key) so a made-up key is refused`);
      break;
    case "owner":
    case "owner_or_admin":
      if (typeof authorize.owns !== "function")
        throw new Error(`${who}: "${authorize.by}" needs owns(key, userId)`);
      break;
    case "same_user":
    case "admin":
    case "public":
      break;
    default:
      throw new Error(`${who}: declare how a subscription is authorised`);
  }
  return { format, authorize };
}

export interface ParsedChannel {
  kind: string;
  key: string;
}

export interface ChannelRegistry {
  kinds(): string[];
  declaration(kind: string): ChannelDeclaration | undefined;
  /** Splits a channel name into its kind and key (the most specific kind that fits); null when no declared kind matches. */
  parse(channel: string): ParsedChannel | null;
  canSubscribe(viewer: Viewer, channel: ParsedChannel): Promise<boolean>;
}

/** Kinds are unique and no two share a prefix and suffix, or the server does not start. */
export function createChannelRegistry(
  declarations: readonly ChannelDeclaration[],
): ChannelRegistry {
  const byKind = new Map<string, ChannelDeclaration>();
  const shapes = new Set<string>();
  for (const declaration of declarations) {
    const { kind, prefix, suffix } = declaration.format;
    if (byKind.has(kind)) throw new Error(`channel "${kind}" is declared twice`);
    if (shapes.has(`${prefix}\u0000${suffix}`))
      throw new Error(`channel "${kind}" has the same prefix and suffix as another channel`);
    shapes.add(`${prefix}\u0000${suffix}`);
    byKind.set(kind, declaration);
  }
  // `room:` (public) and `room:` + `-staff` (admin) both fit `room:5-staff`: the narrower one decides who may hear it.
  const breadth = ({ format }: ChannelDeclaration) => format.prefix.length + format.suffix.length;
  const list = [...byKind.values()].sort((a, b) => breadth(b) - breadth(a));
  return {
    kinds: () => [...byKind.keys()],
    declaration: (kind) => byKind.get(kind),
    parse(channel) {
      for (const declaration of list) {
        const key = declaration.format.parse(channel);
        if (key !== null) return { kind: declaration.format.kind, key };
      }
      return null;
    },
    async canSubscribe(viewer, channel) {
      const declaration = byKind.get(channel.kind);
      if (!declaration) return false;
      const rule = declaration.authorize;
      const userId = viewer.userId;
      switch (rule.by) {
        case "public":
          return true;
        case "token":
          return await rule.exists(channel.key);
        case "same_user":
          return userId !== null && String(userId) === channel.key;
        case "admin":
          return viewer.isAdmin;
        case "owner":
          if (rule.open && (await rule.open(channel.key))) return true;
          return userId !== null && (await rule.owns(channel.key, userId));
        case "owner_or_admin":
          return viewer.isAdmin || (userId !== null && (await rule.owns(channel.key, userId)));
      }
    },
  };
}
