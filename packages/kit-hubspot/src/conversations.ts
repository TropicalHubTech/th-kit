// The help desk and inbox: inboxes, channels, their accounts, actors, threads and messages. Sending is a write like any
// other: only a 429 repeats it, and an answer that never arrives is `unknown_outcome`, so the caller reads the thread first.
import type {
  Actor,
  Channel,
  ChannelAccount,
  HelpDesk,
  Inbox,
  MessageContent,
  MessageQuery,
  OutgoingComment,
  OutgoingMessage,
  Thread,
  ThreadMessage,
  ThreadQuery,
} from "./help-desk-types.ts";
import {
  everyResult,
  failure,
  invalid,
  isObject,
  toEntity,
  unreadable,
  type Call,
  type Transport,
} from "./transport.ts";

/** The documented maximum of a page of threads. */
const THREAD_PAGE_MAX = 500;
const MESSAGE_PAGE = 100;
const ACTOR_BATCH_MAX = 100;

const lists = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function toMessage(value: unknown, call: Call, status: number): ThreadMessage {
  const entry = toEntity<ThreadMessage>(value, call, status);
  return {
    ...entry,
    type: entry.type ?? "UNKNOWN",
    senders: lists(entry.senders) as ThreadMessage["senders"],
    recipients: lists(entry.recipients) as ThreadMessage["recipients"],
    attachments: lists(entry.attachments) as ThreadMessage["attachments"],
  };
}

function positiveLimit(limit: number | undefined, max: number, operation: string): void {
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= max))
    throw invalid(operation, `limit is between 1 and ${max}`);
}

function threadParams(query: ThreadQuery, operation: string): ThreadQuery {
  positiveLimit(query.limit, THREAD_PAGE_MAX, operation);
  if (query.sort === "latestMessageTimestamp" && !query.latestMessageTimestampAfter)
    throw invalid(operation, "sort by latestMessageTimestamp needs latestMessageTimestampAfter");
  return query;
}

function actorPrefix(actorId: string, prefixes: string, operation: string): string {
  if (!new RegExp(`^[${prefixes}]-\\d+$`).test(actorId))
    throw invalid(operation, `actorId is ${[...prefixes].map((p) => `${p}-<id>`).join(" or ")}`);
  return actorId;
}

export function createConversations(transport: Transport): Pick<HelpDesk, "conversations"> {
  const { object, page, prepare, send } = transport;

  async function getEntity<T extends { id: string }>(
    name: Parameters<typeof object>[0],
    params: Record<string, string>,
    query: Record<string, string | boolean | undefined> = {},
  ): Promise<T> {
    const { call, status, body } = await object(name, { params, query });
    return toEntity<T>(body, call, status);
  }

  const listThreads = (query: ThreadQuery, name: "list" | "listAll") =>
    page<Thread>(
      `conversations.threads.${name}`,
      { query: { ...threadParams(query, `conversations.threads.${name}`) } },
      toEntity<Thread>,
    );

  const listMessages = (threadId: string, query: MessageQuery, name: "list" | "listAll") => {
    positiveLimit(query.limit, Number.MAX_SAFE_INTEGER, `conversations.messages.${name}`);
    return page(
      `conversations.messages.${name}`,
      { params: { threadId }, query: { ...query } },
      toMessage,
    );
  };

  /** A message or a comment: HubSpot answers 201 with what it stored, and only its id is needed to know it left. */
  async function post(
    name: "conversations.messages.send" | "conversations.messages.comment",
    threadId: string,
    body: Record<string, unknown>,
  ): Promise<ThreadMessage> {
    const { call, status, body: answer } = await object(name, { params: { threadId }, body });
    return toMessage(answer, call, status);
  }

  return {
    conversations: {
      inboxes: {
        list: (query = {}) =>
          page<Inbox>("conversations.inboxes.list", { query: { ...query } }, toEntity<Inbox>),
        get: (inboxId) => getEntity<Inbox>("conversations.inboxes.get", { inboxId }),
      },

      channels: {
        list: (query = {}) =>
          page<Channel>("conversations.channels.list", { query: { ...query } }, toEntity<Channel>),
        get: (channelId) => getEntity<Channel>("conversations.channels.get", { channelId }),
      },

      channelAccounts: {
        list: (query = {}) =>
          page<ChannelAccount>(
            "conversations.channelAccounts.list",
            { query: { ...query } },
            toEntity<ChannelAccount>,
          ),
        get: (channelAccountId) =>
          getEntity<ChannelAccount>("conversations.channelAccounts.get", { channelAccountId }),
      },

      actors: {
        get: (actorId) => getEntity<Actor>("conversations.actors.get", { actorId }),
        async batchGet(actorIds) {
          const wanted = [...new Set(actorIds)];
          const actors: Actor[] = [];
          for (let start = 0; start < wanted.length; start += ACTOR_BATCH_MAX) {
            const call = prepare("conversations.actors.batchGet", {
              body: { inputs: wanted.slice(start, start + ACTOR_BATCH_MAX) },
            });
            const answer = await send(call);
            const { body } = answer;
            if (!isObject(body) || !Array.isArray(body.results))
              throw unreadable(call, answer.status);
            const other = lists(body.errors).find(
              (error) => !isObject(error) || error.category !== "OBJECT_NOT_FOUND",
            );
            if (other !== undefined) throw failure(call, { ...answer, body: other });
            actors.push(
              ...body.results.map((value) => toEntity<Actor>(value, call, answer.status)),
            );
          }
          const found = new Set(actors.map((actor) => actor.id));
          return { actors, missing: wanted.filter((id) => !found.has(id)) };
        },
      },

      threads: {
        list: (query = {}) => listThreads(query, "list"),
        listAll: (query = {}) =>
          everyResult("conversations.threads.listAll", query.after, (after) =>
            listThreads(
              { limit: THREAD_PAGE_MAX, ...query, ...(after ? { after } : {}) },
              "listAll",
            ),
          ),
        get: (threadId, options = {}) =>
          getEntity<Thread>("conversations.threads.get", { threadId }, { ...options }),
        async update(threadId, changes) {
          const { call, status, body } = await object("conversations.threads.update", {
            params: { threadId },
            // An archived thread is only reachable with this parameter.
            query: { archived: "archived" in changes ? true : undefined },
            body: changes,
          });
          return toEntity<Thread>(body, call, status);
        },
        async archive(threadId) {
          await send(prepare("conversations.threads.archive", { params: { threadId } }));
        },
        async assign(threadId, actorId) {
          const operation = "conversations.threads.assign";
          const { call, status, body } = await object(operation, {
            params: { threadId },
            body: { actorId: actorPrefix(actorId, "AL", operation) },
          });
          return toEntity<Thread>(body, call, status);
        },
        async unassign(threadId) {
          await send(prepare("conversations.threads.unassign", { params: { threadId } }));
        },
      },

      messages: {
        list: (threadId, query = {}) => listMessages(threadId, query, "list"),
        listAll: (threadId, query = {}) =>
          everyResult("conversations.messages.listAll", query.after, (after) =>
            listMessages(
              threadId,
              { limit: MESSAGE_PAGE, ...query, ...(after ? { after } : {}) },
              "listAll",
            ),
          ),
        async get(threadId, messageId) {
          const { call, status, body } = await object("conversations.messages.get", {
            params: { threadId, messageId },
          });
          return toMessage(body, call, status);
        },
        async originalContent(threadId, messageId) {
          const { body } = await object("conversations.messages.originalContent", {
            params: { threadId, messageId },
          });
          return {
            ...(typeof body.text === "string" ? { text: body.text } : {}),
            ...(typeof body.richText === "string" ? { richText: body.richText } : {}),
          } satisfies MessageContent;
        },
        async send(threadId, message: OutgoingMessage) {
          const operation = "conversations.messages.send";
          actorPrefix(message.senderActorId, "A", operation);
          if (message.recipients.length === 0)
            throw invalid(operation, "a message needs at least one recipient: nothing was sent");
          return post(operation, threadId, {
            type: "MESSAGE",
            ...message,
            attachments: message.attachments ?? [],
          });
        },
        comment: (threadId, comment: OutgoingComment) =>
          post("conversations.messages.comment", threadId, {
            type: "COMMENT",
            ...comment,
            attachments: comment.attachments ?? [],
          }),
      },
    },
  };
}
