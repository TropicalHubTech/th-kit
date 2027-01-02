// A free text that may be typed, and sent, while the browser is still saying what it had kept: until it does, what is typed is held
// apart, so that neither the older draft nor the new words are lost. Framework-free: `/react` only subscribes.
import type { DraftStore } from "./draft-store.ts";
import { type FieldValues, isSameValue, keptValues, restoredValues } from "./fields.ts";
import type { DraftsRuntime } from "./runtime.ts";

/** Sends what was in the box, through the runtime of the drafts (its queue) or the app's own API. */
export type TextSend<Values> = (values: Values, runtime: DraftsRuntime) => void | Promise<void>;

/** The fields that change, or how to get them from what is there now (a file that finished uploading). */
export type TextChange<Values> = Partial<Values> | ((values: Values) => Partial<Values>);

interface Binding<Values> {
  runtime: DraftsRuntime | null;
  empty: Values;
  send: TextSend<Values>;
}

/** What was typed goes after what was kept: `text` on a new paragraph, a list with both, any other field as chosen now. */
export function joinedText<Values extends { text: string }>(
  empty: Values,
  older: FieldValues | undefined,
  typed: Values | null,
): Values {
  const joined = restoredValues(empty, older ?? {}) as FieldValues;
  for (const [field, value] of Object.entries(typed ?? {})) {
    if (isSameValue(value, (empty as FieldValues)[field])) continue;
    const before = joined[field];
    if (Array.isArray(before) && Array.isArray(value))
      joined[field] = [
        ...before,
        ...value.filter((item) => !before.some((one) => isSameValue(one, item))),
      ];
    else if (field === "text" && before !== value && before !== empty.text)
      joined[field] = `${String(before)}\n\n${String(value)}`;
    else joined[field] = value;
  }
  return joined as Values;
}

const isSendable = (values: object): boolean =>
  Object.entries(values).some(([field, value]) =>
    field === "text" ? String(value).trim() !== "" : Array.isArray(value) && value.length > 0,
  );

export function createKeptText<Values extends { text: string }>(
  key: string,
  first: Binding<Values>,
) {
  let bound = first;
  /** Typed before the browser answered. Never in the store until then: it would take the place of the older draft. */
  let typed: Values | null = null;
  /** A send asked before the browser answered. */
  let asked: {
    promise: Promise<boolean>;
    answer: (sent: boolean | Promise<boolean>) => void;
  } | null = null;
  let isShown = false;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };

  /** The runtime, once the browser has answered what it had kept. */
  const ready = () => (bound.runtime?.store.isLoaded() ? bound.runtime : null);
  const values = (): Values => joinedText(bound.empty, ready()?.store.read(key)?.values, typed);
  const write = (store: DraftStore, next: Values) => {
    const kept = keptValues(next);
    if (isSameValue(kept, keptValues(bound.empty))) store.remove(key);
    else store.keep(key, kept, null);
  };
  const unask = () => {
    asked?.answer(false);
    asked = null;
  };

  const deliver = async (runtime: DraftsRuntime, sent: Values): Promise<boolean> => {
    if (!isSendable(sent)) return false;
    // Leaves the box before it goes: a second press finds nothing to send.
    write(runtime.store, bound.empty);
    try {
      await bound.send(sent, runtime);
    } catch (error) {
      write(runtime.store, joinedText(bound.empty, keptValues(sent), values()));
      throw error;
    }
    return true;
  };

  /** The browser answered: what was held joins what it had, and a send asked meanwhile is decided. */
  const settle = () => {
    const runtime = ready();
    if (!runtime || (!typed && !asked)) return;
    const next = values();
    // Only what the person was looking at goes by itself: joined with an older draft, they read it first.
    const isSeen = isSameValue(next, typed ?? bound.empty);
    const held = typed;
    const pending = asked;
    // Cleared first: writing tells the subscribers of the store, and this is one of them.
    typed = null;
    asked = null;
    if (held) write(runtime.store, next);
    emit();
    pending?.answer(isSeen && deliver(runtime, next));
  };

  return {
    bind(next: Binding<Values>): void {
      bound = next;
    },
    typed: (): Values | null => typed,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change(change: TextChange<Values>): void {
      settle();
      const before = values();
      const next = { ...before, ...(typeof change === "function" ? change(before) : change) };
      if (isSameValue(next, before)) return;
      // Changed after asking: what would go is no longer what was asked.
      unask();
      const runtime = ready();
      if (runtime) write(runtime.store, next);
      else {
        typed = next;
        emit();
      }
    },
    send(): Promise<boolean> {
      settle();
      const runtime = ready();
      if (runtime) return deliver(runtime, values());
      if (!asked) {
        let answer!: (sent: boolean | Promise<boolean>) => void;
        const promise = new Promise<boolean>((resolve) => (answer = resolve));
        asked = { promise, answer };
      }
      return asked.promise;
    },
    /** The box is on screen, until the function this returns is called. */
    show(): () => void {
      const store = bound.runtime?.store;
      isShown = true;
      const stop = store?.subscribe(settle);
      settle();
      return () => {
        isShown = false;
        stop?.();
        // Left before the browser answered: kept once it does. Nothing goes out from a screen that was left.
        if (!store || store.isLoaded()) return;
        void store.load().then(() => {
          if (isShown) return;
          unask();
          settle();
        });
      };
    },
  };
}

export type KeptTextState<Values extends { text: string }> = ReturnType<
  typeof createKeptText<Values>
>;
