import { createFakeHubspot } from "@tropicalhub/kit-hubspot";
import {
  parseAcceptancePackage,
  validateAcceptanceDecisionInput,
} from "@tropicalhub/kit-acceptance";
import { createHubspotAcceptanceStore } from "@tropicalhub/kit-acceptance/hubspot";

export const deliveryPackage = parseAcceptancePackage({
  ticket: "pricing-check",
  title: "Price review",
  summary: "Compare current and new prices before accepting.",
  approvalTarget: { recordId: "123456789" },
  steps: [
    {
      title: "Compare the sample",
      expected: "Only interstate items change.",
      href: "/deals/123",
    },
  ],
  comparison: {
    columns: ["Deal", "Before", "After"],
    rows: [
      ["D-1", "100.00", "104.00"],
      ["D-2", "300.00", "276.00"],
    ],
  },
  evidence: ["Unit tests pass."],
});

export async function recordDeliveryAnswer() {
  const hubspot = createFakeHubspot();
  const ticketId = hubspot.seed("tickets", { subject: "Price review" });
  const store = createHubspotAcceptanceStore(hubspot, {
    now: () => new Date("2026-12-29T19:30:00.000Z"),
  });
  const target = { ticket: deliveryPackage.ticket, recordId: ticketId };
  const parsed = validateAcceptanceDecisionInput({
    decision: "changes_requested",
    reviewer: "Ada Lovelace",
    comment: "Fix the tax column on line 2.",
  });
  if (!parsed.ok) throw new Error("The example answer should be valid.");
  const answer = await store.record({
    ...target,
    ...parsed.value,
    version: "1.0.0",
    commit: "abc1234",
  });
  return { answer, latest: await store.latest(target) };
}
