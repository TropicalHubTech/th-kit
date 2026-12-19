/**
 * Writes the audit record into a property of a HubSpot object.
 *
 * The append is **read, merge, write**, and the server does it, not the
 * screen: the screen only sends the batch of events. So the re-read happens as
 * close as possible to the write, and two tabs of the same object (or two
 * users) do not trample each other inside this process, because the batches of
 * one object enter a queue, one at a time.
 *
 * Honest limit: HubSpot has no conditional write. The window between reading
 * and writing is two round trips (hundreds of milliseconds, more if it is
 * slow), and two processes (staging and production writing to the same portal,
 * or the old slot still draining during a rolling deploy) can step on each
 * other in it: whoever loses the race receives `ok` and its batch vanishes
 * from the record, without notice. The record is never corrupted, and an event
 * lost like this shows up later as "N eventos não chegaram" (the order number
 * of each event reveals the hole). The order number also keeps the resend of a
 * batch from duplicating lines.
 *
 * It never writes any property other than the audit one (never "changed
 * by/at": auditing is not an edit of the object by the user).
 */
import { appendAuditBatch, type AuditNearLimitInfo, type AuditPruneInfo } from "./append.ts";
import { decodeAuditValue, isCompressedAuditValue } from "./codec.ts";
import { normalizeAuditBatch } from "./batch.ts";
import { createAuditError, type AuditError } from "./errors.ts";
import type { HubspotRequest, HubspotRequestOptions } from "./hubspot-client.ts";
import { DEFAULT_FORMAT_PROFILE, type AuditFormatProfile } from "./profile.ts";

/** Deadline of each HubSpot call of the appender, in ms: slow must not hold the queue of the object. */
export const AUDIT_HUBSPOT_TIMEOUT_MS = 15_000;

/** Batches waiting their turn per object; above it the sender is told to wait. */
export const MAX_PENDING_PER_OBJECT = 20;

/** The user name is a comfort: it must not hold the object's slots. */
export const AUDIT_NAME_TIMEOUT_MS = 2_000;

const OBJECT_ID = /^\d{1,20}$/;

const REQUEST_OPTIONS: Readonly<HubspotRequestOptions> = Object.freeze({
  timeoutMs: AUDIT_HUBSPOT_TIMEOUT_MS,
  // Waiting minutes for a 429 would hold the queue; the sender repeats later.
  retryOn429: false,
});

/** Outcome of one `append` call. */
export type AuditAppendResult = {
  /** Events written by this call; `0` on a duplicate. */
  stored: number;
  /** `true` when every event was already in the record (a resend). */
  duplicate: boolean;
  /** `true` when old lines had to be cut to fit the budget. */
  pruned?: boolean;
  /** `true` when the value was written gzip-compressed. */
  compressed?: boolean;
  /** Characters of the value written. */
  size?: number;
};

/** Observation hooks of the appender; they receive sizes only, never event text. */
export type AuditObjectHooks = {
  /** Called when the record was pruned to fit. Observation only: errors are swallowed. Default: none. */
  onPrune?: (info: AuditPruneInfo & { objectId: string }) => void;
  /** Called when the record passes 80% of the budget. Observation only: errors are swallowed. Default: none. */
  onNearLimit?: (info: AuditNearLimitInfo & { objectId: string }) => void;
};

/** Configuration of `createHubspotAuditAppender`. */
export type HubspotAuditAppenderConfig = AuditObjectHooks & {
  /** Request function of `createHubspotClient`. Required. */
  request: HubspotRequest;
  /** HubSpot object type of the path (`deals`, `contacts`, ...). Default: `deals`. */
  objectType?: string;
  /** Property that holds the record; the only one this appender writes. Default: `auditoria`. */
  property?: string;
  /** Record format. Default: `DEFAULT_FORMAT_PROFILE`. */
  profile?: AuditFormatProfile;
  /** Clock in ms, to stamp events and header. Default: `Date.now`. */
  now?: () => number;
  /** Label of the environment printed in the session header. Default: `defaultEnvironmentLabel`. */
  environmentLabel?: (nodeEnv: string | undefined) => string;
  /**
   * Environment name, such as `production`. In production the user name sent
   * by the screen is ignored and only `resolveUserName` can set it. Default: none.
   */
  nodeEnv?: string | undefined;
  /**
   * Resolves the display name of a user id, only for a batch that has none.
   * Limited to 2 seconds; the result is cleaned and cut to 60 characters.
   * Default: returns an empty name.
   */
  resolveUserName?: (userId: string) => Promise<string>;
  /** Properties this appender must never write; creation throws if `property` is listed. Default: none. */
  neverWrite?: readonly string[];
};

/** Environment label of the session header: `produção` in production, `homologação` otherwise. */
export function defaultEnvironmentLabel(nodeEnv: string | undefined): string {
  return String(nodeEnv ?? "").trim() === "production" ? "produção" : "homologação";
}

function withTimeout(promise: Promise<string>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(""), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** What the sender needs to know about a HubSpot failure: repeat, give up or warn. */
function upstreamError(error: unknown): AuditError {
  const failure = error as { code?: string; status?: unknown; message?: string } | undefined;
  if (failure?.code === "AUDIT_INTERNAL") {
    return createAuditError("AUDIT_INTERNAL", 500, failure.message);
  }
  if (failure?.code === "HUBSPOT_TOKEN_MISSING") {
    return createAuditError("AUDIT_NOT_CONFIGURED", 500, failure.message);
  }
  const upstream = Number(failure?.status);
  if (upstream === 404) {
    // The code is part of the HTTP contract already in use: kept as is.
    return createAuditError("AUDIT_DEAL_NOT_FOUND", 404, "deal not found", {
      upstreamStatus: upstream,
    });
  }
  if (upstream === 429) {
    return createAuditError("AUDIT_NOT_SAVED", 429, failure?.message, {
      upstreamStatus: upstream,
    });
  }
  if (!upstream || upstream >= 500) {
    return createAuditError("AUDIT_NOT_SAVED", 503, failure?.message, {
      upstreamStatus: upstream || undefined,
    });
  }
  // 400, 401, 403: configuration or property; insisting changes nothing.
  return createAuditError("AUDIT_NOT_SAVED", 502, failure?.message, {
    upstreamStatus: upstream,
  });
}

/**
 * Creates an appender that writes audit batches into one property of a
 * HubSpot object (read, merge, write), one batch at a time per object. It
 * writes no other property and only handles the audit batch, never request bodies.
 *
 * @example
 * const { request } = createHubspotClient({ token: process.env.HUBSPOT_TOKEN })
 * const appender = createHubspotAuditAppender({ request, objectType: 'deals' })
 * const result = await appender.append('123', {
 *   sessionId: 'abc123xyz',
 *   userId: '7',
 *   events: [{ n: 1, at: Date.now(), kind: 'info', text: 'opened' }]
 * })
 */
export function createHubspotAuditAppender(config: HubspotAuditAppenderConfig): {
  append: (objectId: unknown, body: unknown) => Promise<AuditAppendResult>;
} {
  const {
    request,
    objectType = "deals",
    property = "auditoria",
    profile = DEFAULT_FORMAT_PROFILE,
    now = () => Date.now(),
    environmentLabel = defaultEnvironmentLabel,
    nodeEnv,
    resolveUserName = async () => "",
    neverWrite = [],
    onPrune,
    onNearLimit,
  } = config;
  if (neverWrite.includes(property)) {
    throw new Error(`audit property "${property}" is on the neverWrite list`);
  }
  const environment = environmentLabel(nodeEnv);
  // Outside production the name sent by the screen allows testing with two
  // tabs; in production the name comes only from the resolver, because who
  // chooses how to appear in the record is not the screen.
  const trustsClientName = String(nodeEnv ?? "").trim() !== "production";
  /** Queue per object: the tail of the promise chain. */
  const queues = new Map<string, Promise<unknown>>();
  /** How many batches are in the queue of each object (the running one counts). */
  const pending = new Map<string, number>();

  const objectPath = (objectId: string, query = ""): string =>
    `/crm/v3/objects/${encodeURIComponent(objectType)}/${encodeURIComponent(objectId)}${query}`;

  async function writeOnce(
    objectId: string,
    batch: NonNullable<ReturnType<typeof normalizeAuditBatch>>,
  ): Promise<AuditAppendResult> {
    const object = (await request(
      "get",
      objectPath(objectId, `?properties=${encodeURIComponent(property)}&archived=false`),
      undefined,
      REQUEST_OPTIONS,
    )) as { properties?: Record<string, unknown> } | undefined;
    const raw = object?.properties?.[property];
    const current = raw && typeof raw === "object" ? (raw as { value?: unknown }).value : raw;
    let result: ReturnType<typeof appendAuditBatch>;
    try {
      // A compressed value that does not decode is never overwritten: that
      // would silently erase the whole history. It fails instead, writing nothing.
      const currentText = String(current ?? "");
      if (
        isCompressedAuditValue(currentText, profile) &&
        decodeAuditValue(currentText, profile) === null
      ) {
        throw new Error("current record is unreadable and was not overwritten");
      }
      result = appendAuditBatch(
        current ?? "",
        batch,
        {
          now: now(),
          env: environment,
          ...(onPrune ? { onPrune: (info) => onPrune({ ...info, objectId }) } : {}),
          ...(onNearLimit ? { onNearLimit: (info) => onNearLimit({ ...info, objectId }) } : {}),
        },
        profile,
      );
    } catch (error) {
      // Our own defect, not HubSpot's: the sender must not retry forever.
      throw createAuditError(
        "AUDIT_INTERNAL",
        500,
        error instanceof Error ? error.message : undefined,
      );
    }
    if (result.duplicate) return { stored: 0, duplicate: true };
    await request(
      "patch",
      objectPath(objectId),
      { properties: { [property]: result.value } },
      REQUEST_OPTIONS,
    );
    return {
      stored: result.appended,
      duplicate: false,
      pruned: result.pruned,
      compressed: result.compressed,
      size: result.value.length,
    };
  }

  /**
   * @throws an error with `code` and `status`: 400 (invalid request), 404
   *   (object), 429/503 (repeat later), 502 (HubSpot configuration) or 500
   *   (no token, or a defect of the record itself)
   */
  async function append(objectId: unknown, body: unknown): Promise<AuditAppendResult> {
    const rawId = String(objectId ?? "").trim();
    if (!OBJECT_ID.test(rawId)) {
      throw createAuditError("AUDIT_INVALID_REQUEST", 400, "dealId must be numeric");
    }
    // "0123" and "123" are the same object: one queue key for both.
    const id = rawId.replace(/^0+(?=\d)/, "");
    const batch = normalizeAuditBatch(body, now(), profile);
    if (!batch) throw createAuditError("AUDIT_INVALID_REQUEST", 400);
    if ((pending.get(id) ?? 0) >= MAX_PENDING_PER_OBJECT) {
      throw createAuditError("AUDIT_BUSY", 429, "too many pending audit batches");
    }
    // Count before the first await, so a flood cannot pass the cap together.
    pending.set(id, (pending.get(id) ?? 0) + 1);
    let tail: Promise<unknown> | undefined;
    try {
      if (!trustsClientName) batch.userName = "";
      if (!batch.userName && batch.userId) {
        try {
          batch.userName = String(
            (await withTimeout(resolveUserName(batch.userId), AUDIT_NAME_TIMEOUT_MS)) ?? "",
          )
            .replace(/[·()\s]+/g, " ")
            .trim()
            .slice(0, 60);
        } catch {
          // The name is a reading comfort; the id already says who it was.
        }
      }
      const previous = queues.get(id) ?? Promise.resolve();
      const run = previous
        .catch(() => undefined)
        .then(() => writeOnce(id, batch))
        .catch((error: unknown) => {
          throw upstreamError(error);
        });
      tail = run.catch(() => undefined);
      queues.set(id, tail);
      return await run;
    } finally {
      const left = (pending.get(id) ?? 1) - 1;
      if (left > 0) pending.set(id, left);
      else pending.delete(id);
      // No batch left after this one: free the entry so the map does not grow.
      if (tail && queues.get(id) === tail) queues.delete(id);
    }
  }

  return { append };
}
