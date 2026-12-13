// The help desk side of the fake portal: conversations, pipelines, properties, owners, the account and files, answered in the
// shapes of the date-versioned API.
import { noContent, notFound, ok, pageOf, refusal, unsupported, type Reply } from "./fake-reply.ts";
import type {
  Actor,
  Channel,
  ChannelAccount,
  Inbox,
  Owner,
  Pipeline,
  PipelineStage,
  Property,
  Thread,
  ThreadMessage,
} from "./help-desk-types.ts";

export type SeedThread = Partial<Omit<Thread, "threadAssociations">> & { ticketId?: string };
export type SeedMessage = Partial<ThreadMessage> & {
  /** What `originalContent` returns for this message. */
  originalContent?: string;
};
export type SeedPipeline = {
  id?: string;
  label: string;
  stages: { id?: string; label: string; metadata?: Record<string, string> }[];
};
export type SeedFile = { name: string; content?: string; access?: string };

export interface HelpDeskSeeds {
  seedInbox(input?: Partial<Inbox>): string;
  seedChannel(input?: Partial<Channel>): string;
  seedChannelAccount(input?: Partial<ChannelAccount>): string;
  seedActor(input: Actor): string;
  seedThread(input?: SeedThread): string;
  seedMessage(threadId: string, input?: SeedMessage): string;
  seedOwner(input: Partial<Owner>): string;
  seedPipeline(objectType: string, input: SeedPipeline): string;
  seedProperty(objectType: string, input: Partial<Property> & { name: string }): string;
  seedFile(input: SeedFile): string;
}

interface StoredThread {
  data: Thread;
  ticketId?: string;
  messages: ThreadMessage[];
}

interface StoredFile {
  id: string;
  name: string;
  extension: string;
  access: string;
  content: Uint8Array<ArrayBuffer>;
  createdAt: string;
}

export interface HelpDeskRequest {
  method: string;
  url: URL;
  body: Record<string, unknown>;
  form: FormData | undefined;
}

export interface FakeHelpDeskCore {
  stamp(): string;
  nextId(): string;
}

/** Where the signed URL of a private file points; it is the fake's own host, so a test downloads through the same fetch. */
export const SIGNED_PATH = "/fake-signed/";

const extensionOf = (name: string) =>
  name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
const byId = <T>(items: Map<string, T>, id: string): Reply => {
  const found = items.get(id);
  return found ? ok(found) : notFound();
};

export function createFakeHelpDesk(core: FakeHelpDeskCore) {
  const inboxes = new Map<string, Inbox>();
  const channels = new Map<string, Channel>();
  const channelAccounts = new Map<string, ChannelAccount>();
  const actors = new Map<string, Actor>();
  const threads = new Map<string, StoredThread>();
  const originals = new Map<string, string>();
  const owners: Owner[] = [];
  const pipelines = new Map<string, Map<string, Pipeline>>();
  const properties = new Map<string, Map<string, Property>>();
  const files = new Map<string, StoredFile>();

  const nested = <T>(store: Map<string, Map<string, T>>, key: string): Map<string, T> => {
    let inner = store.get(key);
    if (!inner) store.set(key, (inner = new Map()));
    return inner;
  };

  const latestOf = (thread: StoredThread, direction?: string) =>
    thread.messages
      .filter((message) => !direction || message.direction === direction)
      .filter((message) => message.type === "MESSAGE")
      .map((message) => message.createdAt ?? "")
      .sort()
      .at(-1);

  function view(thread: StoredThread, withTicket: boolean): Thread {
    const latest = latestOf(thread);
    const sent = latestOf(thread, "OUTGOING");
    const received = latestOf(thread, "INCOMING");
    return {
      ...thread.data,
      ...(latest ? { latestMessageTimestamp: latest } : {}),
      ...(sent ? { latestMessageSentTimestamp: sent } : {}),
      ...(received ? { latestMessageReceivedTimestamp: received } : {}),
      ...(withTicket && thread.ticketId
        ? { threadAssociations: { associatedTicketId: thread.ticketId } }
        : {}),
    };
  }

  function append(threadId: string, input: SeedMessage): ThreadMessage {
    const thread = threads.get(threadId);
    if (!thread) throw new Error(`unknown fake thread ${threadId}`);
    const { originalContent, ...rest } = input;
    const message: ThreadMessage = {
      id: core.nextId(),
      type: "MESSAGE",
      conversationsThreadId: threadId,
      createdAt: core.stamp(),
      direction: "INCOMING",
      text: "",
      truncationStatus: "NOT_TRUNCATED",
      senders: [],
      recipients: [],
      attachments: [],
      ...rest,
    };
    if (originalContent !== undefined) originals.set(message.id, originalContent);
    thread.messages.push(message);
    return message;
  }

  const seeds: HelpDeskSeeds = {
    seedInbox(input = {}) {
      const id = input.id ?? core.nextId();
      inboxes.set(id, { name: "Help desk", type: "HELP_DESK", archived: false, ...input, id });
      return id;
    },
    seedChannel(input = {}) {
      const id = input.id ?? core.nextId();
      channels.set(id, { name: "Email", ...input, id });
      return id;
    },
    seedChannelAccount(input = {}) {
      const id = input.id ?? core.nextId();
      channelAccounts.set(id, {
        channelId: "1002",
        active: true,
        authorized: true,
        archived: false,
        ...input,
        id,
      });
      return id;
    },
    seedActor(input) {
      actors.set(input.id, input);
      return input.id;
    },
    seedThread(input = {}) {
      const { ticketId, ...data } = input;
      const id = data.id ?? core.nextId();
      threads.set(id, {
        data: { status: "OPEN", archived: false, createdAt: core.stamp(), ...data, id },
        ...(ticketId ? { ticketId } : {}),
        messages: [],
      });
      return id;
    },
    seedMessage: (threadId, input = {}) => append(threadId, input).id,
    seedOwner(input) {
      const id = input.id ?? core.nextId();
      owners.push({ type: "PERSON", archived: false, ...input, id });
      return id;
    },
    seedPipeline(objectType, input) {
      const id = input.id ?? core.nextId();
      nested(pipelines, objectType).set(id, {
        id,
        label: input.label,
        displayOrder: 0,
        archived: false,
        stages: input.stages.map((stage, displayOrder) => ({
          id: stage.id ?? core.nextId(),
          label: stage.label,
          displayOrder,
          metadata: stage.metadata ?? {},
          archived: false,
        })),
      });
      return id;
    },
    seedProperty(objectType, input) {
      nested(properties, objectType).set(input.name, {
        label: input.name,
        type: "string",
        fieldType: "text",
        groupName: "fake",
        options: [],
        ...input,
      });
      return input.name;
    },
    seedFile(input) {
      const id = core.nextId();
      files.set(id, {
        id,
        name: input.name,
        extension: extensionOf(input.name),
        access: input.access ?? "PRIVATE",
        content: new TextEncoder().encode(input.content ?? ""),
        createdAt: core.stamp(),
      });
      return id;
    },
  };

  function listThreads(query: URLSearchParams): Reply {
    const after = query.get("latestMessageTimestampAfter");
    const wanted = {
      ticket: query.get("associatedTicketId"),
      contact: query.get("associatedContactId"),
      inbox: query.get("inboxId"),
      status: query.get("threadStatus"),
    };
    const found = [...threads.values()]
      .filter(
        (thread) =>
          (thread.data.archived === true) === (query.get("archived") === "true") &&
          (!wanted.ticket || thread.ticketId === wanted.ticket) &&
          (!wanted.contact || thread.data.associatedContactId === wanted.contact) &&
          (!wanted.inbox || thread.data.inboxId === wanted.inbox) &&
          (!wanted.status || thread.data.status === wanted.status),
      )
      .map((thread) => view(thread, query.get("association") === "TICKET"));
    if (query.get("sort") !== "latestMessageTimestamp") return pageOf(found, query);
    const time = (thread: Thread) => Date.parse(thread.latestMessageTimestamp ?? "");
    return pageOf(
      found
        .filter((thread) => after !== null && time(thread) > Date.parse(after))
        .sort((left, right) => time(left) - time(right)),
      query,
    );
  }

  /** A message as the send or comment endpoint stores it. */
  function post(threadId: string, body: Record<string, unknown>): Reply {
    const isComment = body.type === "COMMENT";
    const recipients = (body.recipients ?? []) as {
      recipientField?: string;
      deliveryIdentifiers?: { type: string; value: string }[];
    }[];
    if (typeof body.text !== "string" || (!isComment && typeof body.senderActorId !== "string"))
      return refusal(400, "VALIDATION_ERROR");
    const stored = append(threadId, {
      type: isComment ? "COMMENT" : "MESSAGE",
      direction: "OUTGOING",
      text: body.text,
      ...(typeof body.richText === "string" ? { richText: body.richText } : {}),
      ...(typeof body.subject === "string" ? { subject: body.subject } : {}),
      ...(typeof body.channelId === "string" ? { channelId: body.channelId } : {}),
      ...(typeof body.channelAccountId === "string"
        ? { channelAccountId: body.channelAccountId }
        : {}),
      client: { clientType: "INTEGRATION" },
      status: { statusType: "SENT" },
      senders: typeof body.senderActorId === "string" ? [{ actorId: body.senderActorId }] : [],
      recipients: recipients.flatMap((recipient) =>
        (recipient.deliveryIdentifiers ?? []).map((deliveryIdentifier) => ({
          ...(recipient.recipientField ? { recipientField: recipient.recipientField } : {}),
          deliveryIdentifier,
        })),
      ),
      attachments: (body.attachments ?? []) as ThreadMessage["attachments"],
    });
    return ok(stored, 201);
  }

  function threadRoute(request: HelpDeskRequest, parts: string[]): Reply {
    const { method, url, body } = request;
    const [threadId = "", resource, messageId, suffix] = parts;
    const thread = threads.get(threadId);
    if (!thread) return notFound();
    if (!resource) {
      if (method === "GET") {
        const archived = url.searchParams.get("archived") === "true";
        if ((thread.data.archived === true) !== archived) return notFound();
        return ok(view(thread, url.searchParams.get("association") === "TICKET"));
      }
      if (method === "PATCH") {
        // As HubSpot: an archived thread is only reached with `archived=true`.
        if (thread.data.archived === true && url.searchParams.get("archived") !== "true")
          return notFound();
        if (typeof body.status === "string") thread.data.status = body.status;
        if (body.archived === false) thread.data.archived = false;
        return ok(view(thread, false));
      }
      if (method !== "DELETE") return unsupported();
      thread.data.archived = true;
      return noContent();
    }
    if (resource === "assignee") {
      if (method === "PUT") thread.data.assignedTo = String(body.actorId);
      else if (method === "DELETE") delete thread.data.assignedTo;
      else return unsupported();
      return method === "PUT" ? ok(view(thread, false)) : noContent();
    }
    if (resource !== "messages") return unsupported();
    if (!messageId) {
      if (method === "POST") return post(threadId, body);
      return pageOf(thread.messages, url.searchParams);
    }
    const message = thread.messages.find((entry) => entry.id === messageId);
    if (!message) return notFound();
    if (suffix === "original-content")
      return ok({ text: originals.get(message.id) ?? message.text });
    return ok(message);
  }

  function conversationRoute(request: HelpDeskRequest, parts: string[]): Reply {
    const { method, url, body } = request;
    const [resource, id, third] = parts;
    const query = url.searchParams;
    if (resource === "inboxes")
      return id ? byId(inboxes, id) : pageOf([...inboxes.values()], query);
    if (resource === "channels")
      return id ? byId(channels, id) : pageOf([...channels.values()], query);
    if (resource === "channel-accounts") {
      if (id) return byId(channelAccounts, id);
      const channelId = query.get("channelId");
      const inboxId = query.get("inboxId");
      return pageOf(
        [...channelAccounts.values()].filter(
          (account) =>
            (!channelId || account.channelId === channelId) &&
            (!inboxId || account.inboxId === inboxId),
        ),
        query,
      );
    }
    if (resource === "actors") {
      if (method === "POST" && id === "batch" && third === "read") {
        const inputs = (body.inputs ?? []) as string[];
        const found = inputs.flatMap((input) => actors.get(input) ?? []);
        const missing = inputs.filter((input) => !actors.has(input));
        return missing.length === 0
          ? ok({ status: "COMPLETE", results: found })
          : ok(
              {
                status: "COMPLETE",
                results: found,
                numErrors: 1,
                errors: [
                  { status: "error", category: "OBJECT_NOT_FOUND", context: { ids: missing } },
                ],
              },
              207,
            );
      }
      return id ? byId(actors, id) : unsupported();
    }
    if (resource !== "threads") return unsupported();
    return id ? threadRoute(request, parts.slice(1)) : listThreads(query);
  }

  function pipelineRoute(request: HelpDeskRequest, parts: string[]): Reply {
    const { method, body } = request;
    const [objectType = "", pipelineId, stages, stageId] = parts;
    const store = nested(pipelines, objectType);
    if (!pipelineId) {
      if (method === "GET") return ok({ results: [...store.values()] });
      const input = body as unknown as SeedPipeline & { pipelineId?: string };
      const id = seeds.seedPipeline(objectType, {
        ...(input.pipelineId ? { id: input.pipelineId } : {}),
        label: input.label,
        stages: input.stages.map((stage) => ({ ...stage })),
      });
      return ok(store.get(id), 201);
    }
    const pipeline = store.get(pipelineId);
    if (!pipeline) return notFound();
    if (!stages) {
      if (method === "PATCH") Object.assign(pipeline, body);
      return ok(pipeline);
    }
    if (!stageId) {
      const stage = { id: core.nextId(), archived: false, ...body } as unknown as PipelineStage;
      pipeline.stages.push(stage);
      return ok(stage, 201);
    }
    const stage = pipeline.stages.find((entry) => entry.id === stageId);
    if (!stage) return notFound();
    Object.assign(stage, body);
    return ok(stage);
  }

  function propertyRoute(request: HelpDeskRequest, parts: string[]): Reply {
    const { method, body } = request;
    const [objectType = "", name] = parts;
    const store = nested(properties, objectType);
    if (name) return byId(store, name);
    if (method === "GET") return ok({ results: [...store.values()] });
    const input = body as unknown as Property;
    if (store.has(input.name)) return refusal(409, "CONFLICT");
    seeds.seedProperty(objectType, input);
    return ok(store.get(input.name), 201);
  }

  const fileView = (file: StoredFile) => ({
    id: file.id,
    name: file.name.replace(/\.[^.]*$/, ""),
    extension: file.extension,
    size: file.content.byteLength,
    access: file.access,
    createdAt: file.createdAt,
    updatedAt: file.createdAt,
    archived: false,
  });

  async function upload(form: FormData | undefined): Promise<Reply> {
    const content = form?.get("file");
    if (!(content instanceof Blob)) return refusal(400, "VALIDATION_ERROR");
    const options = JSON.parse(String(form?.get("options") ?? "{}")) as { access?: string };
    const id = seeds.seedFile({
      name: String(form?.get("fileName") ?? "file"),
      ...(options.access ? { access: options.access } : {}),
    });
    const file = files.get(id) as StoredFile;
    file.content = new Uint8Array(await content.arrayBuffer());
    return ok(fileView(file), 201);
  }

  async function fileRoute(request: HelpDeskRequest, parts: string[]): Promise<Reply> {
    const { method, url, form } = request;
    const [id, sub] = parts;
    if (!id) return method === "POST" ? upload(form) : unsupported();
    if (id === "search") {
      const name = url.searchParams.get("name");
      const ids = url.searchParams.get("ids")?.split(",");
      return pageOf(
        [...files.values()]
          .filter((file) => (!name || file.name.includes(name)) && (!ids || ids.includes(file.id)))
          .map(fileView),
        url.searchParams,
      );
    }
    const file = files.get(id);
    if (!file) return notFound();
    if (!sub) return ok(fileView(file));
    if (sub !== "signed-url") return unsupported();
    return ok({
      url: `${url.origin}${SIGNED_PATH}${file.id}?signature=fake-signature-${file.id}`,
      expiresAt: core.stamp(),
      name: fileView(file).name,
      extension: file.extension,
      size: file.content.byteLength,
    });
  }

  /** The download a signed URL gives, which must come without the token. */
  function signed(url: URL): Reply {
    const file = files.get(
      url.pathname.slice(url.pathname.indexOf(SIGNED_PATH) + SIGNED_PATH.length),
    );
    if (!file) return notFound();
    return { status: 200, content: file.content, contentType: "application/octet-stream" };
  }

  async function route(request: HelpDeskRequest): Promise<Reply | null> {
    const match =
      /^\/(conversations\/conversations|crm\/pipelines|crm\/properties|crm\/owners|files|account-info)\/\d{4}-\d{2}(?:\/(.*))?$/.exec(
        request.url.pathname,
      );
    if (!match) return null;
    const [, family, rest = ""] = match;
    const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
    if (family === "conversations/conversations") return conversationRoute(request, parts);
    if (family === "crm/pipelines") return pipelineRoute(request, parts);
    if (family === "crm/properties") return propertyRoute(request, parts);
    if (family === "account-info") return ok({ portalId: 1234567, accountType: "STANDARD" });
    if (family === "files")
      return parts[0] === "files" ? fileRoute(request, parts.slice(1)) : unsupported();
    const email = request.url.searchParams.get("email")?.toLowerCase();
    const archived = request.url.searchParams.get("archived") === "true";
    return pageOf(
      owners.filter(
        (owner) =>
          (owner.archived === true) === archived &&
          (!email || owner.email?.toLowerCase() === email),
      ),
      request.url.searchParams,
    );
  }

  return {
    seeds,
    route,
    signed,
    reset() {
      for (const store of [inboxes, channels, channelAccounts, actors, threads, originals])
        store.clear();
      pipelines.clear();
      properties.clear();
      files.clear();
      owners.length = 0;
    },
  };
}
