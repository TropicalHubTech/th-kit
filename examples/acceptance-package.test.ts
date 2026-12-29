import { describe, expect, test } from "bun:test";

import { deliveryPackage, recordDeliveryAnswer } from "./acceptance-package.ts";

describe("an acceptance package on a fake HubSpot deal", () => {
  test("records the changes requested answer and reads it back", async () => {
    const { answer, latest } = await recordDeliveryAnswer();
    expect(deliveryPackage.slug).toBe("pricing-check");
    expect(deliveryPackage.origin.kind).toBe("call");
    expect(deliveryPackage.sections?.map((section) => section.type)).toEqual(["text", "diff"]);
    expect(answer.decision).toBe("changes_requested");
    expect(answer.comment).toBe("Fix the tax column on line 2.");
    expect(latest).toEqual(answer);
  });
});
