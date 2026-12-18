// An in-memory HubSpot account that answers the REST paths the client calls, so tests run the real client: the same requests,
// retries and errors, with no network.
import { createHubspot, type HubspotFetch, type HubspotOptions } from "./client.ts";
import { HubspotDeclarationError } from "./errors.ts";
import { createFakeHelpDesk, SIGNED_PATH, type HelpDeskSeeds } from "./fake-help-desk.ts";
import { notFound, ok, refusal, unsupported, type Reply } from "./fake-reply.ts";
import type { CrmRecord, Hubspot } from "./types.ts";

export type {
  HelpDeskSeeds,
  SeedFile,
  SeedMessage,
  SeedPipeline,
  SeedThread,
} from "./fake-help-desk.ts";

/**
 * What the next call meets. `applied: true` performs the request before failing, like an answer lost on the way back (a 429 is
 * never applied).
 */
export type FakeFailure =
  | { network: true; applied?: boolean }
  | {
      status: number;
      category?: string;
      policyName?: string;
      headers?: Record<string, string>;
      applied?: boolean;
    };

export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export interface FakeHubspot extends Hubspot, HelpDeskSeeds {
  /** The fake account as a `fetch`, to give to `createHubspot` or to serve with `Bun.serve`. */
  fetch: HubspotFetch;
  /** Every request received, in order. */
  readonly calls: FakeCall[];
  /** Makes the next `times` requests fail this way. */
  failNext(failure: FakeFailure, times?: number): void;
  /** Creates a record without a request and returns its id. */
  seed(objectType: string, properties: Record<string, string>): string;
  /** Associates two records without a request. */
  seedAssociation(from: { type: string; id: string }, to: { type: string; id: string }): void;
  /** The stored record, archived or not. */
  peek(objectType: string, id: string): CrmRecord | null;
  reset(): void;
}

export interface FakeHubspotOptions extends Omit<HubspotOptions, "token" | "fetch" | "baseUrl"> {
  /** True in a published environment, where the fake refuses to exist. `NODE_ENV=production` refuses it too. */
  isDeployed?: boolean;
  env?: Record<string, string | undefined>;
  /** Properties that may not repeat, per object type. Default: the e-mail of contacts. */
  unique?: Record<string, readonly string[]>;
}

interface Stored {
  id: string;
  properties: Map<string, string>;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
}

interface Link {
  category: string;
  typeId: number;
}

interface Filter {
  propertyName: string;
  operator: string;
  value?: string;
  values?: string[];
  highValue?: string;
}

const RATE_CATEGORY = "RATE_LIMITS";
/** The fake knows no real association type ids: every default association has this one. */
const DEFAULT_LINK: Link = { category: "HUBSPOT_DEFINED", typeId: 1 };

/** `associations.<type>` in a search filters by the records associated with each one. */
const ASSOCIATED: Record<string, string> = {
  company: "companies",
  contact: "contacts",
  ticket: "tickets",
  deal: "deals",
};

function compareValues(a: string, b: string): number {
  const [left, right] = [Number(a), Number(b)];
  if (a !== "" && b !== "" && Number.isFinite(left) && Number.isFinite(right)) return left - right;
  // Date filters travel as milliseconds, stored values as ISO text.
  const time = (value: string) => (/^\d{10,}$/.test(value) ? Number(value) : Date.parse(value));
  const [first, second] = [time(a), time(b)];
  if (Number.isFinite(first) && Number.isFinite(second)) return first - second;
  return a.toLowerCase().localeCompare(b.toLowerCase());
}

const tokens = (value: string): string[] => value.toLowerCase().split(/[^a-z0-9]+/);

function matches(value: string | undefined, filter: Filter): boolean {
  const present = value !== undefined && value !== "";
  if (filter.operator === "HAS_PROPERTY") return present;
  if (filter.operator === "NOT_HAS_PROPERTY") return !present;
  // Negations here match only records that have the property.
  if (!present) return false;
  const wanted = filter.value ?? "";
  switch (filter.operator) {
    case "EQ":
      return value.toLowerCase() === wanted.toLowerCase();
    case "NEQ":
      return value.toLowerCase() !== wanted.toLowerCase();
    // HubSpot wants lowercase values for string properties, so a capital in the filter finds nothing.
    case "IN":
      return (filter.values ?? []).includes(value.toLowerCase());
    case "NOT_IN":
      return !(filter.values ?? []).includes(value.toLowerCase());
    case "LT":
      return compareValues(value, wanted) < 0;
    case "LTE":
      return compareValues(value, wanted) <= 0;
    case "GT":
      return compareValues(value, wanted) > 0;
    case "GTE":
      return compareValues(value, wanted) >= 0;
    case "BETWEEN":
      return compareValues(value, wanted) >= 0 && compareValues(value, filter.highValue ?? "") <= 0;
    case "CONTAINS_TOKEN":
      return tokens(value).includes(wanted.toLowerCase().replaceAll("*", ""));
    case "NOT_CONTAINS_TOKEN":
      return !tokens(value).includes(wanted.toLowerCase().replaceAll("*", ""));
    default:
      return false;
  }
}

/** The fake account plus the client over it. Refused in a published environment. */
export function createFakeHubspot(options: FakeHubspotOptions = {}): FakeHubspot {
  const { isDeployed, env = process.env, unique = { contacts: ["email"] }, ...client } = options;
  if (isDeployed || env.NODE_ENV === "production")
    throw new HubspotDeclarationError(
      "createFakeHubspot: the fake is for tests and development. In a published environment use createHubspot({ token }).",
    );

  const stores = new Map<string, Map<string, Stored>>();
  /** `type:id` to other type to id to association types. */
  const links = new Map<string, Map<string, Map<string, Link[]>>>();
  const calls: FakeCall[] = [];
  const failures: FakeFailure[] = [];
  let lastId = 1000;
  let tick = 0;

  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString();
  const helpDesk = createFakeHelpDesk({ stamp, nextId: () => String(++lastId) });
  const storeOf = (type: string): Map<string, Stored> => {
    let store = stores.get(type);
    if (!store) stores.set(type, (store = new Map()));
    return store;
  };
  const live = (type: string): Stored[] => [...storeOf(type).values()].filter((r) => !r.archived);

  function find(type: string, id: string, idProperty?: string): Stored | undefined {
    if (!idProperty) {
      const record = storeOf(type).get(id);
      return record?.archived ? undefined : record;
    }
    return live(type).find((r) => r.properties.get(idProperty)?.toLowerCase() === id.toLowerCase());
  }

  /** HubSpot returns the requested properties (null when unset) and a few of its own. */
  function view(record: Stored, wanted: readonly string[] = []): CrmRecord {
    const properties: Record<string, string | null> = {
      hs_object_id: record.id,
      createdate: record.createdAt,
      lastmodifieddate: record.updatedAt,
    };
    for (const name of wanted) properties[name] = record.properties.get(name) ?? null;
    return {
      id: record.id,
      properties,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      archived: record.archived,
    };
  }

  const echo = (record: Stored) => view(record, [...record.properties.keys()]);

  function normalized(properties: Record<string, string>): [string, string][] {
    return Object.entries(properties).map(([name, value]) => [
      name,
      name === "email" ? value.toLowerCase() : value,
    ]);
  }

  function conflicts(type: string, properties: [string, string][], own?: Stored): boolean {
    return properties.some(
      ([name, value]) =>
        value !== "" &&
        (unique[type]?.includes(name) ?? false) &&
        live(type).some((r) => r !== own && r.properties.get(name) === value),
    );
  }

  function insert(type: string, properties: [string, string][]): Stored {
    const now = stamp();
    const record: Stored = {
      id: String(++lastId),
      properties: new Map(properties.filter(([, value]) => value !== "")),
      createdAt: now,
      updatedAt: now,
      archived: false,
    };
    storeOf(type).set(record.id, record);
    return record;
  }

  function change(record: Stored, properties: [string, string][]): void {
    for (const [name, value] of properties) {
      if (value === "") record.properties.delete(name);
      else record.properties.set(name, value);
    }
    record.updatedAt = stamp();
  }

  function linksOf(from: string, toType: string): Map<string, Link[]> {
    let byType = links.get(from);
    if (!byType) links.set(from, (byType = new Map()));
    let byId = byType.get(toType);
    if (!byId) byType.set(toType, (byId = new Map()));
    return byId;
  }

  function link(type: string, id: string, toType: string, toId: string, types: Link[]): void {
    linksOf(`${type}:${id}`, toType).set(toId, types);
    linksOf(`${toType}:${toId}`, type).set(id, types);
  }

  function search(type: string, body: Record<string, unknown>): Reply {
    const groups = (body.filterGroups ?? []) as { filters: Filter[] }[];
    const offset = Number(body.after ?? 0);
    if (offset >= 10_000) return refusal(400, "VALIDATION_ERROR");
    const text = typeof body.query === "string" ? body.query.toLowerCase() : "";
    const holds = (record: Stored, filter: Filter): boolean => {
      const associated = /^associations\.(\w+)$/.exec(filter.propertyName)?.[1];
      if (!associated) return matches(value(record, filter.propertyName), filter);
      const ids = [...linksOf(`${type}:${record.id}`, ASSOCIATED[associated] ?? associated).keys()];
      if (filter.operator === "NOT_HAS_PROPERTY" || filter.operator === "NEQ")
        return !ids.some((id) => matches(id, { ...filter, operator: "EQ" }));
      return ids.some((id) => matches(id, filter));
    };
    const value = (record: Stored, name: string) =>
      name === "hs_object_id"
        ? record.id
        : name === "createdate"
          ? record.createdAt
          : record.properties.get(name);
    const found = live(type).filter(
      (record) =>
        (groups.length === 0 ||
          groups.some((group) => group.filters.every((filter) => holds(record, filter)))) &&
        (!text || [...record.properties.values()].some((v) => v.toLowerCase().includes(text))),
    );
    const [sort] = (body.sorts ?? []) as { propertyName: string; direction: string }[];
    if (sort) {
      const way = sort.direction === "DESCENDING" ? -1 : 1;
      found.sort(
        (a, b) =>
          way * compareValues(value(a, sort.propertyName) ?? "", value(b, sort.propertyName) ?? ""),
      );
    }
    const limit = Number(body.limit ?? 10);
    const next = offset + limit;
    return {
      status: 200,
      body: {
        total: found.length,
        results: found
          .slice(offset, next)
          .map((record) => view(record, body.properties as string[] | undefined)),
        ...(next < found.length ? { paging: { next: { after: String(next) } } } : {}),
      },
    };
  }

  function batchRead(type: string, body: Record<string, unknown>): Reply {
    const inputs = body.inputs as { id: string }[];
    const idProperty = body.idProperty as string | undefined;
    const results: CrmRecord[] = [];
    const missing: string[] = [];
    for (const { id } of inputs) {
      const record = find(type, id, idProperty);
      if (record) results.push(view(record, body.properties as string[] | undefined));
      else missing.push(id);
    }
    if (missing.length === 0) return { status: 200, body: { status: "COMPLETE", results } };
    return {
      status: 207,
      body: {
        status: "COMPLETE",
        results,
        numErrors: 1,
        errors: [{ status: "error", category: "OBJECT_NOT_FOUND", context: { ids: missing } }],
      },
    };
  }

  function upsert(type: string, body: Record<string, unknown>): Reply {
    const inputs = body.inputs as {
      idProperty: string;
      id: string;
      properties: Record<string, string>;
    }[];
    const results = inputs.map((input) => {
      const found = find(type, input.id, input.idProperty);
      const properties = normalized({ [input.idProperty]: input.id, ...input.properties });
      if (found) {
        change(found, properties);
        return { ...echo(found), new: false };
      }
      return { ...echo(insert(type, properties)), new: true };
    });
    return { status: 200, body: { status: "COMPLETE", results } };
  }

  function create(type: string, body: Record<string, unknown>): Reply {
    const properties = normalized((body.properties ?? {}) as Record<string, string>);
    if (conflicts(type, properties)) return refusal(409, "CONFLICT");
    const associations = (body.associations ?? []) as {
      to: { id: string };
      types: { associationCategory: string; associationTypeId: number }[];
    }[];
    const record = insert(type, properties);
    for (const association of associations) {
      const target = [...stores].find(([, store]) => store.has(association.to.id))?.[0];
      if (target)
        link(
          type,
          record.id,
          target,
          association.to.id,
          association.types.map((t) => ({
            category: t.associationCategory,
            typeId: t.associationTypeId,
          })),
        );
    }
    return { status: 201, body: echo(record) };
  }

  function associationRoute(
    method: string,
    type: string,
    id: string,
    rest: string[],
    body: unknown,
  ): Reply | null {
    const [first, second, third] = rest;
    if (!first) return null;
    if (method === "GET" && !second) {
      const found = [...linksOf(`${type}:${id}`, first)].map(([toId, types]) => ({
        toObjectId: Number(toId),
        associationTypes: types.map((t) => ({ ...t, label: null })),
      }));
      return { status: 200, body: { results: found } };
    }
    const isDefault = first === "default";
    const [toType, toId] = isDefault ? [second, third] : [first, second];
    if (!toType || !toId) return null;
    if (method === "DELETE") {
      linksOf(`${type}:${id}`, toType).delete(toId);
      linksOf(`${toType}:${toId}`, type).delete(id);
      return { status: 204 };
    }
    if (method !== "PUT") return null;
    if (!find(type, id) || !find(toType, toId)) return notFound();
    const types = isDefault
      ? [DEFAULT_LINK]
      : (body as { associationCategory: string; associationTypeId: number }[]).map((t) => ({
          category: t.associationCategory,
          typeId: t.associationTypeId,
        }));
    link(type, id, toType, toId, types);
    return { status: 200, body: { status: "COMPLETE" } };
  }

  function associationsRoute(method: string, url: URL, body: unknown): Reply | null {
    const match = /^\/crm\/associations\/\d{4}-\d{2}\/([^/]+)\/([^/]+)\/(labels|batch\/read)$/.exec(
      url.pathname,
    );
    if (!match) return null;
    const [, fromType = "", toType = "", action] = match;
    if (action === "labels") return ok({ results: [{ ...DEFAULT_LINK, label: null }] });
    if (method !== "POST") return unsupported();
    const inputs = (body as { inputs?: { id: string }[] } | undefined)?.inputs ?? [];
    const results: unknown[] = [];
    const missing: string[] = [];
    for (const { id } of inputs) {
      const linked = [...linksOf(`${fromType}:${id}`, toType)];
      if (linked.length === 0) missing.push(id);
      else
        results.push({
          from: { id },
          to: linked.map(([toId, types]) => ({
            toObjectId: toId,
            associationTypes: types.map((t) => ({ ...t, label: null })),
          })),
        });
    }
    return missing.length === 0
      ? ok({ status: "COMPLETE", results })
      : ok(
          {
            status: "COMPLETE",
            results,
            numErrors: 1,
            errors: [{ status: "error", category: "OBJECT_NOT_FOUND", context: { ids: missing } }],
          },
          207,
        );
  }

  function route(method: string, url: URL, body: unknown): Reply {
    const associations = associationsRoute(method, url, body);
    if (associations) return associations;
    const match = /^\/crm\/objects\/\d{4}-\d{2}\/([^/]+)(?:\/(.*))?$/.exec(url.pathname);
    if (!match) return unsupported();
    const type = match[1] as string;
    const rest = (match[2] ?? "").split("/").filter(Boolean).map(decodeURIComponent);
    const input = (body ?? {}) as Record<string, unknown>;
    const [id, second, third] = rest;
    if (method === "POST" && !id) return create(type, input);
    if (method === "POST" && id === "search" && !second) return search(type, input);
    if (method === "POST" && id === "batch" && second === "read") return batchRead(type, input);
    if (method === "POST" && id === "batch" && second === "upsert") return upsert(type, input);
    if (!id) return unsupported();
    if (second === "associations")
      return associationRoute(method, type, id, rest.slice(2), body) ?? unsupported();
    if (second || third) return unsupported();
    const idProperty = url.searchParams.get("idProperty") ?? undefined;
    const record = find(type, id, idProperty);
    if (method === "GET") {
      if (!record) return notFound();
      const wanted = url.searchParams.get("properties")?.split(",");
      const asked = url.searchParams.get("associations")?.split(",") ?? [];
      const linked = Object.fromEntries(
        asked.map((toType) => [
          toType,
          { results: [...linksOf(`${type}:${id}`, toType).keys()].map((to) => ({ id: to })) },
        ]),
      );
      return ok({ ...view(record, wanted), ...(asked.length ? { associations: linked } : {}) });
    }
    if (method === "PATCH") {
      if (!record) return notFound();
      const properties = normalized((input.properties ?? {}) as Record<string, string>);
      if (conflicts(type, properties, record)) return refusal(409, "CONFLICT");
      change(record, properties);
      return { status: 200, body: echo(record) };
    }
    if (method === "DELETE") {
      if (record) record.archived = true;
      return { status: 204 };
    }
    return unsupported();
  }

  const respond = (reply: Reply, headers: Record<string, string> = {}): Response => {
    if (reply.content)
      return new Response(reply.content, {
        status: reply.status,
        headers: { ...headers, "content-type": reply.contentType ?? "application/octet-stream" },
      });
    return reply.status === 204 || reply.body === undefined
      ? new Response(null, { status: reply.status, headers })
      : Response.json(reply.body, { status: reply.status, headers });
  };

  /** The request's body as the client sent it: JSON, or the multipart form of an upload. */
  async function readBody(init: RequestInit): Promise<{ body: unknown; form?: FormData }> {
    const { body } = init;
    if (body instanceof FormData) return { body: Object.fromEntries(body.entries()), form: body };
    const type = new Headers(init.headers).get("content-type") ?? "";
    if (type.startsWith("multipart/")) {
      const received = new Response(body, { headers: { "content-type": type } });
      // The platform's FormData and the one of the types are the same object under two names.
      const form = (await received.formData()) as unknown as FormData;
      return { body: Object.fromEntries(form.entries()), form };
    }
    const text =
      typeof body === "string"
        ? body
        : body instanceof ArrayBuffer
          ? new TextDecoder().decode(body)
          : "";
    return { body: text ? (JSON.parse(text) as unknown) : undefined };
  }

  async function answer(method: string, url: URL, request: { body: unknown; form?: FormData }) {
    const found = await helpDesk.route({
      method,
      url,
      body: (request.body ?? {}) as Record<string, unknown>,
      form: request.form,
    });
    return found ?? route(method, url, request.body);
  }

  const fakeFetch: HubspotFetch = async (input, init) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const request = await readBody(init);
    calls.push({
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: request.body,
    });
    const hasToken = new Headers(init.headers).has("authorization");
    const isDownload = url.pathname.includes(SIGNED_PATH);
    // A signed URL is its own credential: a token sent to it has leaked.
    if (isDownload ? hasToken : !hasToken) return respond(refusal(401, "INVALID_AUTHENTICATION"));
    const failure = failures.shift();
    if (!failure)
      return respond(isDownload ? helpDesk.signed(url) : await answer(method, url, request));
    if ("network" in failure) {
      if (failure.applied) await answer(method, url, request);
      throw new TypeError("fake network failure");
    }
    if (failure.applied && failure.status !== 429) await answer(method, url, request);
    return respond(
      refusal(
        failure.status,
        failure.category ?? (failure.status === 429 ? RATE_CATEGORY : "EMULATED_FAILURE"),
        failure.policyName ? { policyName: failure.policyName, errorType: "RATE_LIMIT" } : {},
      ),
      failure.headers,
    );
  };

  const hubspot = createHubspot({
    sleep: async () => {},
    ...client,
    token: "fake-token",
    fetch: fakeFetch,
  });

  return {
    ...hubspot,
    fetch: fakeFetch,
    calls,
    failNext(failure, times = 1) {
      for (let index = 0; index < times; index++) failures.push(failure);
    },
    ...helpDesk.seeds,
    seed: (type, properties) => insert(type, normalized(properties)).id,
    seedAssociation: (from, to) => link(from.type, from.id, to.type, to.id, [DEFAULT_LINK]),
    peek(type, id) {
      const record = storeOf(type).get(id);
      return record ? echo(record) : null;
    },
    reset() {
      helpDesk.reset();
      stores.clear();
      links.clear();
      calls.length = 0;
      failures.length = 0;
    },
  };
}
