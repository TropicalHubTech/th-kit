// The decision store on a HubSpot ticket: each answer is a note on the ticket, associated on creation, and the latest
// note written by this format is the current answer. Notes from other sources on the same ticket are ignored.

import type { Hubspot } from "@tropicalhub/kit-hubspot";

import {
  formatAcceptanceDecisionNote,
  parseAcceptanceDecisionNote,
  type AcceptanceDecision,
  type AcceptanceNoteLabels,
} from "./decision.ts";
import type { AcceptanceDecisionStore } from "./store.ts";

/** HubSpot's default association from a note to a ticket. */
export const NOTE_TO_TICKET_ASSOCIATION_TYPE_ID = 228;

const BODY_PROPERTY = "hs_note_body";
const TIMESTAMP_PROPERTY = "hs_timestamp";

export interface HubspotAcceptanceStoreOptions {
  /** Labels used to write and read the note; pass the same labels to both directions. */
  labels?: Partial<AcceptanceNoteLabels>;
  /** Defaults to HubSpot's default note-to-ticket association. */
  associationTypeId?: number;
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
 * A `AcceptanceDecisionStore` on tickets of a HubSpot account. Reads the ticket's notes, keeps the latest one written by
 * this package format, and records a new answer as a note associated with the ticket.
 */
export function createHubspotAcceptanceStore(
  hubspot: Hubspot,
  options: HubspotAcceptanceStoreOptions = {},
): AcceptanceDecisionStore {
  const labels = options.labels;
  const associationTypeId = options.associationTypeId ?? NOTE_TO_TICKET_ASSOCIATION_TYPE_ID;
  const now = options.now ?? (() => new Date());
  return {
    async latest(target) {
      const linked = await hubspot.associations.list(
        { type: "tickets", id: target.recordId },
        "notes",
      );
      if (linked.length === 0) return null;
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
          target.ticket,
          record.properties[BODY_PROPERTY],
          recordedAt,
          labels ? { labels } : {},
        );
        if (parsed) answers.push(parsed);
      }
      answers.sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
      return answers[0] ?? null;
    },
    async record(input) {
      const instant = now();
      if (Number.isNaN(instant.getTime()))
        throw new Error("HubspotAcceptanceStore: now() is a valid date.");
      const recordedAt = instant.toISOString();
      const body = formatAcceptanceDecisionNote(
        {
          ticket: input.ticket,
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
