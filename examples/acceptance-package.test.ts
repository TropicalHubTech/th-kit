import { describe, expect, test } from "bun:test";

import { deliveryPackage, recordDeliveryAnswer } from "./acceptance-package.ts";

describe("a acceptance package on a fake HubSpot ticket", () => {
  test("records the changes requested answer and reads it back", async () => {
    const { answer, latest } = await recordDeliveryAnswer();
    expect(deliveryPackage.ticket).toBe("pricing-check");
    expect(answer.decision).toBe("changes_requested");
    expect(answer.comment).toBe("Fix the tax column on line 2.");
    expect(latest).toEqual(answer);
  });
});
