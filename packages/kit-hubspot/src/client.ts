// The client of the HubSpot REST API: date-versioned paths only, bearer token, typed errors, and retries that never repeat a
// write nobody can vouch for.
import { HubspotDeclarationError, HubspotError } from "./errors.ts";
import type {
  Association,
  AssociationType,
  CrmRecord,
  Hubspot,
  ObjectRef,
  PropertiesInput,
  RawRequest,
  ReadOptions,
  SearchFilter,
  SearchPage,
  SearchQuery,
} from "./types.ts";
import {
  describeEnd,
  endsWithin,
  PINNED_API_VERSION,
  versionEnd,
  WARN_MONTHS,
} from "./versions.ts";

export type HubspotFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface HubspotOptions {
  /**
   * A service key (recommended), or any other HubSpot bearer token. Pass a function to read it at each call, so a rotated key
   * needs no restart.
   */
  token: string | (() => string | Promise<string>);
  /** Default: the global `fetch`. */
  fetch?: HubspotFetch;
  /** Default `https://api.hubapi.com`. Plain http is accepted for a loopback host only. */
  baseUrl?: string;
  /** Per attempt. Default 10000. */
  timeoutMs?: number;
  /** Total attempts of a call that may be repeated. Default 4. */
  maxAttempts?: number;
  /** A longer wait than this ends the call with `rate_limited` and `retryAfterMs`, for a queue to reschedule. Default 30000. */
  maxRetryWaitMs?: number;
  /** Where deprecation warnings go, once per boot each. Default `console`. */
  logger?: { warn(message: string): void };
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const DEFAULT_BASE = "https://api.hubapi.com";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Limits of the CRM search and batch endpoints. */
const SEARCH_PAGE_MAX = 200;
const SEARCH_RESULTS_MAX = 10_000;
const SEARCH_BODY_MAX = 3_000;
const SEARCH_GROUPS_MAX = 5;
const SEARCH_GROUP_FILTERS_MAX = 6;
const SEARCH_FILTERS_MAX = 18;
const BATCH_MAX = 100;
const ASSOCIATION_PAGE = 500;
/** A listing this long (500000 associations) never ends for practical purposes. */
const PAGES_MAX = 1_000;
/** The window of the search limit is one second and it sends no header; the others roll over ten seconds. */
const SEARCH_WINDOW_MS = 1_000;
const RATE_WINDOW_MS = 10_000;

interface Call {
  operation: string;
  method: RawRequest["method"];
  url: URL;
  body?: unknown;
  /** A read may be repeated after a network or server failure; a write may not. */
  read: boolean;
}

interface Answer {
  status: number;
  /** Parsed JSON; undefined when there is no body or it is not JSON. */
  body: unknown;
  text: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Fixed codes and identifiers only: anything else from HubSpot may carry personal data. */
const code = (value: unknown): string | null =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : null;

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Property names of a rejected write and the scopes a 403 asks for. */
function detailsOf(body: unknown): string[] {
  const found = new Set<string>();
  const add = (value: unknown) => {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      const safe = code(item);
      if (safe) found.add(safe);
    }
  };
  if (!isObject(body)) return [];
  if (Array.isArray(body.errors))
    for (const error of body.errors) {
      if (!isObject(error) || !isObject(error.context)) continue;
      add(error.context.propertyName);
      add(error.context.requiredGranularScopes);
      add(error.context.requiredScopes);
    }
  // Property validation also arrives as a JSON list inside the message; only the property names are read from it.
  const list = typeof body.message === "string" ? /\[\{.*\}\]/s.exec(body.message)?.[0] : null;
  const entries = list ? parseJson(list) : null;
  if (Array.isArray(entries)) for (const entry of entries) if (isObject(entry)) add(entry.name);
  return [...found].slice(0, 20);
}

function failure(call: Call, answer: Answer): HubspotError {
  const body = isObject(answer.body) ? answer.body : {};
  const category = code(body.category);
  const details = detailsOf(answer.body);
  const base = {
    operation: call.operation,
    status: answer.status,
    category,
    correlationId: code(body.correlationId),
    details,
  };
  const listed = details.length > 0 ? ` (${details.join(", ")})` : "";
  if (answer.status === 401)
    return new HubspotError({
      ...base,
      kind: "auth",
      hint: "the token was rejected: check that the service key is the current one of this account",
    });
  if (answer.status === 403)
    return new HubspotError({
      ...base,
      kind: "auth",
      hint: `the token may not do this: add the missing scope to the service key${listed}`,
    });
  if (answer.status === 404)
    return new HubspotError({
      ...base,
      kind: "not_found",
      hint: "no record with that id (or idProperty value) in this account",
    });
  if (answer.status === 423)
    return new HubspotError({
      ...base,
      kind: "unavailable",
      hint: "the resource is locked: try again later",
    });
  if (answer.status === 501)
    return new HubspotError({ ...base, kind: "unsupported", hint: "the endpoint is not served" });
  if (category === "CONFLICT")
    return new HubspotError({
      ...base,
      kind: "validation",
      hint: "a record with that unique value already exists: use upsert or update",
    });
  return new HubspotError({
    ...base,
    kind: "validation",
    hint: `HubSpot rejected the request${listed}`,
  });
}

function retryAfterMs(headers: Headers, now: number): number | null {
  const header = headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function rateWaitMs(call: Call, headers: Headers, now: number): number {
  const asked = retryAfterMs(headers, now);
  if (asked !== null) return asked;
  const window = Number(headers.get("x-hubspot-ratelimit-interval-milliseconds"));
  if (window > 0) return window;
  return call.url.pathname.endsWith("/search") ? SEARCH_WINDOW_MS : RATE_WINDOW_MS;
}

/** `get contacts`: the object type is repeated only when it looks like one. */
const label = (operation: string, ...types: string[]): string =>
  [operation, ...types.map((type) => (/^[\w-]{1,60}$/.test(type) ? type : "?"))].join(" ");

/** A path with only its fixed words: ids and e-mail addresses become `{}`. */
const redactedPath = (segments: readonly string[]): string =>
  `/${segments.map((part) => (/^([a-z_-]+|v\d+|\d{4}-\d\d)$/i.test(part) ? part : "{}")).join("/")}`;

/** Only the name and code of what failed: a runtime keeps the whole URL, which can hold an e-mail, on its errors. */
function causeOf(error: unknown): { name: string; code: string | null } {
  const thrown = isObject(error) ? error : {};
  const nested = isObject(thrown.cause) ? thrown.cause : {};
  return { name: code(thrown.name) ?? "Error", code: code(thrown.code) ?? code(nested.code) };
}

const invalid = (operation: string, hint: string, details: string[] = []) =>
  new HubspotError({ kind: "validation", operation, hint, details });

function segment(value: string, operation: string): string {
  // "." and ".." would be folded by URL parsing into another endpoint.
  if (!value || value === "." || value === "..")
    throw invalid(operation, "an id must be a non-empty value other than . and ..");
  return encodeURIComponent(value);
}

function objectType(value: string, operation: string): string {
  if (!/^[\w-]+$/.test(value))
    throw invalid(operation, "an object type has letters, digits, _ and - only");
  return value;
}

function serialize(properties: PropertiesInput, operation: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(properties)) {
    if (value === undefined) continue;
    if (value === null) result[name] = "";
    else if (typeof value === "string") result[name] = value;
    else if (typeof value === "boolean") result[name] = String(value);
    else if (typeof value === "number" && Number.isFinite(value)) result[name] = String(value);
    else if (value instanceof Date && !Number.isNaN(value.getTime()))
      result[name] = value.toISOString();
    else
      throw invalid(operation, "a property is a string, finite number, boolean, Date or null", [
        name,
      ]);
  }
  return result;
}

const filterValue = (value: string | number | boolean | Date): string =>
  value instanceof Date ? String(value.getTime()) : String(value);

function wireFilter(filter: SearchFilter): Record<string, unknown> {
  const base = { propertyName: filter.propertyName, operator: filter.operator };
  if ("values" in filter) return { ...base, values: filter.values.map(String) };
  if ("highValue" in filter)
    return { ...base, value: filterValue(filter.value), highValue: filterValue(filter.highValue) };
  if ("value" in filter) return { ...base, value: filterValue(filter.value) };
  return base;
}

function searchBody(query: SearchQuery, operation: string): Record<string, unknown> {
  const groups = query.filterGroups ?? [];
  const sizes = groups.map((group) => group.filters.length);
  if (
    groups.length > SEARCH_GROUPS_MAX ||
    sizes.some((size) => size > SEARCH_GROUP_FILTERS_MAX) ||
    sizes.reduce((sum, size) => sum + size, 0) > SEARCH_FILTERS_MAX
  )
    throw invalid(
      operation,
      `search takes at most ${SEARCH_GROUPS_MAX} filter groups, ${SEARCH_GROUP_FILTERS_MAX} filters per group and ${SEARCH_FILTERS_MAX} in total: use IN, or split into several searches`,
    );
  const { limit, after } = query;
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= SEARCH_PAGE_MAX))
    throw invalid(operation, `limit is between 1 and ${SEARCH_PAGE_MAX}`);
  if (after !== undefined && Number(after) >= SEARCH_RESULTS_MAX)
    throw invalid(
      operation,
      `search returns at most ${SEARCH_RESULTS_MAX} results per query: narrow the filters (for example by creation date)`,
    );
  const body = {
    ...(groups.length > 0
      ? { filterGroups: groups.map((group) => ({ filters: group.filters.map(wireFilter) })) }
      : {}),
    ...(query.query === undefined ? {} : { query: query.query }),
    ...(query.sort ? { sorts: [query.sort] } : {}),
    ...(query.properties ? { properties: query.properties } : {}),
    ...(limit === undefined ? {} : { limit }),
    ...(after === undefined ? {} : { after }),
  };
  if (JSON.stringify(body).length > SEARCH_BODY_MAX)
    throw invalid(
      operation,
      `a search body is limited to ${SEARCH_BODY_MAX} characters: ask for fewer values or properties`,
    );
  return body;
}

/** A response that is not the shape of its endpoint: a read may be repeated, a write already happened or did not. */
function unreadable(call: Call, status: number): HubspotError {
  return new HubspotError({
    kind: call.read ? "unavailable" : "unknown_outcome",
    operation: call.operation,
    status,
    hint: call.read
      ? "HubSpot answered something this client cannot read"
      : "HubSpot answered something this client cannot read: check the record before repeating the write",
  });
}

function toRecord(value: unknown, call: Call, status: number): CrmRecord {
  if (!isObject(value) || typeof value.id !== "string" || !isObject(value.properties))
    throw unreadable(call, status);
  return {
    id: value.id,
    properties: value.properties as Record<string, string | null>,
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
    archived: value.archived === true,
  };
}

const nextCursor = (body: unknown): string | null => {
  if (!isObject(body) || !isObject(body.paging) || !isObject(body.paging.next)) return null;
  const { after } = body.paging.next;
  return typeof after === "string" || typeof after === "number" ? String(after) : null;
};

/** Stops a listing whose next page is one already read, or that goes on for too many pages. */
function cursorGuard(operation: string, maxPages: number): (after: string) => void {
  const seen = new Set<string>();
  return (after) => {
    if (seen.size + 1 >= maxPages)
      throw invalid(operation, `the listing passed ${maxPages} pages: use request()`);
    if (seen.has(after))
      throw new HubspotError({
        kind: "unavailable",
        operation,
        hint: "HubSpot repeated a page cursor, so the listing would never end",
      });
    seen.add(after);
  };
}

function baseOf(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HubspotDeclarationError(`createHubspot: baseUrl is not a URL`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new HubspotDeclarationError(
      "createHubspot: baseUrl must be https (http only for localhost): the token travels in a header",
    );
  return url;
}

/** The HubSpot CRM over its REST API. Create one per process: warnings are once per client. */
export function createHubspot(options: HubspotOptions): Hubspot {
  if (typeof options.token !== "function" && !options.token?.trim())
    throw new HubspotDeclarationError(
      "createHubspot: token is missing. Pass a HubSpot service key (or a function that reads it).",
    );
  const base = baseOf(options.baseUrl ?? DEFAULT_BASE);
  const prefix = base.pathname.replace(/\/+$/, "");
  const doFetch: HubspotFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => void setTimeout(done, ms)));
  const now = options.now ?? Date.now;
  const logger = options.logger ?? console;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxAttempts = options.maxAttempts ?? 4;
  const maxRetryWaitMs = options.maxRetryWaitMs ?? 30_000;
  const warned = new Set<string>();

  function warnOnce(key: string, message: () => string): void {
    if (warned.has(key)) return;
    warned.add(key);
    logger.warn(`kit-hubspot: ${message()}`);
  }

  function warnIfEnding(version: string, what: string, fix: string): void {
    const end = versionEnd(version);
    if (end && endsWithin(end, WARN_MONTHS, now()))
      warnOnce(`ending:${version}`, () => `${what}. ${describeEnd(end, now())}. Fix: ${fix}.`);
  }

  warnIfEnding(
    PINNED_API_VERSION,
    `the typed operations use HubSpot API ${PINNED_API_VERSION}`,
    "upgrade @tropicalhub/kit-hubspot to a release pinned on a newer date version",
  );

  const urlOf = (path: string, query: Record<string, string | undefined> = {}): URL => {
    const url = new URL(`${prefix}${path}`, base.origin);
    for (const [name, value] of Object.entries(query))
      if (value !== undefined) url.searchParams.set(name, value);
    return url;
  };

  async function token(operation: string): Promise<string> {
    let value: string;
    try {
      value = typeof options.token === "function" ? await options.token() : options.token;
    } catch (error) {
      throw new HubspotError({
        kind: "unavailable",
        operation,
        hint: "the token function failed: nothing was sent",
        cause: causeOf(error),
      });
    }
    const trimmed = value?.trim() ?? "";
    if (!/^[\x21-\x7e]+$/.test(trimmed))
      throw new HubspotError({
        kind: "auth",
        operation,
        hint: "the token is empty or has spaces or odd characters: nothing was sent",
      });
    return trimmed;
  }

  /** The failure of a call that reached the network and got no usable verdict. */
  const lost = (call: Call, status: number | null, cause?: unknown): HubspotError =>
    new HubspotError({
      kind: call.read ? "unavailable" : "unknown_outcome",
      operation: call.operation,
      status,
      ...(cause === undefined ? {} : { cause: causeOf(cause) }),
      hint: call.read
        ? "HubSpot did not answer"
        : "the write may or may not have happened: read the record before repeating it",
    });

  /** Serialized before the first attempt: a body that cannot be is a mistake of the caller, not a lost write. */
  function serialized(call: Call): string | undefined {
    if (call.body === undefined) return undefined;
    try {
      return JSON.stringify(call.body);
    } catch {
      throw invalid(call.operation, "the body is not JSON: nothing was sent");
    }
  }

  async function send(call: Call): Promise<Answer> {
    const payload = serialized(call);
    for (let attempt = 1; ; attempt++) {
      const bearer = await token(call.operation);
      const backoff = () => sleep(Math.min(5_000, 250 * 2 ** (attempt - 1)));
      let response: Response;
      let text: string;
      try {
        response = await doFetch(call.url.href, {
          method: call.method,
          headers: {
            authorization: `Bearer ${bearer}`,
            accept: "application/json",
            ...(payload === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(payload === undefined ? {} : { body: payload }),
          // Following a redirect could hand the token to another host.
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await response.text();
      } catch (error) {
        if (call.read && attempt < maxAttempts) {
          await backoff();
          continue;
        }
        throw lost(call, null, error);
      }
      const answer: Answer = { status: response.status, body: parseJson(text), text };
      // A 429 is refused before being processed, so repeating it is safe for a write too.
      if (answer.status === 429) {
        const policy = isObject(answer.body) ? code(answer.body.policyName) : null;
        const daily = policy === "DAILY";
        const waitMs = rateWaitMs(call, response.headers, now());
        if (!daily && attempt < maxAttempts && waitMs <= maxRetryWaitMs) {
          await sleep(waitMs);
          continue;
        }
        throw new HubspotError({
          kind: "rate_limited",
          operation: call.operation,
          status: 429,
          policyName: policy,
          correlationId: isObject(answer.body) ? code(answer.body.correlationId) : null,
          retryAfterMs: daily ? null : waitMs,
          hint: daily
            ? "the daily limit of the account is spent: try again after it resets"
            : "rate limit: wait retryAfterMs before repeating",
        });
      }
      if (response.ok) return answer;
      const hasCategory = isObject(answer.body) && code(answer.body.category) !== null;
      const unsure =
        (answer.status >= 500 && answer.status !== 501) ||
        answer.status === 408 ||
        (answer.status === 409 && !hasCategory);
      if (!unsure) throw failure(call, answer);
      if (call.read && attempt < maxAttempts) {
        const asked = retryAfterMs(response.headers, now());
        if (asked !== null && asked <= maxRetryWaitMs) await sleep(asked);
        else await backoff();
        continue;
      }
      throw lost(call, answer.status);
    }
  }

  const objects = `/crm/objects/${PINNED_API_VERSION}`;

  async function record(call: Call): Promise<CrmRecord> {
    const answer = await send(call);
    return toRecord(answer.body, call, answer.status);
  }

  const readQuery = (read: ReadOptions) => ({
    properties: read.properties?.length ? read.properties.join(",") : undefined,
    idProperty: read.idProperty,
  });

  async function search(type: string, query: SearchQuery = {}): Promise<SearchPage> {
    const operation = label("search", type);
    const call: Call = {
      operation,
      method: "POST",
      url: urlOf(`${objects}/${objectType(type, operation)}/search`),
      body: searchBody(query, operation),
      read: true,
    };
    const answer = await send(call);
    const { body } = answer;
    if (!isObject(body) || !Array.isArray(body.results)) throw unreadable(call, answer.status);
    return {
      records: body.results.map((entry) => toRecord(entry, call, answer.status)),
      total: typeof body.total === "number" ? body.total : body.results.length,
      nextAfter: nextCursor(body),
    };
  }

  const recordPath = (ref: ObjectRef, operation: string) =>
    `${objects}/${objectType(ref.type, operation)}/${segment(ref.id, operation)}`;

  /** Refuses legacy paths (unless HubSpot has no replacement and the caller says why) and warns about ending ones. */
  async function guard(request: RawRequest, url: URL): Promise<void> {
    const segments = url.pathname.slice(prefix.length).split("/").filter(Boolean);
    const operation = `request ${request.method}`;
    const dateAt = segments.findIndex((part) => /^\d{4}-\d{2}(-beta)?$/.test(part));
    const dated = segments[dateAt]?.slice(0, 7);
    if (dated)
      warnIfEnding(
        dated,
        `a request uses HubSpot API ${dated}`,
        `move its path to ${PINNED_API_VERSION}`,
      );
    // The version may come late (`/crm/extensions/calling/v3/...`). After a date version, `v1` is an id.
    const legacy = segments
      .slice(1, dateAt === -1 ? undefined : dateAt)
      .find((part) => /^v\d+$/i.test(part));
    if (!legacy) return;
    const refuse = (hint: string) =>
      new HubspotError({ kind: "unsupported", operation, hint: `${hint}. Nothing was sent` });
    const version = legacy.toLowerCase();
    const end = versionEnd(version);
    const ends = end ? describeEnd(end, now()) : `HubSpot API ${version} is not a known version`;
    const { planMigration } = await import("./migration.ts");
    const plan = planMigration(url.pathname.slice(prefix.length));
    // Only the family is named: the rest of a path can hold ids and e-mail addresses.
    const family = redactedPath(segments.slice(0, segments.indexOf(legacy) + 2));
    const sameShape = plan.verdict === "identical" || plan.verdict === "short_lived";
    const shape = sameShape
      ? "same request and response"
      : "the shape differs: run `bunx @tropicalhub/kit-hubspot check`";
    const fix =
      plan.pattern === null
        ? (plan.note ?? "HubSpot has no date-based replacement")
        : `use ${plan.pattern} (${shape})`;
    const reason = request.allowLegacy?.reason.trim();
    if (!reason)
      throw refuse(
        `${family} is a legacy path. ${ends}. ${fix.charAt(0).toUpperCase()}${fix.slice(1)}`,
      );
    if (sameShape)
      throw refuse(`allowLegacy is for paths without a replacement, and ${family} has one: ${fix}`);
    warnOnce(
      `legacy:${family}`,
      () =>
        `a request uses the legacy path ${family}, allowed because: ${reason}. ${ends}. ${fix}.`,
    );
  }

  return {
    async get(type, id, read = {}) {
      const operation = label("get", type);
      return record({
        operation,
        method: "GET",
        url: urlOf(recordPath({ type, id }, operation), readQuery(read)),
        read: true,
      });
    },

    async batchGet(type, ids, read = {}) {
      const operation = label("batchGet", type);
      const url = urlOf(`${objects}/${objectType(type, operation)}/batch/read`);
      const wanted = [...new Set(ids)];
      const { idProperty } = read;
      const properties = [
        ...new Set([...(read.properties ?? []), ...(idProperty ? [idProperty] : [])]),
      ];
      const records: CrmRecord[] = [];
      for (let start = 0; start < wanted.length; start += BATCH_MAX) {
        const call: Call = {
          operation,
          method: "POST",
          url,
          read: true,
          body: {
            inputs: wanted.slice(start, start + BATCH_MAX).map((id) => ({ id })),
            ...(properties.length > 0 ? { properties } : {}),
            ...(idProperty ? { idProperty } : {}),
          },
        };
        const answer = await send(call);
        const { body } = answer;
        if (!isObject(body) || !Array.isArray(body.results)) throw unreadable(call, answer.status);
        // A partial answer (207) lists what was not found; any other error in it fails the call.
        const other = (Array.isArray(body.errors) ? body.errors : []).find(
          (error) => !isObject(error) || error.category !== "OBJECT_NOT_FOUND",
        );
        if (other !== undefined) throw failure(call, { ...answer, body: other });
        records.push(...body.results.map((entry) => toRecord(entry, call, answer.status)));
      }
      const keys = records.map((found) =>
        idProperty ? (found.properties[idProperty] ?? "") : found.id,
      );
      const exact = new Set(keys);
      const folded = new Set(keys.map((key) => key.toLowerCase()));
      return {
        records,
        missing: wanted.filter((id) => !exact.has(id) && !folded.has(id.toLowerCase())),
      };
    },

    search,

    async *searchAll(type, query = {}) {
      // A search returns 10000 results at most, so it cannot need more pages than that.
      const guardCursor = cursorGuard(label("search", type), SEARCH_RESULTS_MAX);
      let after = query.after;
      do {
        const page = await search(type, {
          limit: SEARCH_PAGE_MAX,
          ...query,
          ...(after === undefined ? {} : { after }),
        });
        yield* page.records;
        after = page.nextAfter ?? undefined;
        if (after !== undefined) guardCursor(after);
      } while (after !== undefined);
    },

    async create(type, input) {
      const operation = label("create", type);
      return record({
        operation,
        method: "POST",
        url: urlOf(`${objects}/${objectType(type, operation)}`),
        read: false,
        body: {
          properties: serialize(input.properties, operation),
          ...(input.associations?.length
            ? {
                associations: input.associations.map((association) => ({
                  to: { id: association.id },
                  types: association.types.map(wireType),
                })),
              }
            : {}),
        },
      });
    },

    async update(type, id, properties, update = {}) {
      const operation = label("update", type);
      return record({
        operation,
        method: "PATCH",
        url: urlOf(recordPath({ type, id }, operation), { idProperty: update.idProperty }),
        read: false,
        body: { properties: serialize(properties, operation) },
      });
    },

    async upsert(type, input) {
      const operation = label("upsert", type);
      const call: Call = {
        operation,
        method: "POST",
        url: urlOf(`${objects}/${objectType(type, operation)}/batch/upsert`),
        read: false,
        body: {
          inputs: [
            {
              idProperty: input.idProperty,
              id: input.id,
              properties: serialize(input.properties, operation),
            },
          ],
        },
      };
      const answer = await send(call);
      const { body } = answer;
      const results = isObject(body) && Array.isArray(body.results) ? body.results : [];
      const [first] = results;
      if (first === undefined) {
        const [error] = isObject(body) && Array.isArray(body.errors) ? body.errors : [];
        // Only a refusal HubSpot names is certain that nothing was written.
        if (isObject(error) && error.category === "VALIDATION_ERROR")
          throw failure(call, { ...answer, status: 400, body: error });
        if (isObject(error) && error.category === "OBJECT_NOT_FOUND")
          throw failure(call, { ...answer, status: 404, body: error });
        throw unreadable(call, answer.status);
      }
      return {
        ...toRecord(first, call, answer.status),
        created: isObject(first) && first.new === true,
      };
    },

    async archive(type, id) {
      const operation = label("archive", type);
      await send({
        operation,
        method: "DELETE",
        url: urlOf(recordPath({ type, id }, operation)),
        read: false,
      });
    },

    associations: {
      async list(from, toType) {
        const operation = label("associations.list", from.type, toType);
        const path = `${recordPath(from, operation)}/associations/${objectType(toType, operation)}`;
        const guardCursor = cursorGuard(operation, PAGES_MAX);
        const found: Association[] = [];
        let after: string | undefined;
        do {
          const call: Call = {
            operation,
            method: "GET",
            url: urlOf(path, { limit: String(ASSOCIATION_PAGE), after }),
            read: true,
          };
          const answer = await send(call);
          const { body } = answer;
          if (!isObject(body) || !Array.isArray(body.results))
            throw unreadable(call, answer.status);
          for (const entry of body.results) {
            if (!isObject(entry) || entry.toObjectId === undefined)
              throw unreadable(call, answer.status);
            const types = Array.isArray(entry.associationTypes) ? entry.associationTypes : [];
            found.push({
              id: String(entry.toObjectId),
              types: types.filter(isObject).map((type) => ({
                category: type.category as AssociationType["category"],
                typeId: Number(type.typeId),
                label: typeof type.label === "string" ? type.label : null,
              })),
            });
          }
          after = nextCursor(body) ?? undefined;
          if (after !== undefined) guardCursor(after);
        } while (after !== undefined);
        return found;
      },

      async create(from, to, types) {
        const operation = label("associations.create", from.type, to.type);
        const source = recordPath(from, operation);
        const target = `${objectType(to.type, operation)}/${segment(to.id, operation)}`;
        await send({
          operation,
          method: "PUT",
          url: urlOf(
            types?.length
              ? `${source}/associations/${target}`
              : `${source}/associations/default/${target}`,
          ),
          read: false,
          ...(types?.length ? { body: types.map(wireType) } : {}),
        });
      },

      async remove(from, to) {
        const operation = label("associations.remove", from.type, to.type);
        const target = `${objectType(to.type, operation)}/${segment(to.id, operation)}`;
        await send({
          operation,
          method: "DELETE",
          url: urlOf(`${recordPath(from, operation)}/associations/${target}`),
          read: false,
        });
      },
    },

    async request<T>(request: RawRequest): Promise<T> {
      const operation = `request ${request.method}`;
      if (!request.path.startsWith("/") || request.path.startsWith("//"))
        throw invalid(operation, "path starts with a single / and names no host");
      const [path = "", ...inline] = request.path.split("?");
      const url = urlOf(path);
      for (const [name, value] of new URLSearchParams(inline.join("?")))
        url.searchParams.append(name, value);
      for (const [name, value] of Object.entries(request.query ?? {}))
        if (value !== undefined) url.searchParams.set(name, String(value));
      if (url.origin !== base.origin) throw invalid(operation, "path may not change the host");
      await guard(request, url);
      const call: Call = {
        operation: `request ${request.method} ${redactedPath(url.pathname.split("/").filter(Boolean).slice(0, 3))}`,
        method: request.method,
        url,
        read: request.method === "GET" || request.read === true,
        ...(request.body === undefined ? {} : { body: request.body }),
      };
      const answer = await send(call);
      if (answer.body === undefined && answer.text) throw unreadable(call, answer.status);
      return (answer.body ?? null) as T;
    },
  };
}

const wireType = (type: AssociationType) => ({
  associationCategory: type.category,
  associationTypeId: type.typeId,
});
