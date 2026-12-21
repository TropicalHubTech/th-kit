// The deadline at the boundary: whatever the project provides answers within it, so nothing the kit holds waits for good on code
// it does not own. Applied once, where `createSlack` and `listen` receive the project's objects and functions.
import { SlackError, type SlackErrorKind } from "./errors.ts";
import type { DedupeStore } from "./listener.ts";
import type { ConnectionStore, DeliveryJournal, OAuthStateStore } from "./types.ts";

/** What a call that ran out of time says: `late` settles when the call finally ends (true: it worked), so a write can be undone. */
export class DeadlineError extends SlackError {
  constructor(
    operation: string,
    kind: SlackErrorKind,
    readonly late: Promise<boolean>,
  ) {
    super({
      kind,
      operation,
      hint: "The project did not answer in time: what it was asked may or may not have happened.",
    });
  }
}

/**
 * Waits for work, but not longer than `ms`: a call that never answers has failed. Real time, never the injected clock. A call that
 * throws at once (not asynchronously) is a failure as well, never an exception that escapes, and what comes after the deadline is
 * swallowed. `kind` is `unknown_outcome` when what was asked must not be taken as undone (a write). `stop` ends the deadline (its
 * timer goes), not the work: a stopped listener leaves no timer behind, and what still runs is not failed after the stop.
 */
export function within<T>(
  work: Promise<T> | (() => Promise<T> | T),
  ms: number,
  label: string,
  kind: SlackErrorKind = "unavailable",
  stop?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const started = typeof work === "function" ? Promise.resolve().then(work) : work;
    const timer = setTimeout(
      () =>
        reject(
          new DeadlineError(
            label,
            kind,
            started.then(
              () => true,
              () => false,
            ),
          ),
        ),
      ms,
    );
    // The listener on `stop` goes when the work ends: one signal does not hold one listener per call.
    const onStop = () => clearTimeout(timer);
    if (stop?.aborted) onStop();
    else stop?.addEventListener("abort", onStop, { once: true });
    started.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", onStop);
    });
  });
}

export type Access = "read" | "write";

/**
 * The project's object with every method of its interface answering within `ms`. A read that is late is `unavailable`; a write that
 * is late is `unknown_outcome` and is never repeated blindly. `methods` names EVERY method of the interface, so a method added to it
 * does not compile until it is classified here.
 */
export function bounded<T extends object>(
  target: T,
  methods: Record<keyof T & string, Access>,
  ms: number,
  label: string,
): T {
  const call = target as Record<string, (...args: unknown[]) => Promise<unknown>>;
  return Object.fromEntries(
    Object.entries<Access>(methods).map(([name, access]) => [
      name,
      (...args: unknown[]) =>
        within(
          () => (call[name] as (...args: unknown[]) => Promise<unknown>)(...args),
          ms,
          `${label}.${name}`,
          access === "write" ? "unknown_outcome" : "unavailable",
        ),
    ]),
  ) as T;
}

export const STORE_METHODS = {
  get: "read",
  listByTeam: "read",
  listByOwner: "read",
  put: "write",
  remove: "write",
  loadCredentials: "read",
  saveCredentials: "write",
} satisfies Record<keyof ConnectionStore, Access>;

export const JOURNAL_METHODS = {
  record: "write",
  settle: "write",
  renew: "write",
  claimExpired: "write",
  release: "write",
  lastFrame: "read",
  saveLastFrame: "write",
} satisfies Record<keyof DeliveryJournal, Access>;

export const STATES_METHODS = { put: "write", take: "write" } satisfies Record<
  keyof OAuthStateStore,
  Access
>;

export const DEDUPE_METHODS = { claim: "write", release: "write" } satisfies Record<
  keyof DedupeStore,
  Access
>;
