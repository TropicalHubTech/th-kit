// The browser side of the quick sign-in, with no framework and no visuals: who may be chosen, the search, and entering as somebody.
import type { ClientError, FetchLike } from "./auth-client.ts";
import { openFreshDocument } from "./fresh-document.ts";
import { AUTH_ERRORS, type ErrorBody, type SessionView } from "./protocol.ts";
import { QUICK_SIGN_IN_PATH, type QuickSignInPerson } from "./quick-sign-in-protocol.ts";

export type { QuickSignInPerson } from "./quick-sign-in-protocol.ts";

export interface QuickSignInSnapshot<Person extends QuickSignInPerson = QuickSignInPerson> {
  /** `off`: it does not exist here, so show nothing of it. */
  status: "loading" | "ready" | "off" | "failed";
  /** Who may be chosen, already narrowed by `query`. */
  people: readonly Person[];
  /** How many there are without the search. */
  total: number;
  query: string;
  /** Who is being entered as. It stays set until the new document opens. */
  enteringId: string | null;
  /** Why the list did not load (`accountId` null) or why nobody was signed in as that person. */
  error: (ClientError & { accountId: string | null }) | null;
}

export interface QuickSignInClientOptions<Person extends QuickSignInPerson = QuickSignInPerson> {
  /** Where to go after entering. */
  destination: string | (() => string);
  /** When the server already told you (server rendering). Null: it does not exist here. */
  initialPeople?: readonly Person[] | null;
  /** Where the auth routes are mounted (default `/auth`). */
  baseUrl?: string;
  /** The whole address, when the server declared a `path` of its own. */
  url?: string;
  fetch?: FetchLike;
  /** Default `openFreshDocument`. */
  open?: (path: string) => void;
}

export interface QuickSignInClient<Person extends QuickSignInPerson = QuickSignInPerson> {
  /** The same object until something changes (safe for `useSyncExternalStore`). */
  getSnapshot(): QuickSignInSnapshot<Person>;
  subscribe(listener: () => void): () => void;
  /** Reads who may be chosen. */
  load(): Promise<void>;
  /** Narrows the list by name or e-mail, ignoring case and accents. */
  search(query: string): void;
  /** Signs in as that person and opens a new document. A second click while entering does nothing. */
  enter(accountId: string): Promise<void>;
}

const plain = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

export function createQuickSignInClient<Person extends QuickSignInPerson = QuickSignInPerson>(
  options: QuickSignInClientOptions<Person>,
): QuickSignInClient<Person> {
  const url = options.url ?? `${options.baseUrl ?? "/auth"}${QUICK_SIGN_IN_PATH}`;
  const send = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const open = options.open ?? openFreshDocument;
  const listeners = new Set<() => void>();
  let everybody: readonly Person[] = options.initialPeople ?? [];
  let snapshot: QuickSignInSnapshot<Person> = {
    status:
      options.initialPeople === undefined ? "loading" : options.initialPeople ? "ready" : "off",
    people: everybody,
    total: everybody.length,
    query: "",
    enteringId: null,
    error: null,
  };

  function set(patch: Partial<QuickSignInSnapshot<Person>>): void {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }

  const matching = (query: string): readonly Person[] => {
    const words = plain(query).split(/\s+/).filter(Boolean);
    return words.length === 0
      ? everybody
      : everybody.filter(({ name, email }) => {
          const text = plain(`${name} ${email}`);
          return words.every((word) => text.includes(word));
        });
  };

  async function ask(
    init?: RequestInit,
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: ClientError }> {
    let response: Response;
    try {
      response = await send(url, { credentials: "same-origin", ...init });
    } catch {
      const message = "Could not reach the server. Check the connection and try again.";
      return { ok: false, error: { code: "network", message } };
    }
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data };
    const error = (data as Partial<ErrorBody> | null)?.error;
    if (error && Object.hasOwn(AUTH_ERRORS, error.code)) return { ok: false, error };
    const code = response.status === 404 ? "method_disabled" : "unavailable";
    return { ok: false, error: { code, message: AUTH_ERRORS[code].message } };
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      set({ status: "loading", error: null });
      const answer = await ask();
      if (!answer.ok) {
        if (answer.error.code === "method_disabled") set({ status: "off" });
        else set({ status: "failed", error: { ...answer.error, accountId: null } });
        return;
      }
      const { people } = (answer.data ?? {}) as { people?: Person[] };
      // Where the route is missing, an application that answers its page to every address says 200 too.
      if (!Array.isArray(people)) return set({ status: "off" });
      everybody = people;
      set({ status: "ready", people: matching(snapshot.query), total: everybody.length });
    },
    search: (query) => set({ query, people: matching(query) }),
    async enter(accountId) {
      if (snapshot.enteringId !== null) return;
      set({ enteringId: accountId, error: null });
      const answer = await ask({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      if (!answer.ok) return set({ enteringId: null, error: { ...answer.error, accountId } });
      if (typeof (answer.data as Partial<SessionView> | null)?.account?.id !== "string") {
        const { message } = AUTH_ERRORS.unavailable;
        return set({ enteringId: null, error: { code: "unavailable", message, accountId } });
      }
      const { destination } = options;
      open(typeof destination === "string" ? destination : destination());
    },
  };
}
