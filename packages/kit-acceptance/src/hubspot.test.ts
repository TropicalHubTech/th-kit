import { describe, expect, test } from "bun:test";

import { createFakeHubspot } from "@tropicalhub/kit-hubspot";

import { createHubspotAcceptanceStore, DEFAULT_NOTE_ASSOCIATION_TYPE_IDS } from "./hubspot.ts";
import { runAcceptanceHistoryConformance } from "./testing.ts";

runAcceptanceHistoryConformance("hubspot tickets", ({ now }) => {
  const hubspot = createFakeHubspot();
  return {
    store: createHubspotAcceptanceStore(hubspot, { now }),
    prepareRecord: () => hubspot.seed("tickets", { subject: "Acceptance" }),
  };
});

runAcceptanceHistoryConformance("hubspot deals", ({ now }) => {
  const hubspot = createFakeHubspot();
  return {
    store: createHubspotAcceptanceStore(hubspot, { now, objectType: "deals" }),
    prepareRecord: () => hubspot.seed("deals", { dealname: "Acceptance" }),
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
          types: [
            {
              category: "HUBSPOT_DEFINED",
              typeId: DEFAULT_NOTE_ASSOCIATION_TYPE_IDS.tickets,
            },
          ],
        },
      ],
    });
    const target = { slug: "pricing-check", recordId: ticketId };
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
              associationTypeId: DEFAULT_NOTE_ASSOCIATION_TYPE_IDS.tickets,
            },
          ],
        },
      ],
    });
    expect(await store.latest(target)).toEqual(recorded);
  });

  test("records a note on a deal declared by the package target", async () => {
    const hubspot = createFakeHubspot();
    const dealId = hubspot.seed("deals", { dealname: "Pricing review" });
    const store = createHubspotAcceptanceStore(hubspot, {
      now: () => new Date("2026-12-29T19:30:00.000Z"),
    });
    const target = { slug: "pricing-check", recordId: dealId, objectType: "deals" };
    const recorded = await store.record({
      ...target,
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "Values match.",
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
      associations: [
        {
          to: { id: dealId },
          types: [
            {
              associationCategory: "HUBSPOT_DEFINED",
              associationTypeId: DEFAULT_NOTE_ASSOCIATION_TYPE_IDS.deals,
            },
          ],
        },
      ],
    });
    expect(await store.latest(target)).toEqual(recorded);
  });

  test("uses a custom association type for a custom object type", async () => {
    const hubspot = createFakeHubspot();
    const recordId = hubspot.seed("2-12345", { name: "Acceptance" });
    const store = createHubspotAcceptanceStore(hubspot, {
      associationTypeIds: { "2-12345": 999 },
    });
    const target = { slug: "pricing-check", recordId, objectType: "2-12345" };
    await store.record({
      ...target,
      decision: "changes_requested",
      reviewer: "Grace Hopper",
      comment: "Fix the tax column.",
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
      associations: [
        {
          types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 999 }],
        },
      ],
    });
    expect((await store.latest(target))?.decision).toBe("changes_requested");
  });

  test("refuses to record on an object type without a note association type", async () => {
    const hubspot = createFakeHubspot();
    const recordId = hubspot.seed("2-12345", { name: "Acceptance" });
    const store = createHubspotAcceptanceStore(hubspot);
    await expect(
      store.record({
        slug: "pricing-check",
        recordId,
        objectType: "2-12345",
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "",
      }),
    ).rejects.toThrow("associationTypeIds");
  });
});
