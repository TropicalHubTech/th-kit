import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditedRequest } from "../core/index.ts";
import { installXhrCapture } from "./xhr-capture.ts";

class FakeXhr {
  status = 0;
  listeners = new Map<string, Array<() => void>>();
  opened: unknown[] = [];
  sent: unknown[] = [];
  open(...args: unknown[]) {
    this.opened = args;
  }
  send(body?: unknown) {
    this.sent.push(body);
  }
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

function setup(extra: Partial<Parameters<typeof installXhrCapture>[0]> = {}) {
  const seen: AuditedRequest[] = [];
  let time = 0;
  const uninstall = installXhrCapture({
    xhr: FakeXhr as unknown as { prototype: FakeXhr },
    onRequest: (request) => seen.push(request),
    now: () => (time += 40),
    baseUrl: "https://app.test/",
    ...extra,
  });
  return { seen, uninstall };
}

describe("installXhrCapture", () => {
  it("reports a finished call with method, path, status and the parsed body", () => {
    const t = setup();
    const xhr = new FakeXhr();
    xhr.open("post", "/items?x=1");
    xhr.send('{"a":1}');
    xhr.status = 201;
    xhr.fire("loadend");
    expect(t.seen).toEqual([
      {
        method: "post",
        path: "/items",
        status: 201,
        ms: 40,
        failure: undefined,
        body: { a: 1 },
      },
    ]);
    expect(xhr.opened).toEqual(["post", "/items?x=1"]);
    expect(xhr.sent).toEqual(['{"a":1}']);
  });

  it("an `ignoreUrl` that throws does not stop the call of the page", () => {
    const t = setup({
      ignoreUrl: () => {
        throw new Error("boom");
      },
    });
    const xhr = new FakeXhr();
    xhr.open("GET", "/items");
    expect(() => xhr.send()).not.toThrow();
    t.uninstall();
    expect(xhr.sent).toEqual([undefined]);
  });

  it("turns error, timeout and abort into status 0 with a reason, once", () => {
    const t = setup();
    for (const type of ["error", "timeout", "abort"]) {
      const xhr = new FakeXhr();
      xhr.open("GET", "/x");
      xhr.send();
      xhr.fire(type);
      xhr.fire("loadend");
      xhr.fire("loadend");
    }
    expect(t.seen.map(({ status, failure }) => [status, failure])).toEqual([
      [0, "network error"],
      [0, "timeout"],
      [0, "aborted"],
    ]);
  });

  it("defaults the method to GET and ignores a send with no open", () => {
    const t = setup();
    const xhr = new FakeXhr();
    xhr.open();
    xhr.send();
    xhr.fire("loadend");
    new FakeXhr().send();
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0]!.method).toBe("GET");
  });

  it("does not report ignored URLs but still performs the call", () => {
    const t = setup({ ignoreUrl: (url) => url.includes("audit") });
    const xhr = new FakeXhr();
    xhr.open("POST", "/audit/1");
    xhr.send("x");
    xhr.fire("loadend");
    expect(t.seen).toEqual([]);
    expect(xhr.sent).toEqual(["x"]);
  });

  it("survives listeners that throw and reporters that throw", () => {
    const bad = setup({
      onRequest: () => {
        throw new Error("boom");
      },
    });
    const xhr = new FakeXhr();
    xhr.addEventListener = () => {
      throw new Error("no listeners");
    };
    xhr.open("GET", "/x");
    expect(() => xhr.send()).not.toThrow();
    const ok = new FakeXhr();
    ok.open("GET", "/x");
    ok.send();
    expect(() => ok.fire("loadend")).not.toThrow();
    bad.uninstall();
  });

  it("restores the prototype, unless someone wrapped it after", () => {
    const originalOpen = FakeXhr.prototype.open;
    const originalSend = FakeXhr.prototype.send;
    setup().uninstall();
    expect(FakeXhr.prototype.open).toBe(originalOpen);
    expect(FakeXhr.prototype.send).toBe(originalSend);

    const t = setup();
    const later = vi.fn();
    FakeXhr.prototype.open = later;
    t.uninstall();
    expect(FakeXhr.prototype.open).toBe(later);
    FakeXhr.prototype.open = originalOpen;
    FakeXhr.prototype.send = originalSend;
  });

  it("does nothing without an XMLHttpRequest", () => {
    const uninstall = installXhrCapture({ onRequest: () => undefined });
    expect(uninstall()).toBeUndefined();
  });
});
