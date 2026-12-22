// Keeps what people hear in Slack, once per message, with who may see it. A shared channel can arrive through two apps: the
// identity (channel and ts) is the same, so the lists of who may see it are joined instead of stored twice.
import type { DeliveredMessage } from "@tropicalhub/kit-slack";

export interface InboxEntry {
  text: string;
  visibleTo: Set<string>;
}

export function createInbox() {
  const entries = new Map<string, InboxEntry>();
  return {
    entries,
    async onMessage(message: DeliveredMessage): Promise<void> {
      if (message.change !== "created" || message.message === null) return;
      const key = `${message.identity.channelId}:${message.identity.ts}`;
      const entry = entries.get(key) ?? {
        text: message.message.text,
        visibleTo: new Set<string>(),
      };
      for (const connectionId of message.visibleTo) entry.visibleTo.add(connectionId);
      entries.set(key, entry);
    },
    /** What one connection may see: never an entry it is not in the list of. */
    forConnection(connectionId: string): string[] {
      return [...entries.values()]
        .filter((entry) => entry.visibleTo.has(connectionId))
        .map((entry) => entry.text);
    },
  };
}
