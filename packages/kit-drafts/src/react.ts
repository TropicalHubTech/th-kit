"use client";
// Thin hooks over the runtime: the state lives in the store and the queue, React only subscribes. No visual component: how a draft, the
// sign of where it is kept and the queue look is the app's.
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { draftKeyOf } from "./draft-key.ts";
import type { DraftConflict, DraftDeclaration } from "./declaration.ts";
import type { DraftRefusal, DraftState, KeptDraft } from "./draft-store.ts";
import { type FieldValues, isSameValue, keptValues, restoredValues } from "./fields.ts";
import {
  createKeptText,
  joinedText,
  type KeptTextState,
  type TextChange,
  type TextSend,
} from "./kept-text.ts";
import { type OutboxEntry, type OutboxRequest, SendUnreachedError } from "./outbox.ts";
import { isEmptyDraft, reconcile } from "./reconcile.ts";
import type { DraftsRuntime, OutboxOutcome } from "./runtime.ts";

export type { DraftConflict, DraftDeclaration, TextChange, TextSend };

const DraftsContext = createContext<DraftsRuntime | null>(null);

/** The drafts of the person, for every form below it. Null where nothing is kept (the sign in page): the hooks then do nothing. */
export const DraftsProvider = (props: {
  runtime: DraftsRuntime | null;
  children?: ReactNode;
}): ReactElement => createElement(DraftsContext.Provider, { value: props.runtime }, props.children);

export const useDrafts = (): DraftsRuntime | null => useContext(DraftsContext);

const never = () => () => undefined;

export interface DraftHandlers<Values> {
  /** A draft arrived after the form was drawn (the browser was slow to answer, another browser wrote it) and nothing was typed here yet. */
  arrive: (values: Values) => void;
  isUntouched: () => boolean;
  /** The send that waited was refused: the form shows it on its fields. */
  refused: (refusal: DraftRefusal) => void;
  /** The send that waited was taken. */
  taken: () => void;
}

const NO_CONFLICTS: readonly DraftConflict[] = [];

const describeValue = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

/**
 * Ties a form to the drafts of the person: what it starts with, what it keeps while it is typed, and what happens to a send that waits
 * for the connection. Without a declaration, or outside a provider, it does nothing.
 */
export function useFormDraft<Values extends object>(
  declaration: DraftDeclaration<Values> | undefined,
  initialValues: Values,
  handlers: DraftHandlers<Values>,
) {
  const runtime = useDrafts();
  const key = declaration
    ? draftKeyOf({
        form: declaration.form,
        subjectId: declaration.subjectId,
        ...(declaration.part !== undefined && { part: declaration.part }),
      })
    : null;
  const exclude = declaration?.exclude ?? [];
  const isEdit = declaration?.isEdit ?? false;
  const latest = useRef({ declaration, initialValues, handlers });
  useEffect(() => {
    latest.current = { declaration, initialValues, handlers };
  });

  const store = runtime?.store ?? null;
  const kept = useSyncExternalStore(
    (listener) => store?.subscribe(listener) ?? never(),
    () => (store && key ? store.read(key) : null),
    () => null,
  );
  const state = useSyncExternalStore<DraftState | null>(
    (listener) => store?.subscribe(listener) ?? never(),
    () => (store && key ? store.state(key) : null),
    () => null,
  );
  const outbox = runtime?.outbox ?? null;
  const isWaiting = useSyncExternalStore(
    (listener) => outbox?.subscribe(listener) ?? never(),
    () => (outbox && key ? outbox.isWaiting(key) : false),
    () => false,
  );

  /** The form as the draft leaves it, and what the person must choose. */
  const restore = (draft: KeptDraft, start: Values) => {
    const current = keptValues(start, exclude);
    if (!isEdit)
      return { values: restoredValues(start, draft.values, exclude), conflicts: [] as string[] };
    if (isEmptyDraft(draft.values, current)) return null;
    const merged = reconcile(draft.base ?? current, draft.values, current);
    return { values: restoredValues(start, merged.values, exclude), conflicts: merged.conflicts };
  };
  const conflictsOf = (
    fields: readonly string[],
    draft: KeptDraft,
    start: Values,
    words: DraftDeclaration<Values> | undefined,
  ): DraftConflict[] => {
    const show = (field: string, value: unknown) =>
      words?.describe?.(field as keyof Values & string, value) ?? describeValue(value);
    return fields.map((field) => ({
      field,
      label: words?.fieldLabels?.[field as keyof Values & string] ?? field,
      own: show(field, draft.values[field]),
      current: show(field, (start as FieldValues)[field]),
    }));
  };

  const [start] = useState(() => {
    const draft = store && key ? store.read(key) : null;
    const restored = draft && restore(draft, initialValues);
    return {
      values: restored?.values ?? initialValues,
      recoveredAt: restored ? (draft?.savedAt ?? null) : null,
      conflicts:
        restored && draft
          ? conflictsOf(restored.conflicts, draft, initialValues, declaration)
          : NO_CONFLICTS,
      base: draft?.base ?? null,
      savedAt: draft?.savedAt ?? null,
    };
  });
  const [recoveredAt, setRecoveredAt] = useState<string | null>(start.recoveredAt);
  const [conflicts, setConflicts] = useState<readonly DraftConflict[]>(start.conflicts);
  /** The record as it was when the writing started, while there is something left to choose. */
  const base = useRef<FieldValues | null>(start.base);
  /** The last version this form wrote or took: what differs came from elsewhere. */
  const known = useRef<string | null>(start.savedAt);
  /** Sent and not answered yet: what the form shows meanwhile (empty, closed) is not a draft. */
  const isHeld = useRef(false);

  // A draft that got here after the form was drawn: read from this browser late, or from the account.
  const arrive = useEffectEvent((draft: KeptDraft) => {
    if (draft.savedAt === known.current || isHeld.current) return;
    known.current = draft.savedAt;
    if (!handlers.isUntouched()) return;
    const restored = restore(draft, initialValues);
    if (!restored) return;
    base.current = draft.base;
    setRecoveredAt(draft.savedAt);
    setConflicts(conflictsOf(restored.conflicts, draft, initialValues, declaration));
    handlers.arrive(restored.values);
  });
  useEffect(() => {
    if (!store || !key) return;
    const look = () => {
      const draft = store.read(key);
      if (draft) arrive(draft);
    };
    look();
    return store.subscribe(look);
  }, [store, key]);

  // The refusal of a send that waited, once.
  useEffect(() => {
    if (!kept?.refusal || !store || !key) return;
    const refusal = store.takeRefusal(key);
    if (refusal) latest.current.handlers.refused(refusal);
  }, [kept, store, key]);

  useEffect(() => {
    if (!runtime || !key) return;
    runtime.pullSoon();
    return runtime.onOutcome((outcome) => {
      if (outcome.kind === "taken" && outcome.entry.draftKey === key)
        latest.current.handlers.taken();
    });
  }, [runtime, key]);

  const values = (from: Values) => keptValues(from, exclude);
  /** Taken by the server, or given up: gone from here and from the account. */
  const forget = () => {
    isHeld.current = false;
    setRecoveredAt(null);
    setConflicts(NO_CONFLICTS);
    base.current = null;
    if (store && key) store.remove(key);
    if (runtime && key) void runtime.outbox.discard(key);
  };
  /** Did not reach the server: it goes by itself when the connection is back. */
  const queue = async (sent: Values, requests: OutboxRequest[]) => {
    isHeld.current = false;
    if (!runtime || !key || !latest.current.declaration) return false;
    store?.keep(
      key,
      values(sent),
      isEdit ? (base.current ?? values(latest.current.initialValues)) : null,
    );
    await store?.flush();
    await runtime.queue({
      draftKey: key,
      label: latest.current.declaration.label(sent),
      requests,
      keepsDraft: isEdit,
    });
    return true;
  };

  return {
    key,
    isOn: key !== null && runtime !== null,
    /** What the form starts with: the draft, when there is one. */
    starting: start.values,
    /** When the draft that came back was written, while the form says it came back. */
    recoveredAt,
    /** Where it is kept now: `saving`, `device` or `account`. Null while there is no draft. */
    state,
    /** A send of this form waits for the connection. */
    isWaiting,
    conflicts,
    /** Typed: kept after a short pause. Back to how it started, there is nothing to keep. */
    keep(next: Values) {
      if (!store || !key || isHeld.current) return;
      const typed = values(next);
      const starting = values(latest.current.initialValues);
      if (isSameValue(typed, starting) && conflicts.length === 0) {
        if (store.read(key)) store.remove(key);
        return;
      }
      // The record as it was when the writing started: what somebody else changes after it is theirs.
      if (isEdit && base.current === null) base.current = starting;
      // The store tells of this write before `known` has its version: it is not a draft from elsewhere.
      isHeld.current = true;
      store.keep(key, typed, isEdit ? base.current : null);
      isHeld.current = false;
      known.current = store.read(key)?.savedAt ?? known.current;
    },
    /** The person chose, for one field, the draft or the record. Answers the value to put in the field. */
    choose(field: string, choice: "own" | "current"): unknown {
      const left = conflicts.filter((conflict) => conflict.field !== field);
      setConflicts(left);
      // Nothing left to choose: from now on the record as it is now is what the draft is compared with.
      if (left.length === 0) base.current = values(latest.current.initialValues);
      return choice === "current"
        ? (latest.current.initialValues as FieldValues)[field]
        : (kept?.values[field] ?? undefined);
    },
    /** Says no more that it came back: the person already saw it. */
    acknowledge: () => setRecoveredAt(null),
    /** A send is on its way: what the form shows meanwhile (empty, closed) is not kept as a draft. */
    hold: () => {
      isHeld.current = true;
    },
    release: () => {
      isHeld.current = false;
    },
    forget,
    queue,
    /**
     * Runs the send of the form. Taken: the draft is gone. `send` threw `SendUnreachedError`: the requests that did not go are queued,
     * the form stays as it is and this answers `waiting`. Anything else `send` throws is the refusal, which goes on to the form after
     * the draft is back to being kept.
     */
    async submit(sent: Values, send: () => Promise<void>): Promise<"taken" | "waiting"> {
      isHeld.current = true;
      try {
        await send();
        forget();
        return "taken";
      } catch (error) {
        if (
          error instanceof SendUnreachedError &&
          error.requests.length > 0 &&
          (await queue(sent, error.requests))
        )
          return "waiting";
        isHeld.current = false;
        throw error;
      }
    },
    /** Changed after it was queued: what waits is no longer what the person means. */
    cancelWaiting() {
      if (runtime && key && isWaiting) void runtime.outbox.discard(key);
    },
  };
}

export type FormDraft<Values extends object = object> = ReturnType<typeof useFormDraft<Values>>;

/**
 * One draft by key, for a text that keeps its own (a description, the comments of a record): what is kept, where, and whether a send of
 * it waits for the connection.
 */
export function useKeptDraft(key: string) {
  const runtime = useDrafts();
  const store = runtime?.store ?? null;
  const outbox = runtime?.outbox ?? null;
  const subscribeStore = (listener: () => void) => store?.subscribe(listener) ?? never();
  const subscribeOutbox = (listener: () => void) => outbox?.subscribe(listener) ?? never();
  const kept = useSyncExternalStore<KeptDraft | null>(
    subscribeStore,
    () => store?.read(key) ?? null,
    () => null,
  );
  const state = useSyncExternalStore<DraftState | null>(
    subscribeStore,
    () => store?.state(key) ?? null,
    () => null,
  );
  const isWaiting = useSyncExternalStore(
    subscribeOutbox,
    () => outbox?.isWaiting(key) ?? false,
    () => false,
  );
  const isLoaded = useSyncExternalStore(
    subscribeStore,
    () => store?.isLoaded() ?? false,
    () => false,
  );
  return { runtime, kept, state, isWaiting, isLoaded };
}

/**
 * A free text that keeps its own draft and is sent (a comment, a message, a reply), with what goes with it (the files, by what names
 * them). It may be typed and sent while the browser is still saying what it had kept: nothing is written over the older draft, what
 * was typed goes after it, and a send asked meanwhile goes by itself, once, only when there was no older draft. `empty` is the box with
 * nothing in it; `send` gets what was in the box (which is empty by then, and gets it back if `send` throws) and the runtime.
 */
export function useKeptText<Values extends { text: string }>(
  key: string,
  empty: Values,
  send: TextSend<Values>,
) {
  const draft = useKeptDraft(key);
  const { runtime } = draft;
  // One for each key: what was typed under one never shows up under another.
  const [boxes] = useState(() => new Map<string, KeptTextState<Values>>());
  const box = boxes.get(key) ?? createKeptText(key, { runtime, empty, send });
  boxes.set(key, box);
  useEffect(() => box.bind({ runtime, empty, send }));
  useEffect(() => box.show(), [box, runtime]);
  const typed = useSyncExternalStore(box.subscribe, box.typed, () => null);
  return {
    ...draft,
    /** What the box draws. */
    values: joinedText(empty, draft.isLoaded ? draft.kept?.values : undefined, typed),
    /** Typed, attached or taken out. */
    change: box.change,
    /** True when it went. False when there was nothing to send, or it waits for the person to read it joined with an older draft. */
    send: box.send,
  };
}

/** While this form is on screen saying that its send waits, the notice of the queue leaves that one out. */
export function useShowsWaiting(draftKey: string | null | undefined, isShown: boolean): void {
  const runtime = useDrafts();
  useEffect(() => {
    if (!runtime || !draftKey || !isShown) return;
    return runtime.showWaiting(draftKey);
  }, [runtime, draftKey, isShown]);
}

const NOTHING: readonly OutboxEntry[] = [];
const NONE_SHOWN: ReadonlySet<string> = new Set();

/** The queue, live, for the notice that says what waits for the connection. `onScreen` are the keys an open form already says. */
export function useOutbox() {
  const runtime = useDrafts();
  const outbox = runtime?.outbox ?? null;
  const entries = useSyncExternalStore(
    (listener) => outbox?.subscribe(listener) ?? never(),
    () => outbox?.entries() ?? NOTHING,
    () => NOTHING,
  );
  const sendingId = useSyncExternalStore(
    (listener) => outbox?.subscribe(listener) ?? never(),
    () => outbox?.sendingId() ?? null,
    () => null,
  );
  const onScreen = useSyncExternalStore(
    (listener) => runtime?.onScreenChange(listener) ?? never(),
    () => runtime?.waitingOnScreen() ?? NONE_SHOWN,
    () => NONE_SHOWN,
  );
  return { runtime, entries, sendingId, onScreen };
}

/** Hears what came of each send that waited (taken, or refused with its fields), for a toast. */
export function useOutboxOutcomes(listener: (outcome: OutboxOutcome) => void): void {
  const runtime = useDrafts();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => runtime?.onOutcome((outcome) => latest.current(outcome)), [runtime]);
}
