// The decision store on a HubSpot record of any CRM object type: each answer is a note associated with the record on
// creation, and the latest note written by this format is the current answer. Notes from other sources on the same
// record are ignored.

import type { Hubspot } from "@tropicalhub/kit-hubspot";

import {
  formatAcceptanceDecisionNote,
  parseAcceptanceDecisionNote,
  type AcceptanceDecision,
  type AcceptanceNoteLabels,
} from "./decision.ts";
import type { AcceptanceHistoryStore, AcceptanceStoreTarget } from "./store.ts";

/** HubSpot's default note associations, by object type. Custom objects need their own type id. */
export const DEFAULT_NOTE_ASSOCIATION_TYPE_IDS = {
  tickets: 228,
  deals: 214,
  contacts: 202,
  companies: 190,
} as const;

const BODY_PROPERTY = "hs_note_body";
const TIMESTAMP_PROPERTY = "hs_timestamp";

export interface HubspotAcceptanceStoreOptions {
  /** Labels used to write and read the note; pass the same labels to both directions. */
  labels?: Partial<AcceptanceNoteLabels>;
  /** Object type used when the target does not declare one: `tickets`, `deals`, `contacts`, `companies` or a custom type. Defaults to `tickets`. */
  objectType?: string;
  /** Note association type ids by object type; merged over the defaults for tickets, deals, contacts and companies. */
  associationTypeIds?: Record<string, number>;
  /** Clock used for the note timestamp and `recordedAt`; useful in tests. */
  now?: () => Date;
}

function noteInstant(value: string | null | undefined, fallback: string): string {
  if (!value?.trim()) return fallback;
  const trimmed = value.trim();
  const date = /^\d+$/.test(trimmed) ? new Date(Number(trimmed)) : new Date(trimmed);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

/**
 * An `AcceptanceHistoryStore` on records of a HubSpot account. Reads the record's notes, keeps the ones written by this
 * package format, and records a new answer as a note associated with the record. It publishes no version: compare
 * `latest().version` with the version on screen.
 */
export function createHubspotAcceptanceStore(
  hubspot: Hubspot,
  options: HubspotAcceptanceStoreOptions = {},
): AcceptanceHistoryStore {
  const labels = options.labels;
  const defaultObjectType = options.objectType ?? "tickets";
  const associationTypes: Record<string, number> = {
    ...DEFAULT_NOTE_ASSOCIATION_TYPE_IDS,
    ...options.associationTypeIds,
  };
  const now = options.now ?? (() => new Date());
  const objectTypeOf = (target: { objectType?: string }) => target.objectType ?? defaultObjectType;
  /** The answers of the package on the record, in the order HubSpot lists their notes. */
  const answersOf = async (target: AcceptanceStoreTarget): Promise<AcceptanceDecision[]> => {
    const linked = await hubspot.associations.list(
      { type: objectTypeOf(target), id: target.recordId },
      "notes",
    );
    if (linked.length === 0) return [];
    const { records } = await hubspot.batchGet(
      "notes",
      linked.map((association) => association.id),
      { properties: [BODY_PROPERTY, TIMESTAMP_PROPERTY] },
    );
    const answers: AcceptanceDecision[] = [];
    for (const record of records) {
      const fallback = record.createdAt || record.updatedAt || new Date(0).toISOString();
      const recordedAt = noteInstant(record.properties[TIMESTAMP_PROPERTY], fallback);
      const parsed = parseAcceptanceDecisionNote(
        target.slug,
        record.properties[BODY_PROPERTY],
        recordedAt,
        labels ? { labels } : {},
      );
      if (parsed) answers.push(parsed);
    }
    return answers;
  };
  return {
    async latest(target) {
      const answers = await answersOf(target);
      answers.sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
      return answers[0] ?? null;
    },
    async history(target) {
      const answers = await answersOf(target);
      return answers.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
    },
    async record(input) {
      const instant = now();
      if (Number.isNaN(instant.getTime()))
        throw new Error("HubspotAcceptanceStore: now() is a valid date.");
      const objectType = objectTypeOf(input);
      const associationTypeId = associationTypes[objectType];
      if (
        associationTypeId === undefined ||
        !Number.isInteger(associationTypeId) ||
        associationTypeId <= 0
      ) {
        throw new Error(
          `HubspotAcceptanceStore: no note association type for object type "${objectType}"; pass associationTypeIds.`,
        );
      }
      const recordedAt = instant.toISOString();
      const body = formatAcceptanceDecisionNote(
        {
          slug: input.slug,
          decision: input.decision,
          reviewer: input.reviewer,
          comment: input.comment,
          recordedAt,
          ...(input.version === undefined ? {} : { version: input.version }),
          ...(input.commit === undefined ? {} : { commit: input.commit }),
        },
        labels ? { labels } : {},
      );
      await hubspot.create("notes", {
        properties: {
          [TIMESTAMP_PROPERTY]: String(instant.getTime()),
          [BODY_PROPERTY]: body,
        },
        associations: [
          {
            id: input.recordId,
            types: [{ category: "HUBSPOT_DEFINED", typeId: associationTypeId }],
          },
        ],
      });
      return {
        decision: input.decision,
        reviewer: input.reviewer,
        comment: input.comment,
        recordedAt,
        ...(input.version === undefined ? {} : { version: input.version }),
        ...(input.commit === undefined ? {} : { commit: input.commit }),
      };
    },
  };
}
