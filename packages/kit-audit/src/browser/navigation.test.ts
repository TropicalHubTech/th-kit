import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createTextRedactor } from "../core/index.ts";
import { browserPtBR } from "./locale.ts";
import { installNavigationTap } from "./navigation.ts";

function fakeWindow() {
  const handlers = new Map<string, Set<() => void>>();
  const location = { pathname: "/start" };
  const history = {
    pushState: vi.fn((_state: unknown, _title: string, url: string) => {
      location.pathname = url.split("?")[0]!;
      return "pushed";
    }),
    replaceState: vi.fn((_s: unknown, _t: string, url: string) => {
      location.pathname = url;
    }),
  };
  return {
    location,
    history,
    addEventListener: (type: string, fn: () => void) => {
      handlers.set(type, (handlers.get(type) ?? new Set()).add(fn));
    },
    removeEventListener: (type: string, fn: () => void) => {
      handlers.get(type)?.delete(fn);
    },
    fire: (type: string) => handlers.get(type)?.forEach((fn) => fn()),
    count: (type: string) => handlers.get(type)?.size ?? 0,
  };
}

describe("installNavigationTap", () => {
  it("records the path (never the query) on pushState, replaceState and popstate", () => {
    const win = fakeWindow();
    const record = vi.fn();
    installNavigationTap({ record, locale: browserPtBR, window: win as never });
    expect(win.history.pushState({}, "", "/a?secret=1")).toBe("pushed");
    win.history.replaceState({}, "", "/b");
    win.fire("popstate");
    expect(record.mock.calls).toEqual([
      ["nav", "navegou para /a"],
      ["nav", "navegou para /b"],
      ["nav", "navegou para /b"],
    ]);
  });

  it("keeps the personal data and the token of an address out of the record", () => {
    const win = fakeWindow();
    const record = vi.fn();
    installNavigationTap({
      record,
      locale: browserPtBR,
      window: win as never,
      sanitizeText: createTextRedactor(),
    });
    win.history.pushState({}, "", "/people/ana%40example.com");
    win.history.pushState({}, "", "/reset/0123456789abcdef01234567");
    expect(record.mock.calls).toEqual([
      ["nav", "navegou para /people/[e-mail]"],
      ["nav", "navegou para /reset/:opaque"],
    ]);
  });

  it("never lets a failing recorder break navigation", () => {
    const win = fakeWindow();
    installNavigationTap({
      record: () => {
        throw new Error("boom");
      },
      locale: browserPtBR,
      window: win as never,
    });
    expect(win.history.pushState({}, "", "/a")).toBe("pushed");
  });

  it("restores history and the listener on uninstall, but not over a later wrapper", () => {
    const win = fakeWindow();
    const originalPush = win.history.pushState;
    const uninstall = installNavigationTap({
      record: vi.fn(),
      locale: browserPtBR,
      window: win as never,
    });
    expect(win.count("popstate")).toBe(1);
    uninstall();
    expect(win.history.pushState).toBe(originalPush);
    expect(win.count("popstate")).toBe(0);

    const win2 = fakeWindow();
    const uninstall2 = installNavigationTap({
      record: vi.fn(),
      locale: browserPtBR,
      window: win2 as never,
    });
    const later = vi.fn();
    win2.history.pushState = later;
    uninstall2();
    expect(win2.history.pushState).toBe(later);
  });

  it("does nothing without a window, history or location", () => {
    const noop = installNavigationTap({
      record: vi.fn(),
      locale: browserPtBR,
      window: {} as never,
    });
    expect(noop()).toBeUndefined();
  });
});
