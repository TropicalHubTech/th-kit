// Slack tools for a model, in the format of `@tropicalhub/kit-tools`. Reads and writes are two separate lists: give a model the
// reads, and add the writes only where a person approves them. A tool never takes a connection from the model: it acts for
// `context.principal`, through the connections that person owns, and nothing else.
import {
  defineTool,
  type JsonSchema,
  type ToolContext,
  type ToolDefinition,
} from "@tropicalhub/kit-tools";
import type { Slack, SlackSession } from "./client.ts";
import { isSlackError } from "./errors.ts";
import type { SlackMessage } from "./messages.ts";
import { emptyMarker } from "./reading.ts";
import { TEXT_MAX } from "./send.ts";
import { resolveSlackText } from "./text.ts";

const id = (description: string): JsonSchema => ({
  type: "string",
  minLength: 2,
  maxLength: 40,
  description,
});
const workspace: JsonSchema = {
  type: "string",
  minLength: 2,
  maxLength: 40,
  description:
    "The workspace id (T...). Only needed when the person is connected to more than one.",
};
const ts: JsonSchema = {
  type: "string",
  minLength: 3,
  maxLength: 30,
  description: "Slack message timestamp such as 1700000000.000100.",
};

const messageSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["ts", "threadTs", "authorId", "text", "files", "editedTs"],
  properties: {
    ts: { type: "string" },
    threadTs: { type: ["string", "null"] },
    authorId: { type: ["string", "null"] },
    text: { type: "string" },
    editedTs: { type: ["string", "null"] },
    files: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "mimeType", "size"],
        properties: {
          id: { type: "string" },
          name: { type: ["string", "null"] },
          mimeType: { type: ["string", "null"] },
          size: { type: ["number", "null"] },
        },
      },
    },
  },
};
const cutsSchema: JsonSchema = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["reason"],
    properties: {
      reason: { type: "string" },
      detail: { type: "string" },
      retryAfterMs: { type: "number" },
    },
  },
};
const readOutput: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    messages: { type: "array", items: messageSchema },
    complete: { type: "boolean" },
    cuts: cutsSchema,
    threadsRead: {
      type: "boolean",
      description:
        "False: the replies of threads were not read, so a thread may have more messages than shown.",
    },
  },
};

/**
 * What a model is told when a call fails: a fixed reason and sentence per kind, never Slack's text, an id or a name. A conversation
 * that does not exist, one the person is not in, a paused connection and one outside what the person chose to hear all read the
 * same, so a model cannot tell another person's conversation from one that is not there.
 */
const NOT_READABLE =
  "Not available for this person: it may not exist, they may not be in it, the connection may be paused, or it is not among what they chose to hear.";
const REASONS: Record<string, [string, string]> = {
  not_found: ["not_readable", NOT_READABLE],
  forbidden: ["not_readable", NOT_READABLE],
  missing_scope: ["not_readable", NOT_READABLE],
  auth: ["reconnect", "The person must connect Slack again."],
  rate_limited: ["rate_limited", "Slack asked to wait: try later."],
  validation: [
    "invalid_input",
    "An id is not valid, the text is too long, or a workspace must be named.",
  ],
};
function explain(error: unknown): { reason: string; message: string; retryAfterMs?: number } {
  if (!isSlackError(error)) throw error;
  const [reason, message] = (error.operation === "connection" && error.kind === "not_found"
    ? ["not_connected", "No Slack connection for this person (or workspace)."]
    : REASONS[error.kind]) ?? ["unavailable", "Slack did not answer: try later."];
  return { reason, message, ...(error.retryAfterMs ? { retryAfterMs: error.retryAfterMs } : {}) };
}
const errorSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["reason", "message"],
  properties: {
    reason: { type: "string" },
    message: { type: "string" },
    retryAfterMs: { type: "number" },
  },
};
/** A call that fails answers `error` instead of the fields below it, so none of them is required here. */
const orError = (schema: JsonSchema): JsonSchema => ({
  ...schema,
  required: [],
  properties: { ...schema.properties, error: errorSchema },
});

const toMessage = (message: SlackMessage) => ({
  ts: message.ts,
  threadTs: message.threadTs,
  authorId: message.authorId,
  text: resolveSlackText(message.text).text,
  editedTs: message.editedTs,
  files: message.files.map((file) => ({
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    size: file.size,
  })),
});
const toCuts = (cuts: readonly { reason: string; detail?: string; retryAfterMs?: number }[]) =>
  cuts.map((cut) => ({
    reason: cut.reason,
    ...(cut.detail !== undefined ? { detail: cut.detail } : {}),
    ...(cut.retryAfterMs !== undefined ? { retryAfterMs: cut.retryAfterMs } : {}),
  }));

interface WorkspaceInput {
  workspace?: string;
}

/** The session of the person the call acts for. The only way a tool reaches Slack. */
async function sessionOf(
  slack: Slack,
  context: ToolContext,
  input: WorkspaceInput,
): Promise<SlackSession> {
  return slack.sessionFor(context.principal as string, input.workspace);
}

export function createSlackReadTools(slack: Slack): ToolDefinition[] {
  const read = <Input extends WorkspaceInput, Output>(definition: {
    name: string;
    description: string;
    properties: Record<string, JsonSchema>;
    required: string[];
    outputSchema: JsonSchema;
    run: (session: SlackSession, input: Input) => Promise<Output>;
  }) =>
    defineTool<Input, Output>({
      name: definition.name,
      description: definition.description,
      access: "authenticated",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: definition.required,
        properties: { workspace, ...definition.properties },
      },
      outputSchema: orError(definition.outputSchema),
      execute: async (input, context) => {
        try {
          return await definition.run(await sessionOf(slack, context, input), input);
        } catch (error) {
          return { error: explain(error) } as Output;
        }
      },
    });

  return [
    defineTool({
      name: "slack_list_workspaces",
      description: "List the Slack workspaces the person is connected to and what each one hears.",
      access: "authenticated",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["workspaces"],
        properties: {
          workspaces: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["workspace", "status", "hears"],
              properties: {
                workspace: { type: "string" },
                status: { type: "string" },
                hears: { type: "array", items: { type: "string" } },
              },
            },
          },
        },
      },
      execute: async (_input: Record<string, never>, context: ToolContext) => ({
        workspaces: (await slack.connections.listByOwner(context.principal as string)).map(
          (connection) => ({
            workspace: connection.teamId,
            status: connection.status,
            hears: [...connection.listening.kinds],
          }),
        ),
      }),
    }),
    read<WorkspaceInput & { channel: string }, unknown>({
      name: "slack_get_conversation",
      description:
        "Facts about a Slack conversation the person can see: kind, name, whether it is shared with another organization and whether it has guests (true, false or unknown).",
      properties: { channel: id("The conversation id (C..., G..., D...).") },
      required: ["channel"],
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id", "kind", "name", "isExternal", "isShared", "hasGuests", "isArchived"],
        properties: {
          id: { type: "string" },
          kind: { type: "string" },
          name: { type: ["string", "null"] },
          isExternal: { type: "boolean" },
          isShared: { type: "boolean" },
          hasGuests: { type: ["boolean", "string"] },
          isArchived: { type: "boolean" },
        },
      },
      run: async (session, input) => {
        const conversation = await session.conversation(input.channel, { checkGuests: true });
        return {
          id: conversation.id,
          kind: conversation.kind,
          name: conversation.name,
          isExternal: conversation.isExternal,
          isShared: conversation.isShared,
          hasGuests: conversation.hasGuests,
          isArchived: conversation.isArchived,
        };
      },
    }),
    read<WorkspaceInput & { channel: string; limit?: number }, unknown>({
      name: "slack_read_recent",
      description:
        "The most recent messages of a conversation the person can see, oldest first. It is a window, not the history: `complete` says whether it reached the start. Replies of threads are not read (`threadsRead` is false): use slack_read_thread for a thread.",
      properties: {
        channel: id("The conversation id."),
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["channel"],
      outputSchema: readOutput,
      run: async (session, input) => {
        const result = await session.read(input.channel, {
          marker: emptyMarker(),
          pageSize: input.limit ?? 20,
          maxPages: 1,
          maxThreads: 0,
        });
        // Not reading threads is what was asked, so it is no reason to call the window incomplete: it is said apart.
        const cuts = toCuts(result.cuts.filter((cut) => cut.reason !== "thread_cap"));
        return {
          messages: result.messages.map(toMessage),
          complete: cuts.length === 0,
          cuts,
          threadsRead: false,
        };
      },
    }),
    read<WorkspaceInput & { channel: string; threadTs: string }, unknown>({
      name: "slack_read_thread",
      description: "Every message of a thread, parent first.",
      properties: { channel: id("The conversation id."), threadTs: ts },
      required: ["channel", "threadTs"],
      outputSchema: readOutput,
      run: async (session, input) => {
        const result = await session.thread(input.channel, input.threadTs);
        return {
          messages: result.messages.map(toMessage),
          complete: result.complete,
          cuts: toCuts(result.cuts),
        };
      },
    }),
    read<
      WorkspaceInput & { channel: string; ts: string; before?: number; after?: number },
      unknown
    >({
      name: "slack_read_around",
      description: "A message and the ones next to it in its channel.",
      properties: {
        channel: id("The conversation id."),
        ts,
        before: { type: "integer", minimum: 0, maximum: 50 },
        after: { type: "integer", minimum: 0, maximum: 50 },
      },
      required: ["channel", "ts"],
      outputSchema: readOutput,
      run: async (session, input) => {
        const result = await session.around(input.channel, input.ts, {
          ...(input.before !== undefined ? { before: input.before } : {}),
          ...(input.after !== undefined ? { after: input.after } : {}),
        });
        return {
          messages: result.messages.map(toMessage),
          complete: result.complete,
          cuts: toCuts(result.cuts),
        };
      },
    }),
    read<WorkspaceInput & { userId: string }, unknown>({
      name: "slack_get_person",
      description: "The name of a person in the workspace and whether they are a guest.",
      properties: { userId: id("The Slack user id (U...).") },
      required: ["userId"],
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "isBot", "isGuest"],
        properties: {
          id: { type: "string" },
          name: { type: ["string", "null"] },
          isBot: { type: "boolean" },
          isGuest: { type: "boolean" },
        },
      },
      run: async (session, input) => {
        const person = await session.person(input.userId);
        return {
          id: person.id,
          name: person.displayName ?? person.realName ?? person.name,
          isBot: person.isBot,
          isGuest: person.isGuest || person.isSingleChannelGuest,
        };
      },
    }),
    read<WorkspaceInput & { channel: string; ts: string }, unknown>({
      name: "slack_get_permalink",
      description: "The permanent link of a message.",
      properties: { channel: id("The conversation id."), ts },
      required: ["channel", "ts"],
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["permalink"],
        properties: { permalink: { type: "string" } },
      },
      run: async (session, input) => ({
        permalink: await session.permalink(input.channel, input.ts),
      }),
    }),
  ];
}

/**
 * Writes as the person. `unknown_outcome` comes back as a result, not an error: the model must not send again before reading.
 * Add these only where a person approves each one.
 */
export function createSlackWriteTools(slack: Slack): ToolDefinition[] {
  const write = <Input extends WorkspaceInput>(definition: {
    name: string;
    description: string;
    properties: Record<string, JsonSchema>;
    required: string[];
    run: (
      session: SlackSession,
      input: Input,
    ) => Promise<{ channel: string | null; ts: string | null }>;
  }) =>
    defineTool<
      Input,
      { status: string; channel: string | null; ts: string | null; error?: object }
    >({
      name: definition.name,
      description: definition.description,
      access: "authenticated",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: definition.required,
        properties: { workspace, ...definition.properties },
      },
      outputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["status", "channel", "ts"],
        properties: {
          status: { type: "string", enum: ["done", "unknown_outcome", "failed"] },
          channel: { type: ["string", "null"] },
          ts: { type: ["string", "null"] },
          error: errorSchema,
        },
      },
      execute: async (input, context) => {
        try {
          const result = await definition.run(await sessionOf(slack, context, input), input);
          return { status: "done", ...result };
        } catch (error) {
          if (isSlackError(error, "unknown_outcome"))
            return { status: "unknown_outcome", channel: null, ts: null };
          return { status: "failed", channel: null, ts: null, error: explain(error) };
        }
      },
    });
  const text: JsonSchema = { type: "string", minLength: 1, maxLength: TEXT_MAX };
  return [
    write<WorkspaceInput & { channel: string; text: string; threadTs?: string }>({
      name: "slack_send_message",
      description:
        "Send a message as the person, in a conversation or a thread. Plain text: it is escaped.",
      properties: { channel: id("The conversation id."), text, threadTs: ts },
      required: ["channel", "text"],
      run: async (session, input) => {
        const sent = await session.send({
          channel: input.channel,
          text: input.text,
          ...(input.threadTs ? { threadTs: input.threadTs } : {}),
        });
        return { channel: sent.channelId, ts: sent.ts };
      },
    }),
    write<WorkspaceInput & { channel: string; ts: string; text: string }>({
      name: "slack_edit_message",
      description: "Edit a message the person sent.",
      properties: { channel: id("The conversation id."), ts, text },
      required: ["channel", "ts", "text"],
      run: async (session, input) => {
        const sent = await session.edit(input);
        return { channel: sent.channelId, ts: sent.ts };
      },
    }),
    write<WorkspaceInput & { channel: string; ts: string }>({
      name: "slack_delete_message",
      description: "Delete a message the person may delete.",
      properties: { channel: id("The conversation id."), ts },
      required: ["channel", "ts"],
      run: async (session, input) => {
        await session.remove(input);
        return { channel: input.channel, ts: input.ts };
      },
    }),
    write<WorkspaceInput & { channel: string; ts: string; name: string }>({
      name: "slack_add_reaction",
      description: "React to a message with an emoji, as the person.",
      properties: {
        channel: id("The conversation id."),
        ts,
        name: { type: "string", minLength: 1, maxLength: 100 },
      },
      required: ["channel", "ts", "name"],
      run: async (session, input) => {
        await session.react(input);
        return { channel: input.channel, ts: input.ts };
      },
    }),
  ];
}
