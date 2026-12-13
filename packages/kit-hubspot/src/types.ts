// The operation contract: what a consumer codes against, whatever serves it (the client or the fake portal).
import type { HelpDesk } from "./help-desk-types.ts";

export type PropertyValue = string | number | boolean | Date | null;

/** `null` clears a property. A `Date` is sent as ISO 8601; for a `date` (day only) property pass `"YYYY-MM-DD"`. */
export type PropertiesInput = Readonly<Record<string, PropertyValue>>;

export interface CrmRecord {
  id: string;
  /** HubSpot sends every value as a string; a requested property without value is null. */
  properties: Record<string, string | null>;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  /** Ids of the associated records, by object type, when `get` asked for them. */
  associations?: Record<string, string[]>;
}

export interface ReadOptions {
  /** Without it HubSpot returns only a few default properties. */
  properties?: readonly string[];
  /** Look the id up in this unique property (for example `email`) instead of the record id. */
  idProperty?: string;
}

export interface GetOptions extends ReadOptions {
  /** Object types whose associated ids come back in `associations`. */
  associations?: readonly string[];
}

export interface BatchGetResult {
  records: CrmRecord[];
  /** Ids that have no record. */
  missing: string[];
}

export type SearchFilter =
  | {
      propertyName: string;
      operator:
        | "EQ"
        | "NEQ"
        | "LT"
        | "LTE"
        | "GT"
        | "GTE"
        | "CONTAINS_TOKEN"
        | "NOT_CONTAINS_TOKEN";
      value: string | number | boolean | Date;
    }
  /** HubSpot requires lowercase values for string properties; enumeration properties are case-sensitive. */
  | { propertyName: string; operator: "IN" | "NOT_IN"; values: readonly (string | number)[] }
  | {
      propertyName: string;
      operator: "BETWEEN";
      value: string | number | Date;
      highValue: string | number | Date;
    }
  | { propertyName: string; operator: "HAS_PROPERTY" | "NOT_HAS_PROPERTY" };

export interface SearchQuery {
  /** Groups are OR'd, filters inside a group are AND'd. At most 5 groups, 6 filters in each, 18 in total. */
  filterGroups?: readonly { filters: readonly SearchFilter[] }[];
  /** Free text over the object's searchable properties. */
  query?: string;
  sort?: { propertyName: string; direction: "ASCENDING" | "DESCENDING" };
  properties?: readonly string[];
  /** 1 to 200. HubSpot's default is 10. */
  limit?: number;
  /** `nextAfter` of the previous page. */
  after?: string;
}

export interface SearchPage {
  records: CrmRecord[];
  total: number;
  nextAfter: string | null;
}

export interface AssociationType {
  category: "HUBSPOT_DEFINED" | "USER_DEFINED" | "INTEGRATOR_DEFINED";
  typeId: number;
}

export interface Association {
  id: string;
  types: (AssociationType & { label: string | null })[];
}

export interface ObjectRef {
  type: string;
  id: string;
}

export interface CreateInput {
  properties: PropertiesInput;
  /** Associate on creation, in the same request. */
  associations?: readonly { id: string; types: readonly AssociationType[] }[];
}

export interface UpsertInput {
  /** A property with unique values. HubSpot does not support partial upserts when it is `email`. */
  idProperty: string;
  id: string;
  properties: PropertiesInput;
}

export type UpsertResult = CrmRecord & { created: boolean };

export interface RawRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path on the API host, starting with `/`, with a date-based version. */
  path: string;
  query?: Readonly<Record<string, string | number | boolean | undefined>>;
  body?: unknown;
  /** Marks a POST that changes nothing (a search, a batch read), so it may be repeated. GET is always a read. */
  read?: boolean;
  /** Only for a legacy path HubSpot gives no date-based replacement for, with the reason written down. It warns. */
  allowLegacy?: { reason: string };
}

export interface AssociationLabel extends AssociationType {
  label: string | null;
}

export interface Hubspot extends HelpDesk {
  get(objectType: string, id: string, options?: GetOptions): Promise<CrmRecord>;
  batchGet(
    objectType: string,
    ids: readonly string[],
    options?: ReadOptions,
  ): Promise<BatchGetResult>;
  search(objectType: string, query?: SearchQuery): Promise<SearchPage>;
  /** Every page of a search. HubSpot stops at 10000 results: beyond that it throws `validation`. */
  searchAll(objectType: string, query?: SearchQuery): AsyncGenerator<CrmRecord, void, void>;
  create(objectType: string, input: CreateInput): Promise<CrmRecord>;
  update(
    objectType: string,
    id: string,
    properties: PropertiesInput,
    options?: { idProperty?: string },
  ): Promise<CrmRecord>;
  upsert(objectType: string, input: UpsertInput): Promise<UpsertResult>;
  /** Moves the record to the recycle bin. */
  archive(objectType: string, id: string): Promise<void>;
  associations: {
    list(from: ObjectRef, toType: string): Promise<Association[]>;
    /** The associations of many records at once, by source id. Records without any are absent from the map. */
    batchList(
      fromType: string,
      toType: string,
      ids: readonly string[],
    ): Promise<Map<string, Association[]>>;
    /** The association types and labels the account defines between two object types. */
    types(fromType: string, toType: string): Promise<AssociationLabel[]>;
    /** Without `types` it creates HubSpot's default association. */
    create(from: ObjectRef, to: ObjectRef, types?: readonly AssociationType[]): Promise<void>;
    /** Removes every association between the two records. */
    remove(from: ObjectRef, to: ObjectRef): Promise<void>;
  };
  /** Any other endpoint, with the same auth, retries and errors. Legacy paths are refused. */
  request<T = unknown>(request: RawRequest): Promise<T>;
}
