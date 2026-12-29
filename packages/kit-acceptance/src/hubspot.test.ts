import { describe, expect, test } from "bun:test";

import { createFakeHubspot } from "@tropicalhub/kit-hubspot";

import { createHubspotAcceptanceStore, NOTE_TO_TICKET_ASSOCIATION_TYPE_ID } from "./hubspot.ts";
import { runAcceptanceStoreConformance } from "./testing.ts";

runAcceptanceStoreConformance("hubspot tickets", ({ now }) => {
  const hubspot = createFakeHubspot();
  return {
    store: createHubspotAcceptanceStore(hubspot, { now }),
    prepareRecord: () => hubspot.seed("tickets", { subject: "Acceptance" }),
  };
});

describe("HubSpot acceptance store", () => {
  test("records a note associated with the ticket and ignores unrelated notes", async () => {
    const hubspot = createFakeHubspot();
    const ticketId = hubspot.seed("tickets", { subject: "Price review" });
    let tick = 0;
    const store = createHubspotAcceptanceStore(hubspot, {
      now: () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000),
    });
    await hubspot.create("notes", {
      properties: { hs_note_body: "A note from another integration", hs_timestamp: "1" },
      associations: [
        {
          id: ticketId,
          types: [{ category: "HUBSPOT_DEFINED", typeId: NOTE_TO_TICKET_ASSOCIATION_TYPE_ID }],
        },
      ],
    });
    const target = { ticket: "pricing-check", recordId: ticketId };
    const recorded = await store.record({
      ...target,
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "Values match.",
      version: "1.2.3",
      commit: "abc1234",
    });
    const noteCall = hubspot.calls.find(
      (call) =>
        call.method === "POST" &&
        call.path.endsWith("/notes") &&
        String(
          (call.body as { properties?: { hs_note_body?: string } })?.properties?.hs_note_body,
        ).includes("[acceptance:pricing-check]"),
    );
    expect(noteCall?.body).toMatchObject({
      properties: {
        hs_note_body: expect.stringContaining("[acceptance:pricing-check]"),
      },
      associations: [
        {
          to: { id: ticketId },
          types: [
            {
              associationCategory: "HUBSPOT_DEFINED",
              associationTypeId: NOTE_TO_TICKET_ASSOCIATION_TYPE_ID,
            },
          ],
        },
      ],
    });
    expect(await store.latest(target)).toEqual(recorded);
  });
});
