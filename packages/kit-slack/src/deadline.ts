// The deadline at the boundary: whatever the project provides answers within it, so nothing the kit holds waits for good on code
// it does not own. Applied once, where `createSlack` and `listen` receive the project's objects and functions.
import { AsyncLocalStorage } from "node:async_hooks";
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
      hint: "The project did not answer in time (or the client was stopped): what it was asked may or may not have happened.",
    });
  }
}

/** The end of the listening run a call belongs to: what the run starts carries it, what the project calls through the API does not. */
export const runOf = new AsyncLocalStorage<AbortSignal | undefined>();

/** Runs work outside any run: what the project's own code calls from there is a public call, and a refresh is nobody's to abandon. */
export const outside = <T>(work: () => T): T => runOf.run(undefined, work);

/**
 * Waits for work, but not longer than `ms`: a call that never answers has failed. Real time, never the injected clock. A call that
 * throws at once (not asynchronously) is a failure as well, never an exception that escapes, and what comes after the deadline is
 * swallowed. `kind` is `unknown_outcome` when what was asked must not be taken as undone (a write). `stop` is the end of the run:
 * what is waiting for work fails at once and its timer goes (the work is abandoned, its late answer swallowed), and after it work
 * is not started: a stopped listener leaves no timer and starts no call of the project.
 */
export function within<T>(
  work: Promise<T> | (() => Promise<T> | T),
  ms: number,
  label: string,
  kind: SlackErrorKind = "unavailable",
  stop?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const started = stop?.aborted
      ? null
      : typeof work === "function"
        ? Promise.resolve().then(() => outside(work))
        : work;
    const late = started?.then(
      () => true,
      () => false,
    );
    const fail = () => reject(new DeadlineError(label, kind, late ?? Promise.resolve(false)));
    if (started === null) return fail();
    const timer = setTimeout(fail, ms);
    const onStop = () => {
      clearTimeout(timer);
      fail();
    };
    // The listener on `stop` goes when the work ends: one signal does not hold one listener per call.
    stop?.addEventListener("abort", onStop, { once: true });
    started.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", onStop);
    });
  });
}

/** Why a callback of the project did not take what it was told, for the log. */
export const callbackFailure = (error: unknown, stop: AbortSignal): "stopped" | "late" | "threw" =>
  stop.aborted ? "stopped" : error instanceof DeadlineError ? "late" : "threw";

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
  stop?: (method: string) => AbortSignal | undefined,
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
          stop?.(name),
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
