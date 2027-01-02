import { describe, expect, test } from "bun:test";

import {
  DEFAULT_ACCEPTANCE_NOTE_LABELS,
  formatAcceptanceDate,
  formatAcceptanceDecisionNote,
  isSafeAcceptanceHref,
  parseAcceptanceDecisionNote,
  parseAcceptancePackage,
  validateAcceptanceDecisionInput,
  AcceptanceErrorCode,
  AcceptancePackageError,
} from "./index.ts";
import { createMemoryAcceptanceStore } from "./store.ts";
import { runAcceptanceVersionedConformance } from "./testing.ts";

function validPackage(): Record<string, unknown> {
  return {
    slug: "pricing-check",
    title: "Price review",
    summary: "The new pricing rule considers the delivery unit and taxes.",
    origin: {
      kind: "call",
      reference: "call-2026-12-29",
      url: "https://example.com/calls/1",
    },
    approvalTarget: {
      recordId: "123456789",
      objectType: "deals",
      url: "https://example.com/deals/123456789",
    },
    steps: [
      {
        title: "Compare the sample",
        expected: "Only interstate items change.",
        href: "/deals/123",
        hrefLabel: "Open the deal",
      },
    ],
    comparison: {
      columns: ["Deal", "Before", "After"],
      rows: [["D-1", "100.00", 104]],
    },
    evidence: ["Unit tests pass."],
  };
}

describe("parseAcceptancePackage", () => {
  test("accepts a valid package and keeps optional fields", () => {
    const pkg = parseAcceptancePackage(validPackage());
    expect(pkg.slug).toBe("pricing-check");
    expect(pkg.approvalTarget.recordId).toBe("123456789");
    expect(pkg.steps[0]?.href).toBe("/deals/123");
    expect(pkg.comparison?.rows[0]?.[2]).toBe(104);
  });

  test("keeps the observed outcome of a prepared check and the description of a prepared link", () => {
    const raw = validPackage();
    raw.steps = [
      {
        title: "Zero price is accepted",
        description: "Sent a sample quotation with a zero-price line.",
        expected: "The screen allows sending to SAP.",
        observed: "The create button stays enabled with a zero-price line.",
        status: "passed",
        href: "/deals/123",
      },
    ];
    raw.links = [
      {
        label: "Open the sample",
        href: "https://example.com/deals/123",
        description: "Zero-price line in the quotation tab.",
      },
    ];
    const pkg = parseAcceptancePackage(raw);
    expect(pkg.steps[0]).toMatchObject({
      status: "passed",
      observed: "The create button stays enabled with a zero-price line.",
    });
    expect(pkg.links?.[0]?.description).toBe("Zero-price line in the quotation tab.");
    raw.steps = [{ title: "Step", expected: "Something", status: "done" }];
    try {
      parseAcceptancePackage(raw);
      throw new Error("expected AcceptancePackageError");
    } catch (error) {
      expect(error).toBeInstanceOf(AcceptancePackageError);
      expect((error as AcceptancePackageError).issues).toContain(
        "steps[0].status is passed, attention or pending.",
      );
    }
  });

  test("refuses dangerous links, a bad record id and missing required fields", () => {
    const raw = validPackage();
    raw.steps = [{ title: "Step", expected: "Something", href: "javascript:alert(1)" }];
    raw.approvalTarget = { recordId: " " };
    expect(() => parseAcceptancePackage(raw)).toThrow(AcceptancePackageError);
    try {
      parseAcceptancePackage(raw);
    } catch (error) {
      const issues = (error as AcceptancePackageError).issues;
      expect(issues.some((issue) => issue.includes("steps[0].href"))).toBe(true);
      expect(issues.some((issue) => issue.includes("approvalTarget.recordId"))).toBe(true);
    }
  });

  test("refuses a bad slug, an empty step list and a table with extra cells", () => {
    const raw = validPackage();
    raw.slug = "Bad Ticket";
    raw.steps = [];
    raw.comparison = { columns: ["A", "B"], rows: [["1", "2", "3"]] };
    expect(() => parseAcceptancePackage(raw)).toThrow(AcceptancePackageError);
  });

  test("accepts non-ticket origins and refuses a missing or malformed origin", () => {
    const raw = validPackage();
    raw.origin = { kind: "email", reference: "thread-42" };
    expect(parseAcceptancePackage(raw).origin).toEqual({
      kind: "email",
      reference: "thread-42",
    });
    raw.origin = { kind: "Bad Origin", reference: "", url: "javascript:alert(1)" };
    try {
      parseAcceptancePackage(raw);
      throw new Error("expected AcceptancePackageError");
    } catch (error) {
      const issues = (error as AcceptancePackageError).issues;
      expect(issues.some((issue) => issue.includes("origin.kind"))).toBe(true);
      expect(issues.some((issue) => issue.includes("origin.reference"))).toBe(true);
      expect(issues.some((issue) => issue.includes("origin.url"))).toBe(true);
    }
    delete raw.origin;
    expect(() => parseAcceptancePackage(raw)).toThrow(AcceptancePackageError);
  });

  test("accepts dynamic sections for any delivery", () => {
    const raw = validPackage();
    raw.sections = [
      { type: "text", title: "Risk", body: "Only interstate deals change.", tone: "warning" },
      { type: "list", title: "Checklist", items: ["Check A", "Check B"], ordered: true },
      {
        type: "table",
        title: "Rules",
        columns: ["Situation", "Result"],
        rows: [["Open", "Preview is up"]],
      },
      { type: "metrics", title: "Impact", items: [{ label: "Deals", value: 24 }] },
      { type: "code", title: "Response", language: "json", code: '{"ok":true}' },
      {
        type: "diff",
        title: "Dry-run",
        language: "json",
        before: '{"tax":10}',
        after: '{"tax":12}',
      },
      {
        type: "media",
        title: "Before and after",
        items: [
          { src: "/validation/before.png", alt: "Old screen" },
          { src: "https://example.com/after.png", alt: "New screen", kind: "image" },
        ],
      },
      { type: "custom", kind: "impact-report", title: "Custom", data: { rows: 2 } },
    ];
    const pkg = parseAcceptancePackage(raw);
    expect(pkg.sections?.map((section) => section.type)).toEqual([
      "text",
      "list",
      "table",
      "metrics",
      "code",
      "diff",
      "media",
      "custom",
    ]);
  });

  test("refuses malformed sections and unsafe media links", () => {
    const raw = validPackage();
    raw.sections = [
      { type: "unknown", title: "Bad" },
      { type: "text", body: "" },
      { type: "media", items: [{ src: "javascript:alert(1)", alt: "Bad" }] },
      { type: "custom", kind: "Bad Kind", data: { ok: true } },
      { type: "metrics", items: [{ label: "Deals", value: Number.NaN }] },
    ];
    try {
      parseAcceptancePackage(raw);
      throw new Error("expected AcceptancePackageError");
    } catch (error) {
      const issues = (error as AcceptancePackageError).issues;
      expect(issues.some((issue) => issue.includes("sections[0].type"))).toBe(true);
      expect(issues.some((issue) => issue.includes("sections[1].body"))).toBe(true);
      expect(issues.some((issue) => issue.includes("sections[2].items[0].src"))).toBe(true);
      expect(issues.some((issue) => issue.includes("sections[3].kind"))).toBe(true);
      expect(issues.some((issue) => issue.includes("sections[4].items[0].value"))).toBe(true);
    }
  });

  test("refuses a malformed approvalTarget objectType", () => {
    const raw = validPackage();
    raw.approvalTarget = { recordId: "123", objectType: "Bad Type" };
    try {
      parseAcceptancePackage(raw);
      throw new Error("expected AcceptancePackageError");
    } catch (error) {
      expect(
        (error as AcceptancePackageError).issues.some((issue) =>
          issue.includes("approvalTarget.objectType"),
        ),
      ).toBe(true);
    }
  });

  test("isSafeAcceptanceHref allows relative paths and https only", () => {
    expect(isSafeAcceptanceHref("/deals/1")).toBe(true);
    expect(isSafeAcceptanceHref("https://example.com/report")).toBe(true);
    expect(isSafeAcceptanceHref("//evil.example/path")).toBe(false);
    expect(isSafeAcceptanceHref("http://example.com")).toBe(false);
    expect(isSafeAcceptanceHref("javascript:alert(1)")).toBe(false);
  });
});

describe("validateAcceptanceDecisionInput", () => {
  test("normalizes text and accepts approval without a comment", () => {
    expect(
      validateAcceptanceDecisionInput({
        decision: "approved",
        reviewer: "  Ada Lovelace ",
        comment: "  ",
      }),
    ).toEqual({
      ok: true,
      value: { decision: "approved", reviewer: "Ada Lovelace", comment: "" },
    });
  });

  test("requires a reason for changes and a reviewer name", () => {
    const result = validateAcceptanceDecisionInput({
      decision: "changes_requested",
      reviewer: "",
      comment: "",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.reviewer).toBe(AcceptanceErrorCode.ReviewerRequired);
      expect(result.fieldErrors.comment).toBe(AcceptanceErrorCode.CommentRequired);
    }
  });

  test("refuses a reviewer outside the package list when one is given", () => {
    const reviewers = ["Ada Lovelace", "Grace Hopper"];
    expect(
      validateAcceptanceDecisionInput(
        { decision: "approved", reviewer: " ada lovelace ", comment: "" },
        { reviewers },
      ),
    ).toEqual({
      ok: true,
      value: { decision: "approved", reviewer: "ada lovelace", comment: "" },
    });
    const refused = validateAcceptanceDecisionInput(
      { decision: "approved", reviewer: "Alan Turing", comment: "" },
      { reviewers },
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.fieldErrors.reviewer).toBe(AcceptanceErrorCode.ReviewerNotAllowed);
    }
  });

  test("requires one of the two decisions", () => {
    const result = validateAcceptanceDecisionInput({
      decision: "",
      reviewer: "Ada Lovelace",
      comment: "",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors.decision).toBe(AcceptanceErrorCode.DecisionRequired);
  });
});

describe("decision notes", () => {
  test("formats and reads an approved answer with version and commit", () => {
    const body = formatAcceptanceDecisionNote({
      slug: "pricing-check",
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "Values match.",
      version: "1.2.3",
      commit: "abc1234",
      recordedAt: "2026-12-29T19:30:00.000Z",
    });
    expect(body).toContain("[acceptance:pricing-check]");
    expect(body).toContain("Decision: Approved");
    expect(body).toContain("Recorded at: 29/12/2026 19:30 (UTC)");
    expect(parseAcceptanceDecisionNote("pricing-check", body, "2026-12-29T19:30:00.000Z")).toEqual({
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "Values match.",
      recordedAt: "2026-12-29T19:30:00.000Z",
      version: "1.2.3",
      commit: "abc1234",
    });
  });

  test("formats and reads changes requested with a multiline comment in one line", () => {
    const body = formatAcceptanceDecisionNote({
      slug: "pricing-check",
      decision: "changes_requested",
      reviewer: "Grace Hopper",
      comment: "Line 1\nLine 2",
      recordedAt: "2026-12-29T19:30:00.000Z",
    });
    const parsed = parseAcceptanceDecisionNote("pricing-check", body, "2026-12-29T19:30:00.000Z");
    expect(parsed?.decision).toBe("changes_requested");
    expect(parsed?.comment).toBe("Line 1 Line 2");
    expect(parsed?.version).toBeUndefined();
    expect(parsed?.commit).toBeUndefined();
  });

  test("accepts localized labels on both sides", () => {
    const labels = {
      decision: "Decision",
      approved: "Accepted",
      changesRequested: "Needs changes",
      reviewer: "Owner",
      comment: "Note",
      noComment: "None",
      version: "Release",
      notInformed: "unknown",
      commit: "hash",
      recordedAt: "At",
      timeZone: "UTC",
    };
    const body = formatAcceptanceDecisionNote(
      {
        slug: "pricing-check",
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "",
        recordedAt: "2026-12-29T19:30:00.000Z",
      },
      { labels },
    );
    expect(body).toContain("Decision: Accepted");
    expect(body).toContain("Note: None");
    expect(
      parseAcceptanceDecisionNote("pricing-check", body, "2026-12-29T19:30:00.000Z", { labels })
        ?.decision,
    ).toBe("approved");
  });

  test("formats commit-only and reads it back", () => {
    const body = formatAcceptanceDecisionNote({
      slug: "pricing-check",
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "",
      commit: "abc1234",
      recordedAt: "2026-12-29T19:30:00.000Z",
    });
    const parsed = parseAcceptanceDecisionNote("pricing-check", body, "2026-12-29T19:30:00.000Z");
    expect(parsed?.commit).toBe("abc1234");
    expect(parsed?.version).toBeUndefined();
  });

  test("ignores a note from another package or without the marker", () => {
    const body = formatAcceptanceDecisionNote({
      slug: "other-package",
      decision: "approved",
      reviewer: "Ada Lovelace",
      comment: "",
      recordedAt: "2026-12-29T19:30:00.000Z",
    });
    expect(
      parseAcceptanceDecisionNote("pricing-check", body, "2026-12-29T19:30:00.000Z"),
    ).toBeNull();
    expect(
      parseAcceptanceDecisionNote("pricing-check", "Plain note", "2026-12-29T19:30:00.000Z"),
    ).toBeNull();
  });

  test("formats dates in the configured time zone", () => {
    expect(formatAcceptanceDate("2026-12-29T02:00:00.000Z", "UTC")).toBe("29/12/2026 02:00");
    expect(formatAcceptanceDate("2026-12-29T02:00:00.000Z", "America/Sao_Paulo")).toBe(
      "28/12/2026 23:00",
    );
  });

  test("default labels are complete", () => {
    expect(DEFAULT_ACCEPTANCE_NOTE_LABELS.markerPrefix).toBe("[acceptance:");
    expect(DEFAULT_ACCEPTANCE_NOTE_LABELS.approved).toBe("Approved");
  });
});

runAcceptanceVersionedConformance("memory", ({ now }) => ({
  store: createMemoryAcceptanceStore({ now }),
  prepareRecord: () => crypto.randomUUID(),
}));
