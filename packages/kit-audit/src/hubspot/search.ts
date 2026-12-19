/** Finds objects whose audit record has errors, with the HubSpot search API. */
import { decodeAuditValue } from "./codec.ts";
import type { HubspotRequest } from "./hubspot-client.ts";
import { parseAuditLog, sessionsOf } from "./model.ts";
import type { AuditFormatProfile } from "./profile.ts";
import { readSessionTelemetry } from "./telemetry.ts";

/** Objects asked per HubSpot search page. */
export const SEARCH_PAGE_SIZE = 100;
/** Pages scanned at most, whatever the limit: the search API is rate limited. */
export const SEARCH_MAX_PAGES = 50;
/** The `IN` filter of HubSpot takes up to this many values. */
export const SEARCH_MAX_IDS = 100;

/** Options of `searchAuditObjects`. */
export type AuditSearchOptions = {
  /** HubSpot object type to search (`deals`, ...). Required. */
  objectType: string;
  /** Property that holds the record. Required. */
  property: string;
  /** Property with the last change time (`hs_lastmodifieddate` on deals). Default: `hs_lastmodifieddate`. */
  modifiedProperty?: string;
  /** Only objects changed at or after this time (ms since epoch). Default: no time filter. */
  sinceMs?: number;
  /** Only these object ids (at most `SEARCH_MAX_IDS`). Default: all objects. */
  ids?: readonly string[];
  /** Keep only objects with at least one session with an error. Default: `false`. */
  errorsOnly?: boolean;
  /** Keep only objects whose record has device telemetry (`disp`, `bench` or `saude` lines). Default: `false`. */
  telemetryOnly?: boolean;
  /** Called for each object kept, with its decoded record text; the result still holds counts only. */
  onRecord?: (record: AuditSearchRecord) => void;
  /** Most objects to return. Required. */
  limit: number;
  /** Most pages scanned. Default: `SEARCH_MAX_PAGES` (50). */
  maxPages?: number;
  /** Deadline of each search call, in ms. Default: the client default (none). */
  timeoutMs?: number;
};

/** A kept object with its decoded record, handed to `onRecord`. */
export type AuditSearchRecord = {
  /** HubSpot object id. */
  objectId: string;
  /** Decoded record text (plain, never compressed). */
  text: string;
  /** Raw value of the modified property, when HubSpot returned it. */
  modifiedAt: string | null;
};

/** An object whose record matched the search; holds counts only, never event text. */
export type AuditSearchHit = {
  /** HubSpot object id. */
  objectId: string;
  /** Number of sessions in the record. */
  sessions: number;
  /** Number of sessions with at least one error. */
  errorSessions: number;
  /** Sum of the errors of those sessions. */
  errors: number;
  /** Raw value of the modified property, when HubSpot returned it. */
  modifiedAt: string | null;
};

/** Outcome of `searchAuditObjects`. */
export type AuditSearchResult = {
  /** Matching objects, most recently changed first. */
  objects: AuditSearchHit[];
  /** Objects read, whether kept or not. */
  scanned: number;
  /** Objects whose compressed value could not be read. */
  unreadable: number;
  /** There were more matches than the limit or the page cap allowed. */
  truncated: boolean;
};

type SearchPage = {
  results?: Array<{ id?: string; properties?: Record<string, unknown> }>;
  paging?: { next?: { after?: string } };
};

/**
 * Finds HubSpot objects whose audit record matches the options, with the
 * search API. Reads only the record and modified properties; returns counts, not event text.
 */
export async function searchAuditObjects(
  request: HubspotRequest,
  profile: AuditFormatProfile,
  options: AuditSearchOptions,
): Promise<AuditSearchResult> {
  const modifiedProperty = options.modifiedProperty ?? "hs_lastmodifieddate";
  const filters: object[] = [{ propertyName: options.property, operator: "HAS_PROPERTY" }];
  if (options.sinceMs !== undefined) {
    filters.push({
      propertyName: modifiedProperty,
      operator: "GTE",
      value: String(options.sinceMs),
    });
  }
  if (options.ids !== undefined) {
    filters.push({
      propertyName: "hs_object_id",
      operator: "IN",
      values: [...options.ids],
    });
  }
  const maxPages = options.maxPages ?? SEARCH_MAX_PAGES;
  const result: AuditSearchResult = {
    objects: [],
    scanned: 0,
    unreadable: 0,
    truncated: false,
  };
  let after: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const body = (await request(
      "post",
      `/crm/v3/objects/${encodeURIComponent(options.objectType)}/search`,
      {
        filterGroups: [{ filters }],
        properties: [options.property, modifiedProperty],
        sorts: [{ propertyName: modifiedProperty, direction: "DESCENDING" }],
        limit: SEARCH_PAGE_SIZE,
        ...(after === undefined ? {} : { after }),
      },
      options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
    )) as SearchPage | undefined;

    for (const object of body?.results ?? []) {
      if (object.id === undefined) continue;
      if (result.objects.length >= options.limit) {
        result.truncated = true;
        return result;
      }
      result.scanned += 1;
      const stored = object.properties?.[options.property];
      const decoded = decodeAuditValue(stored == null ? "" : String(stored), profile);
      if (decoded === null) {
        result.unreadable += 1;
        continue;
      }
      const sessions = sessionsOf(parseAuditLog(decoded, profile));
      const errorSessions = sessions.filter((session) => session.errors > 0);
      if (options.errorsOnly && errorSessions.length === 0) continue;
      if (options.telemetryOnly && readSessionTelemetry(decoded, profile).length === 0) {
        continue;
      }
      const modified = object.properties?.[modifiedProperty];
      options.onRecord?.({
        objectId: object.id,
        text: decoded,
        modifiedAt: modified == null ? null : String(modified),
      });
      result.objects.push({
        objectId: object.id,
        sessions: sessions.length,
        errorSessions: errorSessions.length,
        errors: errorSessions.reduce((sum, session) => sum + session.errors, 0),
        modifiedAt: modified == null ? null : String(modified),
      });
    }

    after = body?.paging?.next?.after;
    if (after === undefined) return result;
  }
  result.truncated = true;
  return result;
}
