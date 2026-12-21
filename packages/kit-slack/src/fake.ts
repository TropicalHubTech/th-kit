// An in-memory Slack: workspaces, people, public and private channels, direct messages, threads, files, OAuth with rotation,
// Socket Mode, and the one rule that matters here, which Slack's documentation gives: an event is sent ONCE per app with a PARTIAL
// `authorizations` field, and the full list of who may see it comes from `apps.event.authorizations.list`. The fake computes
// that list from who is in the conversation, so the kit's privacy rules are exercised for real. It answers what the kit calls
// and fails the way Slack documents, on demand: 429, a lost response, a dropped, repeated or reordered event, a dropped socket.
import type { SocketLike } from "./socket.ts";

export interface FakeApp {
  appId: string;
  teamId: string;
  clientId: string;
  clientSecret: string;
  appToken: string;
  /** Rotating tokens: they expire after 12 hours and are refreshed. */
  rotation?: boolean;
}

export interface FakeUserInput {
  id: string;
  teamId: string;
  name?: string;
  isGuest?: boolean;
  isSingleChannelGuest?: boolean;
  isBot?: boolean;
}

export type FakeKind = "public_channel" | "private_channel" | "im" | "mpim";

export interface FakeConversationInput {
  id: string;
  /** The workspace it lives in (the first one, for a shared channel). */
  teamId: string;
  kind: FakeKind;
  name?: string;
  members: readonly string[];
  /** A Slack Connect channel: also living in these other workspaces. */
  externalTeams?: readonly string[];
}

export interface FakeFailure {
  /** Slack method, such as `chat.postMessage`. Default: any. */
  method?: string;
  /** An HTTP status (429 with `retryAfterSeconds`, 500, ...). */
  status?: number;
  /** `null`: the 429 comes with no Retry-After header. */
  retryAfterSeconds?: number | null;
  /** A Slack error code answered with HTTP 200 and `ok: false`. */
  error?: string;
  /** Answer HTTP 200 with this body, which is not JSON (a proxy page, a truncated answer). */
  rawBody?: string;
  /** The connection drops. With `applied`, the write happened first: the answer is lost, not the write. */
  network?: boolean;
  applied?: boolean;
  /** How many calls meet it. Default 1. */
  times?: number;
  /** Let this many calls of the method through first (the second page of a list, say). */
  after?: number;
}

interface FakeMessage {
  ts: string;
  user: string;
  text: string;
  threadTs: string | null;
  broadcast: boolean;
  editedTs: string | null;
  botId: string | null;
  files: string[];
  reactions: { name: string; user: string }[];
}

interface FakeConversation extends Omit<FakeConversationInput, "members"> {
  members: string[];
  messages: FakeMessage[];
  archived: boolean;
  /** Messages beyond this many (newest first) are hidden by the plan: the history says `is_limited`. */
  messageLimit: number | null;
}

interface FakeToken {
  token: string;
  appId: string;
  userId: string;
  teamId: string;
  kind: "user" | "bot";
  scopes: Set<string>;
  expiresAt: number | null;
  revoked: boolean;
}

interface FakeFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  ownerId: string;
  /** The conversations the file was shared in. */
  channels: Set<string>;
  mimetype: string;
  external: boolean;
}

export interface FakeSlackOptions {
  apps: readonly FakeApp[];
  /** Epoch ms. Default: a fixed day, moving only when `advance` is called. */
  now?: () => number;
  /** The most messages a history page returns (Slack lowers it for some apps). Default 200. */
  historyPageMax?: number;
  /** Authorizations per page of `apps.event.authorizations.list`. Default 2, so the pages are exercised. */
  authorizationPageSize?: number;
  /** Public-channel events go to every installed person of the workspace, not only to its members. Default false. */
  publicEventsToEveryone?: boolean;
  /** How the list of who can see an event says there is a next page. Default `next_cursor` (in `response_metadata`). */
  authorizationContinuation?:
    | "next_cursor"
    | "cursor_next"
    | "both"
    | "unknown_marker"
    | "other_name";
  /** Public-channel events carry an authorization with no user id, in the envelope and in the list. */
  authorizationWithoutUserId?: boolean;
  /** Slack's clock runs this many ms ahead of the local one (negative: behind). It stamps every ts and event time. */
  clockSkewMs?: number;
  /** The list of who can see an event names every installed person of the workspace, members or not: a list wider than the truth. */
  overbroadAudience?: boolean;
}

interface Envelope {
  type: "events_api" | "disconnect" | "hello";
  [key: string]: unknown;
}

class FakeSocket implements SocketLike {
  readonly listeners: Record<string, ((event: any) => void)[]> = {
    open: [],
    message: [],
    close: [],
    error: [],
    ping: [],
  };
  /** The fake reports the ping frames of its server, so silence on it is a sign of a dead link. */
  readonly observesPings = true;
  closed = false;
  /** A half-open socket: nothing arrives, nothing is answered, nothing closes. */
  muted = false;
  constructor(
    readonly appId: string,
    readonly onClientMessage: (data: string) => void,
    readonly onClose: () => void,
  ) {}
  addEventListener(
    type: "open" | "message" | "close" | "error" | "ping",
    listener: (event: any) => void,
  ): void {
    this.listeners[type]?.push(listener);
  }
  send(data: string): void {
    if (!this.closed) this.onClientMessage(data);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
    queueMicrotask(() => this.listeners.close?.forEach((listener) => listener({})));
  }
  /** A WebSocket ping frame from Slack (the runtime answers it by itself). */
  ping(): void {
    if (this.closed || this.muted) return;
    this.listeners.ping?.forEach((listener) => listener({}));
  }
  /** From the fake to the client. */
  push(envelope: Envelope): void {
    if (this.closed || this.muted) return;
    queueMicrotask(() =>
      this.listeners.message?.forEach((listener) => listener({ data: JSON.stringify(envelope) })),
    );
  }
}

const KIND_BY_TYPE: Record<FakeKind, string> = {
  public_channel: "channel",
  private_channel: "group",
  im: "im",
  mpim: "mpim",
};
const HISTORY_SCOPE: Record<FakeKind, string> = {
  public_channel: "channels:history",
  private_channel: "groups:history",
  im: "im:history",
  mpim: "mpim:history",
};
const READ_SCOPE: Record<FakeKind, string> = {
  public_channel: "channels:read",
  private_channel: "groups:read",
  im: "im:read",
  mpim: "mpim:read",
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const fail = (error: string) => json(200, { ok: false, error });

export function createFakeSlack(options: FakeSlackOptions) {
  let clock = 1_700_000_000_000;
  const now = options.now ?? (() => clock);
  const historyPageMax = options.historyPageMax ?? 200;
  const authPageSize = options.authorizationPageSize ?? 2;
  const apps = new Map(options.apps.map((app) => [app.appId, app]));
  const users = new Map<string, FakeUserInput>();
  const conversations = new Map<string, FakeConversation>();
  const tokens = new Map<string, FakeToken>();
  const refreshTokens = new Map<
    string,
    {
      tokenKind: "user" | "bot";
      appId: string;
      userId: string;
      teamId: string;
      scopes: Set<string>;
    }
  >();
  const codes = new Map<
    string,
    { appId: string; userId: string; scopes: string[]; bot: boolean }
  >();
  const files = new Map<string, FakeFile>();
  const uploads = new Map<string, { fileId: string; bytes: Uint8Array | null }>();
  const audiences = new Map<string, { teamId: string; userId: string; isBot: boolean }[]>();
  const sockets = new Map<string, FakeSocket[]>();
  const tickets = new Map<string, string>();
  const failures: FakeFailure[] = [];
  const log: { method: string; as: string | null; params: Record<string, string> }[] = [];
  const unacked = new Set<string>();
  const envelopes = new Map<string, { appId: string; envelope: Envelope }>();
  let helloHeld: (() => void)[] | null = null;
  const emitted: { appId: string; payload: Record<string, unknown> }[] = [];
  const acked: string[] = [];
  let sequence = 0;
  let counter = 0;
  let refused: { error: string; retryAfterSeconds?: number | null; times: number } | null = null;
  const maxOpen = new Map<string, number>();
  let eventFault: "drop" | "duplicate" | null = null;
  let held: { appId: string; envelope: Envelope }[] | null = null;
  let roundRobin = 0;

  const nextId = (prefix: string) =>
    `${prefix}${(++counter).toString(36).toUpperCase().padStart(6, "0")}`;
  let skewMs = options.clockSkewMs ?? 0;
  /** Slack's own clock: what every ts and event time is made of. The local clock (`now`) may disagree. */
  const slackNow = () => now() + skewMs;
  const nextTs = () => {
    sequence += 1;
    return `${Math.floor(slackNow() / 1000)}.${String(sequence).padStart(6, "0")}`;
  };

  // ----- the world -----
  // A user id is only unique inside its workspace: the same id can exist in two.
  const userKey = (teamId: string, id: string) => `${teamId}:${id}`;
  function addUser(input: FakeUserInput) {
    users.set(userKey(input.teamId, input.id), input);
  }
  function addConversation(input: FakeConversationInput): void {
    conversations.set(input.id, {
      ...input,
      members: [...input.members],
      messages: [],
      archived: false,
      messageLimit: null,
    });
  }

  const isMember = (conversation: FakeConversation, userId: string) =>
    conversation.members.includes(userId);
  const teamsOf = (conversation: FakeConversation) => [
    conversation.teamId,
    ...(conversation.externalTeams ?? []),
  ];

  /** What a token may see: public channels (a guest only the ones they are in), private ones only as a member. */
  function canSee(token: FakeToken, conversation: FakeConversation): boolean {
    if (!teamsOf(conversation).includes(token.teamId)) return false;
    if (conversation.kind !== "public_channel") return isMember(conversation, token.userId);
    if (token.kind === "bot") return isMember(conversation, token.userId);
    const user = users.get(userKey(token.teamId, token.userId));
    return user?.isGuest || user?.isSingleChannelGuest
      ? isMember(conversation, token.userId)
      : true;
  }

  // ----- events -----
  function visibleInstalls(appId: string, conversation: FakeConversation, kind: "user" | "bot") {
    const app = apps.get(appId);
    if (!app) return [];
    const found: { teamId: string; userId: string; isBot: boolean }[] = [];
    const seen = new Set<string>();
    for (const token of tokens.values()) {
      if (token.appId !== appId || token.revoked || token.kind !== kind) continue;
      const key = `${token.teamId}:${token.userId}`;
      if (seen.has(key)) continue;
      if (kind === "user" && !token.scopes.has(HISTORY_SCOPE[conversation.kind])) continue;
      const member = isMember(conversation, token.userId);
      const sees =
        member ||
        options.overbroadAudience === true ||
        (conversation.kind === "public_channel" &&
          options.publicEventsToEveryone === true &&
          canSee(token, conversation));
      if (!sees) continue;
      seen.add(key);
      found.push({ teamId: token.teamId, userId: token.userId, isBot: kind === "bot" });
    }
    return found;
  }

  function route(appId: string, envelope: Envelope) {
    if (held) {
      held.push({ appId, envelope });
      return;
    }
    const live = (sockets.get(appId) ?? []).filter((socket) => !socket.closed);
    if (live.length === 0) return; // Slack does not keep it: the event is lost
    roundRobin += 1;
    live[roundRobin % live.length]?.push(envelope);
  }

  function emit(appId: string, payload: Record<string, unknown>) {
    emitted.push({ appId, payload });
    const envelopeId = `env-${nextId("")}`;
    unacked.add(envelopeId);
    const envelope: Envelope = {
      type: "events_api",
      envelope_id: envelopeId,
      accepts_response_payload: false,
      payload,
    };
    envelopes.set(envelopeId, { appId, envelope });
    if (eventFault === "drop") {
      eventFault = null;
      return;
    }
    route(appId, envelope);
    if (eventFault === "duplicate") {
      eventFault = null;
      route(appId, { ...envelope, envelope_id: `${envelopeId}-again` });
    }
  }

  function emitMessage(conversation: FakeConversation, inner: Record<string, unknown>) {
    for (const teamId of teamsOf(conversation)) {
      const app = [...apps.values()].find((candidate) => candidate.teamId === teamId);
      if (!app) continue;
      const audience = [
        ...visibleInstalls(app.appId, conversation, "user"),
        ...visibleInstalls(app.appId, conversation, "bot"),
      ].filter((entry) => entry.teamId === teamId);
      if (audience.length === 0) continue;
      const eventId = nextId("Ev");
      const context = `ctx-${eventId}`;
      audiences.set(context, audience);
      const first = audience[0];
      emit(app.appId, {
        token: "deprecated",
        team_id: teamId,
        api_app_id: app.appId,
        type: "event_callback",
        event: {
          event_ts: nextTs(),
          ...inner,
          channel: conversation.id,
          channel_type: KIND_BY_TYPE[conversation.kind],
        },
        event_id: eventId,
        event_time: Math.floor(slackNow() / 1000),
        // Partial on purpose: ONE of the installations the event is visible to.
        authorizations: first
          ? [
              {
                enterprise_id: null,
                team_id: first.teamId,
                ...(options.authorizationWithoutUserId && conversation.kind === "public_channel"
                  ? {}
                  : { user_id: first.userId }),
                is_bot: first.isBot,
                is_enterprise_install: false,
              },
            ]
          : [],
        event_context: context,
        is_ext_shared_channel: (conversation.externalTeams ?? []).length > 0,
      });
    }
  }

  function toWire(conversation: FakeConversation, message: FakeMessage): Record<string, unknown> {
    const isParent = conversation.messages.some((other) => other.threadTs === message.ts);
    const replies = conversation.messages.filter((other) => other.threadTs === message.ts);
    return {
      type: "message",
      user: message.user,
      ts: message.ts,
      text: message.text,
      ...(message.botId ? { bot_id: message.botId } : {}),
      ...(message.threadTs
        ? { thread_ts: message.threadTs }
        : isParent
          ? { thread_ts: message.ts }
          : {}),
      ...(isParent
        ? { reply_count: replies.length, latest_reply: replies[replies.length - 1]?.ts }
        : {}),
      ...(message.editedTs ? { edited: { user: message.user, ts: message.editedTs } } : {}),
      ...(message.broadcast ? { subtype: "thread_broadcast" } : {}),
      ...(message.files.length > 0
        ? {
            files: message.files.map((id) => fileWire(files.get(id) as FakeFile)),
            subtype: "file_share",
          }
        : {}),
    };
  }

  /** A file is seen by the person who owns it and by whoever can see a conversation it was shared in. */
  function fileVisibleTo(file: FakeFile, token: FakeToken): boolean {
    if (file.ownerId === token.userId) return true;
    return [...file.channels].some((id) => {
      const conversation = conversations.get(id);
      return conversation !== undefined && canSee(token, conversation);
    });
  }

  function fileWire(file: FakeFile) {
    return {
      id: file.id,
      name: file.name,
      mimetype: file.mimetype,
      size: file.bytes.byteLength,
      is_external: file.external,
      url_private: `https://files.slack.com/files-pri/${file.id}/${file.name}`,
      url_private_download: `https://files.slack.com/files-pri/${file.id}/download/${file.name}`,
      permalink: `https://example.slack.com/files/${file.ownerId}/${file.id}`,
    };
  }

  function post(
    conversation: FakeConversation,
    input: {
      user: string;
      text: string;
      threadTs?: string | null;
      broadcast?: boolean;
      botId?: string | null;
      files?: string[];
    },
  ): FakeMessage {
    const message: FakeMessage = {
      ts: nextTs(),
      user: input.user,
      text: input.text,
      threadTs: input.threadTs ?? null,
      broadcast: input.broadcast ?? false,
      editedTs: null,
      botId: input.botId ?? null,
      files: input.files ?? [],
      reactions: [],
    };
    conversation.messages.push(message);
    for (const id of message.files) files.get(id)?.channels.add(conversation.id);
    emitMessage(conversation, toWire(conversation, message));
    return message;
  }

  // ----- the Web API -----
  const SCOPES: Record<string, (conversation: FakeConversation | null) => string[]> = {
    "conversations.history": (c) => [c ? HISTORY_SCOPE[c.kind] : "channels:history"],
    "conversations.replies": (c) => [c ? HISTORY_SCOPE[c.kind] : "channels:history"],
    "conversations.info": (c) => [c ? READ_SCOPE[c.kind] : "channels:read"],
    "conversations.members": (c) => [c ? READ_SCOPE[c.kind] : "channels:read"],
    "conversations.open": () => ["im:write"],
    "users.info": () => ["users:read"],
    "chat.postMessage": () => ["chat:write"],
    "chat.update": () => ["chat:write"],
    "chat.delete": () => ["chat:write"],
    "reactions.add": () => ["reactions:write"],
    "reactions.remove": () => ["reactions:write"],
    "files.getUploadURLExternal": () => ["files:write"],
    "files.completeUploadExternal": () => ["files:write"],
    "files.info": () => ["files:read"],
  };

  const authError = (token: FakeToken | undefined): Response | null => {
    if (!token) return fail("invalid_auth");
    if (token.revoked) return fail("token_revoked");
    if (token.expiresAt !== null && token.expiresAt <= now()) return fail("token_expired");
    return null;
  };

  function takeFailure(method: string): FakeFailure | null {
    const index = failures.findIndex(
      (entry) => entry.method === undefined || entry.method === method,
    );
    if (index === -1) return null;
    const entry = failures[index] as FakeFailure;
    if ((entry.after ?? 0) > 0) {
      entry.after = (entry.after ?? 0) - 1;
      return null;
    }
    entry.times = (entry.times ?? 1) - 1;
    if (entry.times <= 0) failures.splice(index, 1);
    return entry;
  }

  function page<T>(
    items: T[],
    cursor: string | undefined,
    limit: number,
  ): { slice: T[]; next: string } {
    const start = cursor ? Number(Buffer.from(cursor, "base64url").toString()) : 0;
    const end = start + limit;
    return {
      slice: items.slice(start, end),
      next: end < items.length ? Buffer.from(String(end)).toString("base64url") : "",
    };
  }

  function messageWindow(
    conversation: FakeConversation,
    params: Record<string, string>,
    ofThread: string | null,
  ): { messages: FakeMessage[]; isLimited: boolean } {
    const oldest = params.oldest ?? "0";
    const latest = params.latest ?? "99999999999.999999";
    const inclusive = params.inclusive === "true" || params.inclusive === "1";
    const cmp = (left: string, right: string) => {
      const [ls = "0", lm = ""] = left.split(".");
      const [rs = "0", rm = ""] = right.split(".");
      return (
        Number(ls) - Number(rs) ||
        (lm.padEnd(6, "0") < rm.padEnd(6, "0") ? -1 : lm.padEnd(6, "0") > rm.padEnd(6, "0") ? 1 : 0)
      );
    };
    let pool = conversation.messages.filter((message) =>
      ofThread === null
        ? message.threadTs === null || message.broadcast
        : message.ts === ofThread || message.threadTs === ofThread,
    );
    let isLimited = false;
    if (
      ofThread === null &&
      conversation.messageLimit !== null &&
      pool.length > conversation.messageLimit
    ) {
      pool = pool.slice(pool.length - conversation.messageLimit);
      isLimited = true;
    }
    const within = pool.filter((message) => {
      const afterOldest = inclusive ? cmp(message.ts, oldest) >= 0 : cmp(message.ts, oldest) > 0;
      const beforeLatest = inclusive ? cmp(message.ts, latest) <= 0 : cmp(message.ts, latest) < 0;
      return afterOldest && beforeLatest;
    });
    return { messages: within, isLimited };
  }

  /**
   * One conversation as Slack words it for the asking token. A direct message is the short object of the documentation: no name,
   * no `is_member`, no `is_private`, and `user` is the OTHER person (the asker's own id in a conversation with oneself).
   */
  function conversationWire(
    conversation: FakeConversation,
    who: FakeToken,
  ): Record<string, unknown> {
    const external = (conversation.externalTeams ?? []).length > 0;
    if (conversation.kind === "im")
      return {
        id: conversation.id,
        is_im: true,
        is_org_shared: false,
        user: conversation.members.find((member) => member !== who.userId) ?? who.userId,
        is_user_deleted: false,
        num_members: conversation.members.length,
      };
    return {
      id: conversation.id,
      name: conversation.name,
      is_channel: conversation.kind === "public_channel",
      is_group: false,
      is_im: false,
      is_mpim: conversation.kind === "mpim",
      is_private: conversation.kind !== "public_channel",
      is_archived: conversation.archived,
      is_member: isMember(conversation, who.userId),
      is_shared: external,
      is_ext_shared: external,
      is_org_shared: false,
      is_pending_ext_shared: false,
      shared_team_ids: external ? teamsOf(conversation) : [],
      num_members: conversation.members.length,
    };
  }

  async function call(
    method: string,
    token: FakeToken | undefined,
    params: Record<string, string>,
  ): Promise<Response> {
    const denied = authError(token);
    if (denied) return denied;
    const who = token as FakeToken;
    const conversationOf = (id: string | undefined): FakeConversation | null =>
      id ? (conversations.get(id) ?? null) : null;
    const required = SCOPES[method]?.(conversationOf(params.channel));
    if (required && !required.some((scope) => who.scopes.has(scope))) return fail("missing_scope");
    const visible = (id: string | undefined): FakeConversation | Response => {
      const conversation = conversationOf(id);
      if (!conversation || !canSee(who, conversation)) return fail("channel_not_found");
      return conversation;
    };

    switch (method) {
      case "auth.test":
        return json(200, {
          ok: true,
          url: `https://${who.teamId.toLowerCase()}.slack.com/`,
          team_id: who.teamId,
          user_id: who.userId,
          ...(who.kind === "bot" ? { bot_id: "B" + who.userId } : {}),
        });
      case "auth.revoke": {
        who.revoked = true;
        return json(200, { ok: true, revoked: true });
      }
      case "users.info": {
        const user = users.get(userKey(who.teamId, params.user ?? ""));
        if (!user) return fail("user_not_found");
        return json(200, {
          ok: true,
          user: {
            id: user.id,
            team_id: user.teamId,
            name: user.name ?? user.id.toLowerCase(),
            real_name: user.name ?? user.id,
            is_bot: user.isBot ?? false,
            deleted: false,
            is_restricted: user.isGuest ?? false,
            is_ultra_restricted: user.isSingleChannelGuest ?? false,
            profile: { display_name: user.name ?? "", real_name: user.name ?? "" },
          },
        });
      }
      case "conversations.info": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        return json(200, { ok: true, channel: conversationWire(conversation, who) });
      }
      case "conversations.list": {
        const wanted = (params.types ?? "public_channel").split(",");
        if (wanted.some((type) => !(type in READ_SCOPE))) return fail("invalid_types");
        if (wanted.some((type) => !who.scopes.has(READ_SCOPE[type as FakeKind])))
          return fail("missing_scope");
        const limit = Number(params.limit ?? 100);
        if (!Number.isInteger(limit) || limit < 1 || limit > 999) return fail("invalid_limit");
        const listed = [...conversations.values()].filter(
          (conversation) => wanted.includes(conversation.kind) && canSee(who, conversation),
        );
        // Like Slack, the archived ones are dropped AFTER the page is cut: a page may come back empty with a cursor.
        const { slice, next } = page(listed, params.cursor, limit);
        return json(200, {
          ok: true,
          channels: slice
            .filter((conversation) => params.exclude_archived !== "true" || !conversation.archived)
            .map((conversation) => conversationWire(conversation, who)),
          response_metadata: { next_cursor: next },
        });
      }
      case "conversations.members": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        const { slice, next } = page(
          conversation.members,
          params.cursor,
          Number(params.limit ?? 100),
        );
        return json(200, { ok: true, members: slice, response_metadata: { next_cursor: next } });
      }
      case "conversations.history":
      case "conversations.replies": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        if (
          method === "conversations.replies" &&
          !conversation.messages.some((message) => message.ts === params.ts)
        )
          return fail("thread_not_found");
        const { messages, isLimited } = messageWindow(
          conversation,
          params,
          method === "conversations.replies" ? (params.ts ?? null) : null,
        );
        const ordered = method === "conversations.history" ? [...messages].reverse() : messages;
        const limit = Math.min(Number(params.limit ?? 100), historyPageMax);
        const { slice, next } = page(ordered, params.cursor, limit);
        return json(200, {
          ok: true,
          messages: slice.map((message) => toWire(conversation, message)),
          has_more: next !== "",
          ...(isLimited ? { is_limited: true } : {}),
          response_metadata: { next_cursor: next },
        });
      }
      case "conversations.open": {
        const ids = (params.users ?? "").split(",").filter(Boolean);
        const members = [who.userId, ...ids].sort();
        const existing = [...conversations.values()].find(
          (conversation) =>
            (conversation.kind === "im" || conversation.kind === "mpim") &&
            conversation.teamId === who.teamId &&
            [...conversation.members].sort().join() === members.join(),
        );
        if (existing) return json(200, { ok: true, channel: { id: existing.id } });
        const id = (ids.length === 1 ? "D" : "G") + nextId("");
        addConversation({
          id,
          teamId: who.teamId,
          kind: ids.length === 1 ? "im" : "mpim",
          members,
        });
        return json(200, { ok: true, channel: { id } });
      }
      case "chat.postMessage": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        if (!isMember(conversation, who.userId)) return fail("not_in_channel");
        if (!params.text) return fail("no_text");
        // Slack splits what passes 4,000 characters into several messages and cuts what passes 40,000, with a warning.
        const characters = [...params.text];
        const truncated = characters.length > 40_000;
        const kept = truncated ? characters.slice(0, 40_000) : characters;
        const pieces: string[] = [];
        for (let at = 0; at < kept.length || pieces.length === 0; at += 4_000)
          pieces.push(kept.slice(at, at + 4_000).join(""));
        const messages = pieces.map((piece) =>
          post(conversation, {
            user: who.userId,
            text: piece,
            threadTs: params.thread_ts ?? null,
            broadcast: params.reply_broadcast === "true",
            botId: who.kind === "bot" ? `B${who.userId}` : null,
          }),
        );
        const message = messages[messages.length - 1] as FakeMessage;
        return json(200, {
          ok: true,
          channel: conversation.id,
          ts: message.ts,
          message: toWire(conversation, message),
          ...(messages.length > 1
            ? { split_message_timestamps: messages.map((item) => item.ts) }
            : {}),
          ...(truncated ? { warning: "message_truncated" } : {}),
        });
      }
      case "chat.update": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        const message = conversation.messages.find((candidate) => candidate.ts === params.ts);
        if (!message) return fail("message_not_found");
        if (message.user !== who.userId) return fail("cant_update_message");
        if ([...(params.text ?? "")].length > 4_000) return fail("msg_too_long");
        const previous = toWire(conversation, message);
        message.text = params.text ?? message.text;
        // Slack gives `edited.ts` in whole seconds.
        message.editedTs = `${Math.floor(slackNow() / 1000)}.000000`;
        emitMessage(conversation, {
          type: "message",
          subtype: "message_changed",
          hidden: true,
          ts: nextTs(),
          message: toWire(conversation, message),
          previous_message: previous,
        });
        return json(200, {
          ok: true,
          channel: conversation.id,
          ts: message.ts,
          text: message.text,
        });
      }
      case "chat.delete": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        const index = conversation.messages.findIndex((candidate) => candidate.ts === params.ts);
        if (index === -1) return fail("message_not_found");
        if (conversation.messages[index]?.user !== who.userId) return fail("cant_delete_message");
        conversation.messages.splice(index, 1);
        emitMessage(conversation, {
          type: "message",
          subtype: "message_deleted",
          hidden: true,
          ts: nextTs(),
          deleted_ts: params.ts,
        });
        return json(200, { ok: true, channel: conversation.id, ts: params.ts });
      }
      case "chat.getPermalink": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        if (!conversation.messages.some((message) => message.ts === params.message_ts))
          return fail("message_not_found");
        return json(200, {
          ok: true,
          channel: conversation.id,
          permalink: `https://${who.teamId.toLowerCase()}.slack.com/archives/${conversation.id}/p${(params.message_ts ?? "").replace(".", "")}`,
        });
      }
      case "reactions.add":
      case "reactions.remove": {
        const conversation = visible(params.channel);
        if (conversation instanceof Response) return conversation;
        const message = conversation.messages.find(
          (candidate) => candidate.ts === params.timestamp,
        );
        if (!message) return fail("message_not_found");
        const index = message.reactions.findIndex(
          (reaction) => reaction.name === params.name && reaction.user === who.userId,
        );
        if (method === "reactions.add") {
          if (index !== -1) return fail("already_reacted");
          message.reactions.push({ name: params.name ?? "", user: who.userId });
        } else {
          if (index === -1) return fail("no_reaction");
          message.reactions.splice(index, 1);
        }
        return json(200, { ok: true });
      }
      case "files.getUploadURLExternal": {
        const fileId = nextId("F");
        const uploadId = nextId("up");
        uploads.set(uploadId, { fileId, bytes: null });
        files.set(fileId, {
          id: fileId,
          name: params.filename ?? "file",
          bytes: new Uint8Array(),
          ownerId: who.userId,
          channels: new Set(),
          mimetype: "application/octet-stream",
          external: false,
        });
        return json(200, {
          ok: true,
          upload_url: `https://files.slack.com/upload/v1/${uploadId}`,
          file_id: fileId,
        });
      }
      case "files.completeUploadExternal": {
        const list = JSON.parse(params.files ?? "[]") as { id: string }[];
        const ids: string[] = [];
        for (const item of list) {
          const file = files.get(item.id);
          const upload = [...uploads.values()].find((candidate) => candidate.fileId === item.id);
          if (!file || !upload?.bytes) return fail("file_not_found");
          file.bytes = upload.bytes;
          ids.push(file.id);
        }
        if (params.channel_id) {
          const conversation = visible(params.channel_id);
          if (conversation instanceof Response) return conversation;
          if (!isMember(conversation, who.userId)) return fail("not_in_channel");
          post(conversation, {
            user: who.userId,
            text: params.initial_comment ?? "",
            threadTs: params.thread_ts ?? null,
            files: ids,
          });
        }
        return json(200, { ok: true, files: ids.map((id) => ({ id })) });
      }
      case "files.info": {
        const file = files.get(params.file ?? "");
        if (!file || !fileVisibleTo(file, who)) return fail("file_not_found");
        // Only the conversations this token can see are named, as Slack does for `shares`.
        const shown = [...file.channels]
          .map((id) => conversations.get(id))
          .filter((c): c is FakeConversation => c !== undefined && canSee(who, c));
        return json(200, {
          ok: true,
          file: {
            ...fileWire(file),
            channels: shown.filter((c) => c.kind === "public_channel").map((c) => c.id),
            groups: shown
              .filter((c) => c.kind === "private_channel" || c.kind === "mpim")
              .map((c) => c.id),
            ims: shown.filter((c) => c.kind === "im").map((c) => c.id),
          },
        });
      }
      default:
        return fail("unknown_method");
    }
  }

  async function oauth(headers: Headers, params: Record<string, string>): Promise<Response> {
    const basic = headers.get("authorization") ?? "";
    const [clientId, secret] = Buffer.from(basic.replace(/^Basic /, ""), "base64")
      .toString()
      .split(":");
    const app = [...apps.values()].find((candidate) => candidate.clientId === clientId);
    if (!app || app.clientSecret !== secret) return fail("invalid_client_id");
    const expiry = (rotating: boolean | undefined) => (rotating ? now() + 43_200_000 : null);
    const issue = (kind: "user" | "bot", userId: string, scopes: Set<string>) => {
      const token = `xox${kind === "user" ? "p" : "b"}-${nextId("tok")}`;
      tokens.set(token, {
        token,
        appId: app.appId,
        userId,
        teamId: app.teamId,
        kind,
        scopes,
        expiresAt: expiry(app.rotation),
        revoked: false,
      });
      let refresh: string | undefined;
      if (app.rotation) {
        refresh = `xoxe-1-${nextId("rf")}`;
        refreshTokens.set(refresh, {
          tokenKind: kind,
          appId: app.appId,
          userId,
          teamId: app.teamId,
          scopes,
        });
      }
      return { token, refresh };
    };
    if (params.grant_type === "refresh_token") {
      const entry = refreshTokens.get(params.refresh_token ?? "");
      if (!entry || entry.appId !== app.appId) return fail("invalid_refresh_token");
      refreshTokens.delete(params.refresh_token ?? ""); // redeemed: it dies
      const next = issue(entry.tokenKind, entry.userId, entry.scopes);
      return json(200, {
        ok: true,
        access_token: next.token,
        token_type: entry.tokenKind === "bot" ? "bot" : "user",
        expires_in: 43_200,
        refresh_token: next.refresh,
        team: { id: app.teamId },
      });
    }
    const code = codes.get(params.code ?? "");
    codes.delete(params.code ?? ""); // a code works once
    if (!code || code.appId !== app.appId) return fail("invalid_code");
    const user = issue("user", code.userId, new Set(code.scopes));
    const body: Record<string, unknown> = {
      ok: true,
      app_id: app.appId,
      team: { id: app.teamId, name: "Workspace" },
      enterprise: null,
      is_enterprise_install: false,
      authed_user: {
        id: code.userId,
        scope: code.scopes.join(","),
        access_token: user.token,
        token_type: "user",
        ...(user.refresh ? { refresh_token: user.refresh, expires_in: 43_200 } : {}),
      },
    };
    if (code.bot) {
      const botUserId = `U${app.appId}BOT`;
      addUser({ id: botUserId, teamId: app.teamId, isBot: true });
      const bot = issue("bot", botUserId, new Set(["chat:write"]));
      Object.assign(body, {
        access_token: bot.token,
        token_type: "bot",
        scope: "chat:write",
        bot_user_id: botUserId,
        ...(bot.refresh ? { refresh_token: bot.refresh, expires_in: 43_200 } : {}),
      });
    }
    return json(200, body);
  }

  async function handle(url: string, init: RequestInit = {}): Promise<Response> {
    const target = new URL(url);
    const headers = new Headers(init.headers);
    // File host: bytes are sent here without a token; private files need one.
    if (target.hostname === "files.slack.com") {
      if (target.pathname.startsWith("/upload/v1/")) {
        const upload = uploads.get(target.pathname.split("/").pop() ?? "");
        if (!upload) return new Response("no", { status: 404 });
        const body =
          init.body instanceof Blob
            ? new Uint8Array(await init.body.arrayBuffer())
            : new Uint8Array();
        upload.bytes = body;
        return new Response("OK - " + body.byteLength, { status: 200 });
      }
      const fileId = target.pathname.split("/")[2] ?? "";
      const file = files.get(fileId);
      const token = tokens.get((headers.get("authorization") ?? "").replace(/^Bearer /, ""));
      if (!file || !token || authError(token))
        return new Response("<html>sign in</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      if (!fileVisibleTo(file, token)) return new Response("no", { status: 403 });
      return new Response(new Uint8Array(file.bytes), {
        status: 200,
        headers: { "content-type": file.mimetype, "content-length": String(file.bytes.byteLength) },
      });
    }
    const method = target.pathname.replace(/^\/api\//, "");
    const params: Record<string, string> = Object.fromEntries(target.searchParams);
    if (init.method === "POST" && typeof init.body === "string")
      Object.assign(params, Object.fromEntries(new URLSearchParams(init.body)));
    // `auth.revoke` ends the one token it is given, a refresh token too; revoking an access token leaves its refresh token alive.
    const bearer = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
    if (method === "auth.revoke" && refreshTokens.delete(bearer)) {
      log.push({ method, as: null, params: {} });
      return json(200, { ok: true, revoked: true });
    }
    const caller = tokens.get((headers.get("authorization") ?? "").replace(/^Bearer /, ""));
    log.push({
      method,
      as: caller ? `${caller.kind}:${caller.userId}` : null,
      params: { ...params },
    });
    const failure = takeFailure(method);
    if (failure?.status === 429)
      return json(
        429,
        { ok: false, error: "ratelimited" },
        failure.retryAfterSeconds === null
          ? {}
          : { "retry-after": String(failure.retryAfterSeconds ?? 1) },
      );
    if (failure?.rawBody !== undefined) return new Response(failure.rawBody, { status: 200 });
    if (failure?.network && !failure.applied) throw new TypeError("network down");
    if (failure?.status && failure.status >= 500)
      return json(failure.status, { ok: false, error: "fatal_error" });
    if (failure?.error) return fail(failure.error);
    let response: Response;
    if (method === "oauth.v2.access") response = await oauth(headers, params);
    else if (method === "apps.connections.open") response = connectionsOpen(headers);
    else if (method === "apps.event.authorizations.list")
      response = authorizationsList(headers, params);
    else
      response = await call(
        method,
        tokens.get((headers.get("authorization") ?? "").replace(/^Bearer /, "")),
        params,
      );
    if (failure?.network && failure.applied) throw new TypeError("network down after the write");
    return response;
  }

  function appByToken(headers: Headers): FakeApp | Response {
    const token = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const app = [...apps.values()].find((candidate) => candidate.appToken === token);
    return app ? app : fail("invalid_auth");
  }

  function connectionsOpen(headers: Headers): Response {
    const app = appByToken(headers);
    if (app instanceof Response) return app;
    if (refused && refused.times > 0) {
      refused.times -= 1;
      return refused.error === "ratelimited"
        ? json(
            429,
            { ok: false, error: "ratelimited" },
            refused.retryAfterSeconds === null
              ? {}
              : { "retry-after": String(refused.retryAfterSeconds ?? 1) },
          )
        : fail(refused.error);
    }
    const ticket = nextId("tk");
    tickets.set(ticket, app.appId);
    return json(200, {
      ok: true,
      url: `wss://wss-fake.slack.test/link/?ticket=${ticket}&app_id=${app.appId}`,
    });
  }

  function authorizationsList(headers: Headers, params: Record<string, string>): Response {
    const app = appByToken(headers);
    if (app instanceof Response) return app;
    const audience = audiences.get(params.event_context ?? "");
    if (!audience) return fail("invalid_event_context");
    const { slice, next } = page(audience, params.cursor, authPageSize);
    const field = options.authorizationContinuation ?? "next_cursor";
    const listed = slice.map((entry) => ({
      enterprise_id: null,
      team_id: entry.teamId,
      user_id: entry.userId,
      is_bot: entry.isBot,
      is_enterprise_install: false,
    }));
    if (options.authorizationWithoutUserId && !params.cursor)
      listed.push({
        enterprise_id: null,
        team_id: audience[0]?.teamId ?? "",
        user_id: undefined as unknown as string,
        is_bot: false,
        is_enterprise_install: false,
      });
    return json(200, {
      ok: true,
      authorizations: listed,
      ...(field === "next_cursor" || field === "both"
        ? { response_metadata: { next_cursor: next } }
        : {}),
      ...(field === "cursor_next" || field === "both" ? { cursor_next: next } : {}),
      ...(field === "unknown_marker" && next !== "" ? { has_more: true } : {}),
      ...(field === "other_name" && next !== "" ? { next_page_token: next } : {}),
    });
  }

  const fakeFetch = (url: string, init: RequestInit = {}) => handle(url, init);

  return {
    /** The Slack Web API and the file host, as a `fetch`. */
    fetch: fakeFetch,
    /** How a WebSocket is made for Socket Mode. */
    createSocket(url: string): SocketLike {
      const ticket = new URL(url).searchParams.get("ticket") ?? "";
      const appId = tickets.get(ticket);
      tickets.delete(ticket);
      if (!appId) throw new Error("unknown ticket");
      const socket = new FakeSocket(
        appId,
        (data) => {
          const parsed = JSON.parse(data) as { envelope_id?: string };
          if (parsed.envelope_id) {
            acked.push(parsed.envelope_id);
            unacked.delete(parsed.envelope_id);
          }
        },
        () => {
          sockets.set(
            appId,
            (sockets.get(appId) ?? []).filter((candidate) => candidate !== socket),
          );
        },
      );
      sockets.set(appId, [...(sockets.get(appId) ?? []), socket]);
      maxOpen.set(appId, Math.max(maxOpen.get(appId) ?? 0, (sockets.get(appId) ?? []).length));
      const hello = () =>
        socket.push({
          type: "hello",
          num_connections: (sockets.get(appId) ?? []).length,
          connection_info: { app_id: appId },
        });
      if (helloHeld) helloHeld.push(hello);
      else hello();
      return socket;
    },

    // ----- building the world -----
    addUser,
    addConversation,
    /** A person approves an app: the code to hand to `oauth.complete`. */
    approve(input: {
      appId: string;
      userId: string;
      scopes: readonly string[];
      bot?: boolean;
    }): { code: string } | { error: string } {
      const app = apps.get(input.appId);
      if (!app) return { error: "invalid_client_id" };
      const user = users.get(userKey(app.teamId, input.userId));
      if (!user) return { error: "invalid_team_for_non_distributed_app" };
      const code = `code-${nextId("")}`;
      codes.set(code, {
        appId: app.appId,
        userId: user.id,
        scopes: [...input.scopes],
        bot: input.bot ?? false,
      });
      return { code };
    },
    /** A person says something, with no token: the world speaks. */
    say(input: {
      channel: string;
      user: string;
      text: string;
      threadTs?: string;
      broadcast?: boolean;
    }): string {
      const conversation = conversations.get(input.channel);
      if (!conversation) throw new Error(`no conversation ${input.channel}`);
      return post(conversation, {
        user: input.user,
        text: input.text,
        threadTs: input.threadTs ?? null,
        broadcast: input.broadcast ?? false,
      }).ts;
    },
    /** A message that exists but was never an event (an old one): added without any event. */
    backdate(input: { channel: string; user: string; text: string; threadTs?: string }): string {
      const conversation = conversations.get(input.channel);
      if (!conversation) throw new Error(`no conversation ${input.channel}`);
      const message: FakeMessage = {
        ts: nextTs(),
        user: input.user,
        text: input.text,
        threadTs: input.threadTs ?? null,
        broadcast: false,
        editedTs: null,
        botId: null,
        files: [],
        reactions: [],
      };
      conversation.messages.push(message);
      return message.ts;
    },
    /** The channel is archived: Slack's lists leave it out when asked to. */
    archive(channel: string) {
      const conversation = conversations.get(channel);
      if (conversation) conversation.archived = true;
    },
    join(channel: string, userId: string) {
      const conversation = conversations.get(channel);
      if (conversation && !conversation.members.includes(userId)) conversation.members.push(userId);
    },
    leave(channel: string, userId: string) {
      const conversation = conversations.get(channel);
      if (conversation)
        conversation.members = conversation.members.filter((member) => member !== userId);
    },
    limitHistory(channel: string, messages: number) {
      const conversation = conversations.get(channel);
      if (conversation) conversation.messageLimit = messages;
    },
    messagesOf(channel: string) {
      return (conversations.get(channel)?.messages ?? []).map((message) => ({
        ts: message.ts,
        user: message.user,
        text: message.text,
        threadTs: message.threadTs,
        reactions: message.reactions.map((reaction) => reaction.name),
      }));
    },
    fileBytes: (id: string) => files.get(id)?.bytes ?? null,
    addRemoteFile(id: string, channel?: string) {
      files.set(id, {
        id,
        name: "remote",
        bytes: new Uint8Array(),
        ownerId: "U0",
        channels: new Set(channel ? [channel] : []),
        mimetype: "text/plain",
        external: true,
      });
    },

    // ----- tokens and apps -----
    advance(ms: number) {
      clock += ms;
    },
    now,
    revokeUser(appId: string, userId: string) {
      const app = apps.get(appId);
      for (const token of tokens.values())
        if (token.appId === appId && token.userId === userId) token.revoked = true;
      if (!app) return;
      emit(appId, {
        type: "event_callback",
        team_id: app.teamId,
        api_app_id: appId,
        event_id: nextId("Ev"),
        event: { type: "tokens_revoked", tokens: { oauth: [userId], bot: [] } },
      });
    },
    /** Slack says tokens were revoked, and they were not (a wrong or old event): the token still works. */
    claimRevoked(appId: string, userId: string) {
      const app = apps.get(appId);
      if (!app) return;
      emit(appId, {
        type: "event_callback",
        team_id: app.teamId,
        api_app_id: appId,
        event_id: nextId("Ev"),
        event: { type: "tokens_revoked", tokens: { oauth: [userId], bot: [] } },
      });
    },
    /** An uninstall event that names no workspace. */
    claimUninstalledWithoutTeam(appId: string) {
      emit(appId, {
        type: "event_callback",
        api_app_id: appId,
        event_id: nextId("Ev"),
        event: { type: "app_uninstalled" },
      });
    },
    /** The token stops working with no event at all (an admin removed the person, say). */
    revokeTokensSilently(appId: string, userId: string) {
      for (const token of tokens.values())
        if (token.appId === appId && token.userId === userId) token.revoked = true;
    },
    uninstall(appId: string) {
      const app = apps.get(appId);
      for (const token of tokens.values()) if (token.appId === appId) token.revoked = true;
      if (!app) return;
      emit(appId, {
        type: "event_callback",
        team_id: app.teamId,
        api_app_id: appId,
        event_id: nextId("Ev"),
        event: { type: "app_uninstalled" },
      });
    },
    tokenOf: (appId: string, userId: string, kind: "user" | "bot" = "user") =>
      [...tokens.values()]
        .filter(
          (token) =>
            token.appId === appId &&
            token.userId === userId &&
            token.kind === kind &&
            !token.revoked,
        )
        .pop()?.token ?? null,

    // ----- faults -----
    failNext(failure: FakeFailure) {
      failures.push({ times: 1, ...failure });
    },
    refuseConnections(
      error: string | null,
      options: { retryAfterSeconds?: number | null; times?: number } = {},
    ) {
      refused = error
        ? {
            error,
            times: options.times ?? Number.POSITIVE_INFINITY,
            ...(options.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: options.retryAfterSeconds }
              : {}),
          }
        : null;
    },
    /** The next event is lost, as if the socket was down. */
    dropNextEvent() {
      eventFault = "drop";
    },
    /** The next event is sent twice (two envelopes, one `event_id`). */
    duplicateNextEvent() {
      eventFault = "duplicate";
    },
    /** Events wait; `release` sends them, optionally in reverse order. */
    holdEvents() {
      held = [];
    },
    releaseEvents(options: { reverse?: boolean } = {}) {
      const waiting = held ?? [];
      held = null;
      for (const item of options.reverse ? [...waiting].reverse() : waiting)
        route(item.appId, item.envelope);
    },
    /** The sockets of an app drop. */
    dropConnections(appId: string) {
      for (const socket of (sockets.get(appId) ?? []).slice()) socket.close();
    },
    /** Slack asks the client to reconnect (`warning`, `refresh_requested`) or turns Socket Mode off (`link_disabled`). */
    disconnect(appId: string, reason: string, options: { socket?: "oldest" | "newest" } = {}) {
      const live = (sockets.get(appId) ?? []).filter((socket) => !socket.closed);
      const chosen =
        options.socket === "oldest"
          ? live.slice(0, 1)
          : options.socket === "newest"
            ? live.slice(-1)
            : live;
      for (const socket of chosen)
        socket.push({ type: "disconnect", reason, debug_info: { host: "fake" } });
    },
    /** Hello waits (a slow handshake); `releaseHello` lets it through. */
    holdHello() {
      helloHeld = [];
    },
    releaseHello() {
      const waiting = helloHeld ?? [];
      helloHeld = null;
      for (const send of waiting) send();
    },
    /** A WebSocket ping from Slack to every live socket of the app (or the oldest or newest only). */
    ping(appId: string, options: { socket?: "oldest" | "newest" } = {}) {
      const live = (sockets.get(appId) ?? []).filter((socket) => !socket.closed);
      const chosen =
        options.socket === "oldest"
          ? live.slice(0, 1)
          : options.socket === "newest"
            ? live.slice(-1)
            : live;
      for (const socket of chosen) socket.ping();
    },
    /** The sockets of the app go silent without closing (a half-open connection), or come back. */
    muteSockets(appId: string, muted = true) {
      for (const socket of sockets.get(appId) ?? []) socket.muted = muted;
    },
    /** Slack sends again what was not acknowledged, with `retry_attempt`. Returns how many envelopes. */
    redeliverUnacked() {
      let count = 0;
      for (const id of unacked) {
        const kept = envelopes.get(id);
        if (!kept) continue;
        route(kept.appId, {
          ...kept.envelope,
          retry_attempt: 1,
          retry_reason: "timeout",
        });
        count += 1;
      }
      return count;
    },
    /** Slack's clock, which stamps every ts, against the local one. */
    slackNow,
    setClockSkew(ms: number) {
      skewMs = ms;
    },
    /** A person leaves a conversation; with `announce` Slack says so with the event of the kind. */
    leaveWithEvent(channel: string, userId: string) {
      const conversation = conversations.get(channel);
      if (!conversation) return;
      conversation.members = conversation.members.filter((member) => member !== userId);
      for (const teamId of teamsOf(conversation)) {
        const app = [...apps.values()].find((candidate) => candidate.teamId === teamId);
        if (!app) continue;
        const eventId = nextId("Ev");
        const context = `ctx-${eventId}`;
        audiences.set(
          context,
          visibleInstalls(app.appId, conversation, "user").filter(
            (entry) => entry.teamId === teamId,
          ),
        );
        emit(app.appId, {
          type: "event_callback",
          team_id: teamId,
          api_app_id: app.appId,
          event_id: eventId,
          event_context: context,
          event: {
            type: "member_left_channel",
            user: userId,
            channel,
            channel_type: KIND_BY_TYPE[conversation.kind],
            team: teamId,
            event_ts: nextTs(),
          },
        });
      }
    },
    /**
     * A public channel becomes private, and nothing is told: the event `channel_converted_to_private` does not reach an app that has
     * only person tokens (Slack's manifest validator refuses it as a user event), so the fake does not pretend it does.
     */
    convertToPrivate(channel: string) {
      const conversation = conversations.get(channel);
      if (conversation) conversation.kind = "private_channel";
    },
    /** A channel id changes (Slack says so with `channel_id_changed`). */
    changeChannelId(oldId: string, newId: string) {
      const conversation = conversations.get(oldId);
      if (!conversation) return;
      conversations.delete(oldId);
      conversation.id = newId;
      conversations.set(newId, conversation);
      for (const teamId of teamsOf(conversation)) {
        const app = [...apps.values()].find((candidate) => candidate.teamId === teamId);
        if (!app) continue;
        emit(app.appId, {
          type: "event_callback",
          team_id: teamId,
          api_app_id: app.appId,
          event_id: nextId("Ev"),
          event: {
            type: "channel_id_changed",
            old_channel_id: oldId,
            new_channel_id: newId,
            event_ts: nextTs(),
          },
        });
      }
    },
    /** The most sockets the app held at once. */
    maxSockets: (appId: string) => maxOpen.get(appId) ?? 0,
    socketCount: (appId: string) =>
      (sockets.get(appId) ?? []).filter((socket) => !socket.closed).length,
    /** Every event payload the fake produced, delivered or not: to hand to `listener.receive` again, as Slack would. */
    emitted: () =>
      emitted.map((entry) => ({ appId: entry.appId, payload: structuredClone(entry.payload) })),
    acked: () => [...acked],
    unacked: () => [...unacked],
    calls: () => log.map((entry) => ({ ...entry, params: { ...entry.params } })),
    appsKnown: () => [...apps.keys()],
  };
}

export type FakeSlack = ReturnType<typeof createFakeSlack>;
