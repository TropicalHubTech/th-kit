import { checkSaveVersion, summaryOf, type ChatConversation, type ChatStore } from "./store.ts";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** In-memory store for tests and development: same rules as Postgres, single process, lost on restart. */
export function createMemoryChatStore(): ChatStore {
  const conversations = new Map<string, Map<string, ChatConversation>>();
  const byRef = new Map<string, { conversationId: string; turnId: string }>();
  const keyOfRef = (ownerId: string, reference: string) => `${ownerId}\u0000${reference}`;

  const assertConversation = (conversation: ChatConversation): void => {
    if (typeof conversation.id !== "string" || conversation.id.trim() === "")
      throw new TypeError("chat store: conversation.id must not be empty");
    if (typeof conversation.ownerId !== "string" || conversation.ownerId.trim() === "")
      throw new TypeError("chat store: conversation.ownerId must not be empty");
    if (typeof conversation.channel !== "string" || conversation.channel.trim() === "")
      throw new TypeError("chat store: conversation.channel must not be empty");
    if (
      conversation.channelRef !== null &&
      (typeof conversation.channelRef !== "string" || conversation.channelRef.trim() === "")
    )
      throw new TypeError("chat store: conversation.channelRef must be null or a non-empty text");
    if (!Number.isInteger(conversation.version) || conversation.version < 1)
      throw new TypeError("chat store: conversation.version must be a whole number, 1 or more");
    const refs = new Set<string>();
    for (const turn of conversation.turns) {
      if (refs.has(turn.reference))
        throw new TypeError(
          `chat store: conversation "${conversation.id}" repeats turn reference "${turn.reference}"`,
        );
      refs.add(turn.reference);
    }
  };

  const own = (ownerId: string) => {
    let list = conversations.get(ownerId);
    if (!list) {
      list = new Map();
      conversations.set(ownerId, list);
    }
    return list;
  };

  const findChannelOwner = (ownerId: string, channel: string, channelRef: string) => {
    for (const conversation of conversations.get(ownerId)?.values() ?? [])
      if (conversation.channel === channel && conversation.channelRef === channelRef)
        return conversation.id;
    return null;
  };

  const store: ChatStore = {
    async create(conversation) {
      assertConversation(conversation);
      const list = own(conversation.ownerId);
      if (list.has(conversation.id))
        throw new Error(`chat store: conversation "${conversation.id}" already exists`);
      if (
        conversation.channelRef !== null &&
        findChannelOwner(conversation.ownerId, conversation.channel, conversation.channelRef) !==
          null
      )
        throw new Error(
          `chat store: channel "${conversation.channel}:${conversation.channelRef}" already has a conversation for this owner`,
        );
      for (const turn of conversation.turns) {
        const ref = keyOfRef(conversation.ownerId, turn.reference);
        if (byRef.has(ref))
          throw new Error(`chat store: reference "${turn.reference}" is already used`);
        byRef.set(ref, { conversationId: conversation.id, turnId: turn.id });
      }
      list.set(conversation.id, structuredClone(conversation));
    },

    async get(ownerId, id) {
      const found = conversations.get(ownerId)?.get(id);
      return found ? structuredClone(found) : null;
    },

    async save(conversation, expectedVersion) {
      assertConversation(conversation);
      checkSaveVersion(conversation, expectedVersion);
      const list = conversations.get(conversation.ownerId);
      const current = list?.get(conversation.id);
      if (!list || !current || current.version !== expectedVersion) return false;
      const channelOwner =
        conversation.channelRef === null
          ? null
          : findChannelOwner(conversation.ownerId, conversation.channel, conversation.channelRef);
      if (
        conversation.channelRef !== null &&
        channelOwner !== null &&
        channelOwner !== conversation.id
      )
        throw new Error(
          `chat store: channel "${conversation.channel}:${conversation.channelRef}" already has a conversation for this owner`,
        );
      const currentRefs = new Set(current.turns.map((turn) => turn.id));
      for (const turn of conversation.turns) {
        if (currentRefs.has(turn.id)) continue;
        const key = keyOfRef(conversation.ownerId, turn.reference);
        const existing = byRef.get(key);
        if (existing && existing.conversationId !== conversation.id)
          throw new Error(`chat store: reference "${turn.reference}" is already used`);
        byRef.set(key, { conversationId: conversation.id, turnId: turn.id });
      }
      list.set(conversation.id, structuredClone(conversation));
      return true;
    },

    async list(ownerId, options = {}) {
      const limit = options.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
        throw new TypeError(`chat store: limit must be a whole number from 1 to ${MAX_LIMIT}`);
      return [...(conversations.get(ownerId)?.values() ?? [])]
        .toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .slice(0, limit)
        .map(summaryOf);
    },

    async findByChannel(ownerId, channel, channelRef) {
      return findChannelOwner(ownerId, channel, channelRef);
    },

    async findByReference(ownerId, reference) {
      const found = byRef.get(keyOfRef(ownerId, reference));
      if (!found) return null;
      const conversation = conversations.get(ownerId)?.get(found.conversationId);
      const turn = conversation?.turns.find((entry) => entry.id === found.turnId);
      return turn ? { conversationId: found.conversationId, turn: structuredClone(turn) } : null;
    },

    async remove(ownerId, id) {
      const list = conversations.get(ownerId);
      const found = list?.get(id);
      if (!list || !found) return false;
      for (const turn of found.turns) byRef.delete(keyOfRef(ownerId, turn.reference));
      list.delete(id);
      return true;
    },
  };
  return store;
}
