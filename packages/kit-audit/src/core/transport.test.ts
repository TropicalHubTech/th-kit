import { describe, expect, it } from "bun:test";
import { classifyHttpStatus } from "./transport.ts";

describe("classifyHttpStatus", () => {
  it("accepts any 2xx", () => {
    expect(classifyHttpStatus(200)).toEqual({ ok: true });
    expect(classifyHttpStatus(204)).toEqual({ ok: true });
  });

  it("gives up for good on a missing route or unknown object", () => {
    for (const status of [404, 405]) {
      expect(classifyHttpStatus(status)).toEqual({
        ok: false,
        retry: false,
        fatal: true,
      });
    }
  });

  it("does not retry internal or configuration refusals (500, 502)", () => {
    for (const status of [500, 502]) {
      expect(classifyHttpStatus(status)).toEqual({ ok: false, retry: false });
    }
  });

  it("retries timeouts, throttling and the other server errors", () => {
    for (const status of [408, 429, 503, 504, 599]) {
      expect(classifyHttpStatus(status)).toEqual({ ok: false, retry: true });
    }
  });

  it("does not retry the other client errors or redirects", () => {
    for (const status of [301, 400, 401, 403, 413, 422]) {
      expect(classifyHttpStatus(status)).toEqual({ ok: false, retry: false });
    }
  });
});
