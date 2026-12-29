import { createFakeHubspot } from "@tropicalhub/kit-hubspot";
import {
  parseAcceptancePackage,
  validateAcceptanceDecisionInput,
} from "@tropicalhub/kit-acceptance";
import { createHubspotAcceptanceStore } from "@tropicalhub/kit-acceptance/hubspot";

export const deliveryPackage = parseAcceptancePackage({
  slug: "pricing-check",
  title: "Price review",
  summary: "Compare current and new prices before accepting.",
  origin: { kind: "call", reference: "call-pricing-2026-12", url: "https://example.com/calls/1" },
  approvalTarget: { recordId: "123456789", objectType: "deals" },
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
  sections: [
    {
      type: "text",
      title: "Risk",
      body: "Only interstate deals change; intrastate prices stay the same.",
      tone: "warning",
    },
    {
      type: "diff",
      title: "Dry-run of the new tax payload",
      language: "json",
      before: '{"tax":10}',
      after: '{"tax":12}',
    },
  ],
  evidence: ["Unit tests pass."],
});

export async function recordDeliveryAnswer() {
  const hubspot = createFakeHubspot();
  const dealId = hubspot.seed("deals", { dealname: "Price review" });
  const store = createHubspotAcceptanceStore(hubspot, {
    now: () => new Date("2026-12-29T19:30:00.000Z"),
  });
  const target = {
    slug: deliveryPackage.slug,
    recordId: dealId,
    ...(deliveryPackage.approvalTarget.objectType === undefined
      ? {}
      : { objectType: deliveryPackage.approvalTarget.objectType }),
  };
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
