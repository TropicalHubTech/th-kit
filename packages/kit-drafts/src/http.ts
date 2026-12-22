import { type DraftAccount, DraftRefusedError } from "./draft-store.ts";
import type { OutboxRequest, SendResult } from "./outbox.ts";
import { type Draft, type DraftAddresses, parseDraft } from "./protocol.ts";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const asJson = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

/** What a route answers about this body, and would answer again: malformed, too big, not JSON, not a draft. */
const REFUSED_BODY = new Set([400, 413, 415, 422]);

/**
 * The account over HTTP, with the fetch of the app (its cookie, its origin). A failure of any kind throws: the draft stays in the
 * browser and goes next time, or after it changes when the route refused what it says (`DraftRefusedError`).
 */
export function httpDraftAccount(routes: DraftAddresses, fetcher: Fetch = fetch): DraftAccount {
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await fetcher(path, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
    });
    if (init.method === "PUT" && REFUSED_BODY.has(response.status))
      throw new DraftRefusedError(`drafts ${response.status}`);
    if (!response.ok && response.status !== 404) throw new Error(`drafts ${response.status}`);
    return response;
  };
  return {
    async list() {
      const response = await call(routes.list);
      const body = (await response.json()) as { drafts?: unknown[] };
      return (body.drafts ?? []).flatMap((item): Draft[] => {
        const parsed = parseDraft(item);
        return parsed.ok ? [parsed.value] : [];
      });
    },
    async put({ key, ...draft }) {
      const response = await call(routes.one(key), { method: "PUT", ...asJson(draft) });
      if (!response.ok) throw new Error("draft not kept");
      const parsed = parseDraft(((await response.json()) as { draft?: unknown }).draft);
      if (!parsed.ok) throw new Error("draft not kept");
      return parsed.value;
    },
    async remove(key) {
      await call(routes.one(key), { method: "DELETE" });
    },
  };
}

/** What a refusal of the server says: a code and the fields it names. */
export interface Refusal {
  code: string;
  fields: Record<string, string>;
}

/** Reads `{ error: { code, fields } }`, the body the routes of this kit refuse with. Anything else is `invalid_value`. */
export function readDraftRefusal(body: unknown): Refusal {
  const error = (body as { error?: { code?: unknown; fields?: unknown } } | null)?.error;
  const fields =
    typeof error?.fields === "object" && error.fields !== null
      ? (error.fields as Record<string, string>)
      : {};
  return {
    code: typeof error?.code === "string" ? error.code : "invalid_value",
    fields: { ...fields },
  };
}

/** A session to renew, an answer that took too long, too many requests at once (a queue that goes all together). */
const WAITS = new Set([401, 408, 429]);

/**
 * Sends a request of the queue again, as it was, with its `Idempotency-Key`. What the server cannot answer now (no connection, its own
 * failure, a session to renew, too many requests) waits; any other refusal goes back to the draft with the code and the fields the app's errors carry.
 */
export function httpSend(
  readRefusal: (body: unknown) => Refusal = readDraftRefusal,
  fetcher: Fetch = fetch,
): (request: OutboxRequest) => Promise<SendResult> {
  return async ({ method, path, body, idempotencyKey }) => {
    let response: Response;
    try {
      response = await fetcher(path, {
        method,
        cache: "no-store",
        credentials: "same-origin",
        ...asJson(body, idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      });
    } catch {
      return { outcome: "unreached" };
    }
    if (response.ok) return { outcome: "taken" };
    if (WAITS.has(response.status) || response.status >= 500) return { outcome: "unreached" };
    return { outcome: "refused", ...readRefusal(await response.json().catch(() => null)) };
  };
}
