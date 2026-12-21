// The client of the HubSpot REST API: date-versioned paths only. The CRM records, their associations and `request` are here;
// the help desk, pipelines, properties, owners and files are composed from their modules over the same transport.
import { createConversations } from "./conversations.ts";
import { createSetup } from "./crm-setup.ts";
import { HubspotError } from "./errors.ts";
import { createFiles } from "./files.ts";
import { requestAccess } from "./operations.ts";
import {
  createTransport,
  cursorGuard,
  failure,
  invalid,
  isObject,
  label,
  nextCursor,
  redactedPath,
  unreadable,
  type Call,
  type HubspotOptions,
} from "./transport.ts";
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
import { describeEnd, PINNED_API_VERSION, versionEnd } from "./versions.ts";

export type { HubspotFetch, HubspotOptions } from "./transport.ts";

/** Limits of the CRM search and batch endpoints. */
const SEARCH_PAGE_MAX = 200;
const SEARCH_RESULTS_MAX = 10_000;
const SEARCH_BODY_MAX = 3_000;
const SEARCH_GROUPS_MAX = 5;
const SEARCH_GROUP_FILTERS_MAX = 6;
const SEARCH_FILTERS_MAX = 18;
const BATCH_MAX = 100;
/** The batch read of associations takes more inputs than the batch read of records. */
const ASSOCIATION_BATCH_MAX = 1_000;
const ASSOCIATION_PAGE = 500;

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

/** The associations of a record read with `associations`, by object type: the ids it came with, and whether there are more. */
function associatedIds(value: unknown): { type: string; ids: string[]; isPartial: boolean }[] {
  if (!isObject(value)) return [];
  return Object.entries(value).map(([type, list]) => {
    const results = isObject(list) && Array.isArray(list.results) ? list.results : [];
    const ids = results.flatMap((entry) =>
      isObject(entry) && typeof entry.id === "string" ? [entry.id] : [],
    );
    return { type, ids: unique(ids), isPartial: isObject(list) && nextCursor(list) !== null };
  });
}

const unique = (ids: string[]): string[] => [...new Set(ids)];

/** The name a type was asked by, for the one HubSpot answered with: it writes `line_items` as "line items". */
function askedType(answered: string, asked: readonly string[]): string {
  const plain = (type: string) => type.toLowerCase().replaceAll(" ", "_");
  return (
    asked.find((type) => plain(type) === plain(answered)) ??
    (asked.length === 1 ? (asked[0] as string) : answered)
  );
}

/** One association of a listing: the record it points at and its types. */
function toAssociation(entry: unknown, call: Call, status: number): Association {
  if (!isObject(entry) || entry.toObjectId === undefined) throw unreadable(call, status);
  const types = Array.isArray(entry.associationTypes) ? entry.associationTypes : [];
  return {
    id: String(entry.toObjectId),
    types: types.filter(isObject).map((type) => ({
      category: type.category as AssociationType["category"],
      typeId: Number(type.typeId),
      label: typeof type.label === "string" ? type.label : null,
    })),
  };
}

/** The HubSpot CRM and help desk over its REST API. Create one per process: warnings are once per client. */
export function createHubspot(options: HubspotOptions): Hubspot {
  const transport = createTransport(options);
  const { base, prefix, now, urlOf, prepare, send, object, warnOnce, warnIfEnding } = transport;

  warnIfEnding(
    PINNED_API_VERSION,
    `the typed operations use HubSpot API ${PINNED_API_VERSION}`,
    "upgrade @tropicalhub/kit-hubspot to a release pinned on a newer date version",
  );

  async function record(call: Call): Promise<CrmRecord> {
    const answer = await send(call);
    return toRecord(answer.body, call, answer.status);
  }

  const readQuery = (read: ReadOptions) => ({
    properties: read.properties?.length ? read.properties.join(",") : undefined,
    idProperty: read.idProperty,
  });

  async function search(
    type: string,
    query: SearchQuery = {},
    name: "search" | "searchAll" = "search",
  ): Promise<SearchPage> {
    const operation = label("search", type);
    const call = prepare(name, {
      label: operation,
      params: { objectType: type },
      body: searchBody(query, operation),
    });
    const answer = await send(call);
    const { body } = answer;
    if (!isObject(body) || !Array.isArray(body.results)) throw unreadable(call, answer.status);
    return {
      records: body.results.map((entry) => toRecord(entry, call, answer.status)),
      total: typeof body.total === "number" ? body.total : body.results.length,
      nextAfter: nextCursor(body),
    };
  }

  const recordParams = (ref: ObjectRef) => ({ objectType: ref.type, id: ref.id });

  async function listAssociations(from: ObjectRef, toType: string): Promise<Association[]> {
    const operation = label("associations.list", from.type, toType);
    const guardCursor = cursorGuard(operation);
    const found: Association[] = [];
    let after: string | undefined;
    do {
      const call = prepare("associations.list", {
        label: operation,
        params: { ...recordParams(from), toType },
        query: { limit: ASSOCIATION_PAGE, after },
      });
      const answer = await send(call);
      const { body } = answer;
      if (!isObject(body) || !Array.isArray(body.results)) throw unreadable(call, answer.status);
      found.push(...body.results.map((entry) => toAssociation(entry, call, answer.status)));
      after = nextCursor(body) ?? undefined;
      if (after !== undefined) guardCursor(after);
    } while (after !== undefined);
    return found;
  }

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
    const fix = plan.pattern === null ? plan.note : `use ${plan.pattern} (${shape})`;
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
      const call = prepare("get", {
        label: operation,
        params: { objectType: type, id },
        query: {
          ...readQuery(read),
          associations: read.associations?.length ? read.associations.join(",") : undefined,
        },
      });
      const answer = await send(call);
      const found = toRecord(answer.body, call, answer.status);
      if (!read.associations?.length) return found;
      const associations: Record<string, string[]> = {};
      for (const linked of associatedIds(isObject(answer.body) && answer.body.associations)) {
        // A record comes with the first page of its associations only: the listing has them all.
        const all = linked.isPartial
          ? await listAssociations(
              { type, id: found.id },
              askedType(linked.type, read.associations),
            )
          : undefined;
        associations[linked.type] = all ? unique(all.map((entry) => entry.id)) : linked.ids;
      }
      return { ...found, associations };
    },

    async batchGet(type, ids, read = {}) {
      const operation = label("batchGet", type);
      const wanted = [...new Set(ids)];
      const { idProperty } = read;
      const properties = [
        ...new Set([...(read.properties ?? []), ...(idProperty ? [idProperty] : [])]),
      ];
      const records: CrmRecord[] = [];
      for (let start = 0; start < wanted.length; start += BATCH_MAX) {
        const call = prepare("batchGet", {
          label: operation,
          params: { objectType: type },
          body: {
            inputs: wanted.slice(start, start + BATCH_MAX).map((id) => ({ id })),
            ...(properties.length > 0 ? { properties } : {}),
            ...(idProperty ? { idProperty } : {}),
          },
        });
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

    search: (type, query) => search(type, query),

    async *searchAll(type, query = {}) {
      // A search returns 10000 results at most, so it cannot need more pages than that.
      const guardCursor = cursorGuard(label("search", type), SEARCH_RESULTS_MAX);
      let after = query.after;
      do {
        const page = await search(
          type,
          { limit: SEARCH_PAGE_MAX, ...query, ...(after === undefined ? {} : { after }) },
          "searchAll",
        );
        yield* page.records;
        after = page.nextAfter ?? undefined;
        if (after !== undefined) guardCursor(after);
      } while (after !== undefined);
    },

    async create(type, input) {
      const operation = label("create", type);
      return record(
        prepare("create", {
          label: operation,
          params: { objectType: type },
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
        }),
      );
    },

    async update(type, id, properties, update = {}) {
      const operation = label("update", type);
      return record(
        prepare("update", {
          label: operation,
          params: { objectType: type, id },
          query: { idProperty: update.idProperty },
          body: { properties: serialize(properties, operation) },
        }),
      );
    },

    async upsert(type, input) {
      const operation = label("upsert", type);
      const call = prepare("upsert", {
        label: operation,
        params: { objectType: type },
        body: {
          inputs: [
            {
              idProperty: input.idProperty,
              id: input.id,
              properties: serialize(input.properties, operation),
            },
          ],
        },
      });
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
      await send(prepare("archive", { label: operation, params: { objectType: type, id } }));
    },

    associations: {
      list: listAssociations,

      async batchList(fromType, toType, ids) {
        const operation = label("associations.batchList", fromType, toType);
        const found = new Map<string, Association[]>();
        // A record with more associations than one answer holds comes back with its own cursor, and has its own page limit.
        const guards = new Map<string, (after: string) => void>();
        let pending: { id: string; after?: string }[] = [...new Set(ids)].map((id) => ({ id }));
        while (pending.length > 0) {
          const call = prepare("associations.batchList", {
            label: operation,
            params: { fromType, toType },
            body: { inputs: pending.slice(0, ASSOCIATION_BATCH_MAX) },
          });
          const answer = await send(call);
          const { body } = answer;
          if (!isObject(body) || !Array.isArray(body.results))
            throw unreadable(call, answer.status);
          // A record without associations arrives as an OBJECT_NOT_FOUND error; any other error fails the call.
          const other = (Array.isArray(body.errors) ? body.errors : []).find(
            (error) => !isObject(error) || error.category !== "OBJECT_NOT_FOUND",
          );
          if (other !== undefined) throw failure(call, { ...answer, body: other });
          pending = pending.slice(ASSOCIATION_BATCH_MAX);
          for (const result of body.results) {
            if (!isObject(result) || !isObject(result.from) || !Array.isArray(result.to))
              throw unreadable(call, answer.status);
            const id = String(result.from.id);
            found.set(id, [
              ...(found.get(id) ?? []),
              ...result.to.map((entry) => toAssociation(entry, call, answer.status)),
            ]);
            const after = nextCursor(result);
            if (after !== null) {
              const guardCursor = guards.get(id) ?? cursorGuard(operation);
              guards.set(id, guardCursor);
              guardCursor(after);
              pending.push({ id, after });
            }
          }
        }
        return found;
      },

      async types(fromType, toType) {
        const operation = label("associations.types", fromType, toType);
        const { call, status, body } = await object("associations.types", {
          label: operation,
          params: { fromType, toType },
        });
        if (!Array.isArray(body.results)) throw unreadable(call, status);
        return body.results.filter(isObject).map((type) => ({
          category: type.category as AssociationType["category"],
          typeId: Number(type.typeId),
          label: typeof type.label === "string" ? type.label : null,
        }));
      },

      async create(from, to, types) {
        const operation = label("associations.create", from.type, to.type);
        const params = { ...recordParams(from), toType: to.type, toId: to.id };
        await send(
          prepare("associations.create", {
            label: operation,
            params,
            ...(types?.length
              ? { body: types.map(wireType) }
              : {
                  path: `/crm/objects/${PINNED_API_VERSION}/{objectType}/{id}/associations/default/{toType}/{toId}`,
                }),
          }),
        );
      },

      async remove(from, to) {
        const operation = label("associations.remove", from.type, to.type);
        await send(
          prepare("associations.remove", {
            label: operation,
            params: { ...recordParams(from), toType: to.type, toId: to.id },
          }),
        );
      },
    },

    ...createConversations(transport),
    ...createSetup(transport),
    ...createFiles(transport),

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
        read: requestAccess(request) === "read",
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
