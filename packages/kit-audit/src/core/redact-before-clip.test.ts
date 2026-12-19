import { describe, expect, it } from "bun:test";
import { clipAuditText, formatAuditValue } from "./event.ts";
import { ptBR } from "./locale/pt-br.ts";
import { createMutationAuditor } from "./mutation-auditor.ts";
import { createTextRedactor } from "./redact.ts";
import { describeRequest } from "./request.ts";
import { requestPtBR } from "./locale/pt-br.ts";

const sanitize = createTextRedactor();
const email = "maria.silva@example.com";

describe("redact before clip", () => {
  it("does not leave half an e-mail behind when the limit would cut it", () => {
    // Cutting first would keep "maria.silv…" (no "@", so no rule matches).
    const text = `contact ${email}`;
    expect(clipAuditText(text, 14)).toContain("maria");
    expect(clipAuditText(text, 14, sanitize)).toBe("contact [e-ma…");
  });

  it("drops the text when the sanitizer throws", () => {
    const throwing = () => {
      throw new Error("boom");
    };
    expect(clipAuditText(email, 10, throwing)).toBe("");
  });

  it("applies to formatted values", () => {
    expect(formatAuditValue(`x ${email}`, ptBR, 6, sanitize)).not.toContain("maria");
  });

  it("applies to the failure message of a request", () => {
    const described = describeRequest(
      { method: "GET", path: "/a", status: 0, ms: 5, failure: `bad ${email}` },
      { locale: requestPtBR, sanitizeText: sanitize },
    );
    expect(described?.text).not.toContain("maria");
  });

  it("applies to edits made by the user", () => {
    const records: string[] = [];
    const auditor = createMutationAuditor({
      record: (_kind, text) => records.push(text),
      locale: ptBR,
      sanitizeText: sanitize,
      setTimer: (run) => {
        run();
        return 0;
      },
      clearTimer: () => undefined,
    });
    auditor.fieldsUpdate("form", { note: "" }, { note: `${email}` });
    auditor.flushAll();
    expect(records.join(" ")).toContain("[e-mail]");
    expect(records.join(" ")).not.toContain("maria");
  });
});

describe("default redactor", () => {
  it("is on by default for a recorder and can be turned off with false", async () => {
    const { setup } = await import("./test-kit.ts");
    const on = setup();
    on.recorder.record("info", `contact ${email} or (11) 98765-4321`);
    await on.recorder.flush();
    expect(on.sent[0]!.events[0]!.text).toBe("contact [e-mail] or [telefone]");

    const off = setup({ sanitizeText: false });
    off.recorder.record("info", `contact ${email}`);
    await off.recorder.flush();
    expect(off.sent[0]!.events[0]!.text).toBe(`contact ${email}`);
  });

  it("uses the given function instead of the default one", async () => {
    const { setup } = await import("./test-kit.ts");
    const custom = setup({ sanitizeText: (text) => text.toUpperCase() });
    custom.recorder.record("info", `a ${email}`);
    await custom.recorder.flush();
    expect(custom.sent[0]!.events[0]!.text).toBe(`A ${email.toUpperCase()}`);
  });

  it("redacts values of an edit by default (before the cut)", () => {
    const records: string[] = [];
    const auditor = createMutationAuditor({
      record: (_kind, text) => records.push(text),
      locale: ptBR,
      setTimer: (run) => {
        run();
        return 0;
      },
      clearTimer: () => undefined,
    });
    auditor.fieldsUpdate("form", { note: "" }, { note: `ab ${email}` });
    auditor.flushAll();
    expect(records.join(" ")).not.toContain("maria");
  });
});
