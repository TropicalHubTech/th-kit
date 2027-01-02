// The browser side of the access code, with no framework and no visuals: sending it, the wait after too many wrong ones, and
// going on to where the person was headed.
import {
  ACCESS_CODE_ERRORS,
  ACCESS_CODE_PATH,
  type AccessCodeError,
  type AccessCodeErrorCode,
  safeReturnPath,
} from "./access-code-protocol.ts";
import type { FetchLike } from "./auth-client.ts";
import { openFreshDocument } from "./fresh-document.ts";

export {
  ACCESS_CODE_ERRORS,
  ACCESS_CODE_PAGE,
  ACCESS_CODE_PATH,
  type AccessCodeError,
  type AccessCodeErrorCode,
  safeReturnPath,
} from "./access-code-protocol.ts";

export interface AccessCodeSnapshot {
  /** `entering`: the code was right and the new document is on its way. */
  status: "idle" | "sending" | "entering";
  /** Seconds until a code may be sent again, counting down; 0 when it may. */
  waitSeconds: number;
  /** `network`: the server was not reached. It stays until `clearError`, the next try or the end of the wait. */
  error: (Omit<AccessCodeError, "code"> & { code: AccessCodeErrorCode | "network" }) | null;
}

export interface AccessCodeClientOptions {
  /** The whole address the code is sent to (default `/auth/access-code`). */
  url?: string;
  /** Where to go, given the safe `next` of this page. Default `next` itself. */
  destination?: (next: string) => string;
  fetch?: FetchLike;
  /** Default `openFreshDocument`. */
  open?: (path: string) => void;
  now?: () => number;
  /** Runs `run` in one second. */
  schedule?: (run: () => void) => void;
}

export interface AccessCodeClient {
  /** The same object until something changes (safe for `useSyncExternalStore`). */
  getSnapshot(): AccessCodeSnapshot;
  subscribe(listener: () => void): () => void;
  /** True when the code was right. Nothing is sent while one is on its way, during a wait, or when `code` is blank. */
  submit(code: string): Promise<boolean>;
  /** For when what is typed changes. A wait stays. */
  clearError(): void;
}

export function createAccessCodeClient(options: AccessCodeClientOptions = {}): AccessCodeClient {
  const url = options.url ?? ACCESS_CODE_PATH;
  const send = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const open = options.open ?? openFreshDocument;
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? ((run: () => void) => void setTimeout(run, 1000));
  const listeners = new Set<() => void>();
  let snapshot: AccessCodeSnapshot = { status: "idle", waitSeconds: 0, error: null };

  function set(patch: Partial<AccessCodeSnapshot>): void {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }

  function countDown(until: number): void {
    schedule(() => {
      const waitSeconds = Math.max(0, Math.ceil((until - now()) / 1000));
      if (waitSeconds === 0) return set({ waitSeconds, error: null });
      set({ waitSeconds });
      countDown(until);
    });
  }

  function refused(error: NonNullable<AccessCodeSnapshot["error"]>): false {
    const waitSeconds = error.retryAfterSeconds ?? 0;
    set({ status: "idle", error, waitSeconds });
    if (waitSeconds > 0) countDown(now() + waitSeconds * 1000);
    return false;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async submit(typed) {
      const code = typed.trim();
      if (!code || snapshot.status !== "idle" || snapshot.waitSeconds > 0) return false;
      set({ status: "sending", error: null });
      let response: Response;
      try {
        response = await send(url, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        });
      } catch {
        const message = "Could not reach the server. Check the connection and try again.";
        return refused({ code: "network", message });
      }
      const data = (await response.json().catch(() => null)) as {
        ok?: unknown;
        error?: AccessCodeError;
      } | null;
      // Where the route is missing, an application that answers its page to every address says 200 too.
      if (!response.ok || data?.ok !== true) {
        const error = data?.error;
        return refused(
          error && Object.hasOwn(ACCESS_CODE_ERRORS, error.code)
            ? error
            : { code: "unavailable", message: ACCESS_CODE_ERRORS.unavailable.message },
        );
      }
      set({ status: "entering" });
      const search = typeof location === "undefined" ? "" : location.search;
      const next = safeReturnPath(new URLSearchParams(search).get("next"));
      open(safeReturnPath(options.destination?.(next) ?? next));
      return true;
    },
    clearError() {
      if (snapshot.waitSeconds === 0 && snapshot.error) set({ error: null });
    },
  };
}
