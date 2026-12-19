import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { browserPtBR } from "./locale.ts";
import { describeSessionOpen, generateSessionId, screenSize, shortUserAgent } from "./session.ts";

afterEach(() => vi.unstubAllGlobals());

describe("generateSessionId", () => {
  it("has a prefix and 14 characters of a random UUID", () => {
    const id = generateSessionId();
    expect(id).toMatch(/^sess-[0-9a-f]{14}$/);
    expect(generateSessionId("x")).toMatch(/^x-/);
    expect(generateSessionId()).not.toBe(id);
  });

  it("falls back to Math.random when there is no crypto.randomUUID", () => {
    vi.stubGlobal("crypto", undefined);
    expect(generateSessionId()).toMatch(/^sess-[0-9a-z]{1,14}$/);
  });
});

describe("shortUserAgent", () => {
  const chrome =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36";
  it("names the most specific browser and the system", () => {
    expect(shortUserAgent(chrome)).toBe("Chrome 141 · Linux");
    expect(shortUserAgent(`${chrome} Edg/140.1`)).toBe("Edge 140 · Linux");
    expect(shortUserAgent(`${chrome} OPR/99`)).toBe("Opera 99 · Linux");
    expect(shortUserAgent("Firefox/130 Windows NT")).toBe("Firefox 130 · Windows");
    expect(shortUserAgent("Version/17 Safari/605 iPhone")).toBe("Safari 605 · iPhone");
  });

  it("keeps a generic name when the browser or system is unknown", () => {
    expect(shortUserAgent("curl/8")).toBe("browser");
    expect(shortUserAgent("curl/8", "navegador")).toBe("navegador");
    expect(shortUserAgent("Chrome/9")).toBe("Chrome 9");
  });
});

describe("describeSessionOpen", () => {
  it("lists the subject, window, scale and browser", () => {
    expect(
      describeSessionOpen(
        {
          subject: "negócio 123",
          screen: "1366x650",
          uiScale: 1.25,
          userAgent: "Chrome/141 Linux",
        },
        browserPtBR,
      ),
    ).toBe("abriu a tela · negócio 123 · janela 1366x650 · escala 1.25 · Chrome 141 · Linux");
  });

  it("omits the neutral scale and the empty parts", () => {
    expect(describeSessionOpen({ screen: "", uiScale: 1 }, browserPtBR)).toBe("abriu a tela");
  });
});

describe("screenSize", () => {
  it("rounds the window size", () => {
    vi.stubGlobal("innerWidth", 1365.6);
    vi.stubGlobal("innerHeight", 650.2);
    expect(screenSize()).toBe("1366x650");
    vi.stubGlobal("innerWidth", undefined);
    expect(screenSize()).toBe("0x650");
  });
});
