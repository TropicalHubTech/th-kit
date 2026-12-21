import type { DraftStorage, KeptDraft } from "./draft-store.ts";
import type { OutboxEntry, OutboxStorage } from "./outbox.ts";

/** The browser of a test, and the last reserve where nothing else keeps: a map, with nothing shared between two. */
export function memoryDraftStorage(): DraftStorage & { kept: Map<string, KeptDraft> } {
  const kept = new Map<string, KeptDraft>();
  return {
    kept,
    readAll: async () => [...kept.values()],
    write: async (draft) => void kept.set(draft.key, structuredClone(draft)),
    remove: async (key) => void kept.delete(key),
    clear: async () => kept.clear(),
  };
}

export function memoryOutboxStorage(): OutboxStorage & { kept: Map<string, OutboxEntry> } {
  const kept = new Map<string, OutboxEntry>();
  return {
    kept,
    readAll: async () => [...kept.values()],
    write: async (entry) => void kept.set(entry.id, structuredClone(entry)),
    remove: async (id) => void kept.delete(id),
    clear: async () => kept.clear(),
  };
}
