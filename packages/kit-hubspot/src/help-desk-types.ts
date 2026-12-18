// The shapes of the help desk (conversations, pipelines, properties, owners, files) and the operations over them. Reads keep
// what HubSpot sends: only an id is required, lists are never undefined, and a value HubSpot may add later passes through.

/** A known value of a HubSpot enumeration, or one this release does not know yet. */
export type Open<Known extends string> = Known | (string & {});

/** One page of a listing. `nextAfter` is the `after` of the next one. */
export interface Page<T> {
  results: T[];
  nextAfter: string | null;
}

export interface PageQuery {
  limit?: number;
  after?: string;
}

export interface DeliveryIdentifier {
  type: Open<
    "HS_EMAIL_ADDRESS" | "HS_PHONE_NUMBER" | "HS_SHORT_CODE" | "CHANNEL_SPECIFIC_OPAQUE_ID"
  >;
  value: string;
}

export interface MessageSender {
  actorId?: string;
  name?: string;
  senderField?: string;
  deliveryIdentifier?: DeliveryIdentifier;
}

export interface MessageRecipient {
  actorId?: string;
  name?: string;
  recipientField?: Open<"TO" | "CC" | "BCC">;
  deliveryIdentifier?: DeliveryIdentifier;
}

export interface MessageAttachment {
  type: Open<
    | "FILE"
    | "LOCATION"
    | "CONTACT"
    | "QUICK_REPLIES"
    | "MESSAGE_HEADER"
    | "SOCIAL_MEDIA_METADATA"
    | "WHATSAPP_TEMPLATE_METADATA"
    | "UNSUPPORTED_CONTENT"
  >;
  fileId?: string;
  name?: string;
  fileUsageType?: Open<"AUDIO" | "IMAGE" | "OTHER" | "STICKER" | "VOICE_RECORDING">;
  /** May grant access to whoever holds it: treat it as a secret. */
  url?: string;
}

/**
 * One entry of a thread. `type` tells them apart: only `MESSAGE` is mail with the visitor; `COMMENT` is an internal note, and
 * the rest are system events.
 */
export interface ThreadMessage {
  id: string;
  type: Open<
    | "MESSAGE"
    | "COMMENT"
    | "WELCOME_MESSAGE"
    | "ASSIGNMENT"
    | "THREAD_STATUS_CHANGE"
    | "THREAD_INBOX_CHANGE"
  >;
  conversationsThreadId?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  direction?: Open<"INCOMING" | "OUTGOING">;
  text?: string;
  richText?: string;
  subject?: string;
  /** `TRUNCATED` and `TRUNCATED_TO_MOST_RECENT_REPLY` have the whole text in `originalContent`. */
  truncationStatus?: Open<"NOT_TRUNCATED" | "TRUNCATED" | "TRUNCATED_TO_MOST_RECENT_REPLY">;
  status?: { statusType: Open<"SENT" | "FAILED" | "RECEIVED" | "READ"> };
  client?: {
    clientType: Open<"HUBSPOT" | "INTEGRATION" | "SYSTEM" | "UNKNOWN">;
    integrationAppId?: number;
  };
  channelId?: string;
  channelAccountId?: string;
  inReplyToId?: string;
  archived?: boolean;
  senders: MessageSender[];
  recipients: MessageRecipient[];
  attachments: MessageAttachment[];
}

export interface MessageContent {
  text?: string;
  richText?: string;
}

export interface Thread {
  id: string;
  status?: Open<"OPEN" | "CLOSED">;
  inboxId?: string;
  createdAt?: string;
  closedAt?: string;
  latestMessageTimestamp?: string;
  latestMessageSentTimestamp?: string;
  latestMessageReceivedTimestamp?: string;
  assignedTo?: string;
  associatedContactId?: string;
  originalChannelId?: string;
  originalChannelAccountId?: string;
  spam?: boolean;
  archived?: boolean;
  /** Present only when asked with `association: "TICKET"` and the thread has a ticket. */
  threadAssociations?: { associatedTicketId?: string };
}

export interface ThreadQuery extends PageQuery {
  associatedTicketId?: string;
  associatedContactId?: string;
  /** Fills `threadAssociations` in the answer. */
  association?: "TICKET";
  /** One inbox only: HubSpot takes a single value. */
  inboxId?: string;
  threadStatus?: "OPEN" | "CLOSED";
  archived?: boolean;
  /** `latestMessageTimestamp` needs `latestMessageTimestampAfter`. Results come in ascending order. */
  sort?: "id" | "latestMessageTimestamp";
  latestMessageTimestampAfter?: string;
  /** At most 500. */
  limit?: number;
}

export interface MessageQuery extends PageQuery {
  archived?: boolean;
}

/** `status` closes or reopens a thread; `archived: false` restores an archived one. */
export type ThreadChanges = { status: "OPEN" | "CLOSED" } | { archived: false };

export interface OutgoingRecipient {
  actorId?: string;
  name?: string;
  recipientField?: "TO" | "CC" | "BCC";
  deliveryIdentifiers: readonly DeliveryIdentifier[];
}

export type OutgoingAttachment =
  /** HubSpot's guide asks for the absolute URL of a file hosted in the account as `fileId`; its schema calls it an id. */
  | { type: "FILE"; fileId: string }
  | {
      type: "QUICK_REPLIES";
      quickReplies: readonly { label?: string; value: string; valueType: "TEXT" | "URL" }[];
    };

export interface OutgoingMessage {
  text: string;
  richText?: string;
  /** E-mail only. */
  subject?: string;
  /** The HubSpot user who signs it, `A-<userId>`. */
  senderActorId: string;
  channelId: string;
  channelAccountId: string;
  recipients: readonly OutgoingRecipient[];
  attachments?: readonly OutgoingAttachment[];
}

/** An internal note on a thread: the visitor never sees it. */
export interface OutgoingComment {
  text: string;
  richText?: string;
  attachments?: readonly OutgoingAttachment[];
}

export interface Inbox {
  id: string;
  name?: string;
  type?: Open<"INBOX" | "HELP_DESK">;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
}

export interface Channel {
  id: string;
  name?: string;
}

export interface ChannelAccount {
  id: string;
  channelId?: string;
  inboxId?: string;
  name?: string;
  active?: boolean;
  authorized?: boolean;
  archived?: boolean;
  createdAt?: string;
  deliveryIdentifier?: DeliveryIdentifier;
}

export interface Actor {
  id: string;
  type?: Open<"AGENT" | "BOT" | "INTEGRATOR" | "SYSTEM" | "VISITOR" | "EMAIL" | "LLM">;
  name?: string;
  email?: string;
  avatar?: string;
}

export interface ActorBatch {
  actors: Actor[];
  missing: string[];
}

export interface PipelineStage {
  id: string;
  label: string;
  displayOrder?: number;
  /** Ticket stages carry `ticketState` (`OPEN` or `CLOSED`), deal stages `probability`. */
  metadata: Record<string, string>;
  archived?: boolean;
  writePermissions?: string;
}

export interface Pipeline {
  id: string;
  label: string;
  displayOrder?: number;
  archived?: boolean;
  stages: PipelineStage[];
}

export interface PipelineStageInput {
  label: string;
  displayOrder: number;
  metadata: Readonly<Record<string, string>>;
  stageId?: string;
}

export interface PipelineInput {
  label: string;
  displayOrder: number;
  stages: readonly PipelineStageInput[];
  pipelineId?: string;
}

export interface PipelineChanges {
  label?: string;
  displayOrder?: number;
}

/** HubSpot requires `metadata` on a stage update. */
export interface PipelineStageChanges {
  label?: string;
  displayOrder?: number;
  metadata: Readonly<Record<string, string>>;
}

export interface PropertyOption {
  label: string;
  value: string;
  displayOrder?: number;
  hidden?: boolean;
  description?: string;
}

export interface Property {
  name: string;
  label: string;
  type: string;
  fieldType?: string;
  groupName?: string;
  description?: string;
  options: PropertyOption[];
  hidden?: boolean;
  calculated?: boolean;
  hasUniqueValue?: boolean;
  hubspotDefined?: boolean;
  archived?: boolean;
}

export interface PropertyInput {
  name: string;
  label: string;
  type: "bool" | "date" | "datetime" | "enumeration" | "number" | "phone_number" | "string";
  fieldType:
    | "booleancheckbox"
    | "calculation_equation"
    | "checkbox"
    | "date"
    | "file"
    | "html"
    | "number"
    | "phonenumber"
    | "radio"
    | "select"
    | "text"
    | "textarea";
  groupName: string;
  description?: string;
  options?: readonly (PropertyOption & { displayOrder: number; hidden: boolean })[];
  hasUniqueValue?: boolean;
  hidden?: boolean;
  formField?: boolean;
}

export interface Owner {
  id: string;
  type?: Open<"PERSON" | "QUEUE">;
  email?: string;
  firstName?: string;
  lastName?: string;
  /** The user behind the owner: `A-<userId>` is their actor in conversations. */
  userId?: number;
  archived?: boolean;
}

export interface OwnerQuery extends PageQuery {
  email?: string;
  archived?: boolean;
}

export interface AccountDetails {
  portalId: string;
  accountType?: string;
  timeZone?: string;
  companyCurrency?: string;
  uiDomain?: string;
}

export interface HubspotFile {
  id: string;
  name?: string;
  extension?: string;
  type?: string;
  size?: number;
  access?: string;
  path?: string;
  /** Public address of a public file; a private one answers 404 there, use `signedUrl`. */
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  archived?: boolean;
}

export interface FileQuery extends PageQuery {
  name?: string;
  ids?: readonly string[];
}

export type FileAccess = "PRIVATE" | "PUBLIC_INDEXABLE" | "PUBLIC_NOT_INDEXABLE";

export interface FileUpload {
  content: Blob | Uint8Array<ArrayBuffer>;
  fileName: string;
  /** Who may see the file. Required: a public file is readable by anyone with its address. */
  access: FileAccess;
  /** Exactly one of the two. */
  folderId?: string;
  folderPath?: string;
}

export interface SignedUrl {
  /** Anyone holding it reads the file until `expiresAt`: never log it or show it to people who may not. */
  url: string;
  expiresAt?: string;
  name?: string;
  extension?: string;
  size?: number;
  type?: string;
}

export interface DownloadedFile {
  content: Uint8Array<ArrayBuffer>;
  name?: string;
  extension?: string;
  contentType: string | null;
}

export interface HelpDesk {
  conversations: {
    inboxes: {
      list(query?: PageQuery): Promise<Page<Inbox>>;
      get(inboxId: string): Promise<Inbox>;
    };
    channels: {
      list(query?: PageQuery): Promise<Page<Channel>>;
      get(channelId: string): Promise<Channel>;
    };
    channelAccounts: {
      list(
        query?: PageQuery & { channelId?: string; inboxId?: string },
      ): Promise<Page<ChannelAccount>>;
      get(channelAccountId: string): Promise<ChannelAccount>;
    };
    actors: {
      get(actorId: string): Promise<Actor>;
      batchGet(actorIds: readonly string[]): Promise<ActorBatch>;
    };
    threads: {
      list(query?: ThreadQuery): Promise<Page<Thread>>;
      /** Every page of a listing. */
      listAll(query?: ThreadQuery): AsyncGenerator<Thread, void, void>;
      get(
        threadId: string,
        options?: { association?: "TICKET"; archived?: boolean },
      ): Promise<Thread>;
      update(threadId: string, changes: ThreadChanges): Promise<Thread>;
      /** Moves the thread to the trash; HubSpot deletes it for good after 30 days. */
      archive(threadId: string): Promise<void>;
      /** To a user (`A-<userId>`) or to the customer agent (`L-<id>`). */
      assign(threadId: string, actorId: string): Promise<Thread>;
      unassign(threadId: string): Promise<void>;
    };
    messages: {
      list(threadId: string, query?: MessageQuery): Promise<Page<ThreadMessage>>;
      listAll(threadId: string, query?: MessageQuery): AsyncGenerator<ThreadMessage, void, void>;
      get(threadId: string, messageId: string): Promise<ThreadMessage>;
      /** The whole content of a message the listing returned truncated. */
      originalContent(threadId: string, messageId: string): Promise<MessageContent>;
      /**
       * Sends to the visitor, by the thread's channel. HubSpot has no idempotency key: after `unknown_outcome`, read the
       * thread before sending again.
       */
      send(threadId: string, message: OutgoingMessage): Promise<ThreadMessage>;
      comment(threadId: string, comment: OutgoingComment): Promise<ThreadMessage>;
    };
  };
  pipelines: {
    list(objectType: string): Promise<Pipeline[]>;
    get(objectType: string, pipelineId: string): Promise<Pipeline>;
    create(objectType: string, input: PipelineInput): Promise<Pipeline>;
    update(objectType: string, pipelineId: string, changes: PipelineChanges): Promise<Pipeline>;
    stages: {
      create(
        objectType: string,
        pipelineId: string,
        input: PipelineStageInput,
      ): Promise<PipelineStage>;
      update(
        objectType: string,
        pipelineId: string,
        stageId: string,
        changes: PipelineStageChanges,
      ): Promise<PipelineStage>;
    };
  };
  properties: {
    list(objectType: string): Promise<Property[]>;
    get(objectType: string, name: string): Promise<Property>;
    create(objectType: string, input: PropertyInput): Promise<Property>;
  };
  owners: {
    list(query?: OwnerQuery): Promise<Page<Owner>>;
    listAll(query?: OwnerQuery): AsyncGenerator<Owner, void, void>;
  };
  account: {
    get(): Promise<AccountDetails>;
  };
  files: {
    get(fileId: string): Promise<HubspotFile>;
    search(query?: FileQuery): Promise<Page<HubspotFile>>;
    signedUrl(fileId: string, options?: { expirationSeconds?: number }): Promise<SignedUrl>;
    /**
     * The content of a file, private ones included. `maxBytes` (default 25 MB) refuses a larger file; `timeoutMs` (default
     * 5 minutes) is the time the whole content may take, apart from the client's limit per call. Both are numbers above
     * zero (`timeoutMs` at most 2147483647), or the call fails with `validation` before anything is asked.
     */
    download(
      fileId: string,
      options?: { maxBytes?: number; timeoutMs?: number },
    ): Promise<DownloadedFile>;
    /**
     * The content behind a signed URL in chunks, read as it arrives. The URL is followed as `download` follows it: one hop at
     * a time, to HubSpot's own hosts only, without the token, at most 3 redirects, one deadline (`timeoutMs`) for the whole
     * body. A body past `maxBytes` ends the stream with a `validation` error whose `isTooLarge` is true, without reading the
     * rest into memory. Both limits are checked when this is called (a bad one throws then); the rest, when the stream is read.
     */
    readSigned(
      url: string,
      options?: { maxBytes?: number; timeoutMs?: number },
    ): AsyncIterable<Uint8Array>;
    upload(input: FileUpload): Promise<HubspotFile>;
  };
}
