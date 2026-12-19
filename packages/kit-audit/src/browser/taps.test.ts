import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { describeClick as describeClickWith } from "./click.ts";
import { createTextRedactor } from "../core/index.ts";
import { browserPtBR } from "./locale.ts";
import { installAuditTaps } from "./taps.ts";

const describeClick = (target: unknown) => describeClickWith(target, { locale: browserPtBR });

type Handler = (event: Event) => void;

function fakeTarget() {
  const handlers = new Map<string, Set<Handler>>();
  const captures: Record<string, boolean | undefined> = {};
  const capturing = new Set<Handler>();
  return {
    visibilityState: "visible" as string,
    addEventListener(type: string, handler: Handler, capture?: boolean) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(handler);
      captures[type] = capture;
      if (capture) capturing.add(handler);
    },
    removeEventListener(type: string, handler: Handler) {
      handlers.get(type)?.delete(handler);
    },
    fire(type: string, event: unknown = {}) {
      for (const handler of handlers.get(type) ?? []) handler(event as Event);
    },
    /** Dispatch of an event that does not bubble (resource errors): only capture listeners see it. */
    fireNonBubbling(type: string, event: unknown = {}) {
      for (const handler of handlers.get(type) ?? []) {
        if (capturing.has(handler)) handler(event as Event);
      }
    },
    count: (type: string) => handlers.get(type)?.size ?? 0,
    captures,
  };
}

/** A clickable element as `closest` returns it. */
function element(attrs: Record<string, string> = {}, text = "", disabled = false) {
  return {
    getAttribute: (name: string) => attrs[name] ?? null,
    hasAttribute: (name: string) => name === "disabled" && disabled,
    textContent: text,
  };
}
const hit = (el: unknown) => ({ closest: () => el });

describe("describeClick", () => {
  it("uses the accessible name: aria-label, then title, then text", () => {
    expect(describeClick(hit(element({ "aria-label": "Salvar", title: "T" }, "x")))).toBe(
      'clicou em "Salvar"',
    );
    expect(describeClick(hit(element({ title: "Dica" }, "x")))).toBe('clicou em "Dica"');
    expect(describeClick(hit(element({}, "  Adicionar \n Produto ")))).toBe(
      'clicou em "Adicionar Produto"',
    );
  });

  it("appends the test id next to a name, and uses it alone when there is no name", () => {
    expect(describeClick(hit(element({ "data-testid": "add-btn" }, "Adicionar")))).toBe(
      'clicou em "Adicionar" [add-btn]',
    );
    expect(describeClick(hit(element({ "data-testid": "add-btn" })))).toBe('clicou em "add-btn"');
  });

  it("marks disabled controls by aria-disabled or the disabled attribute", () => {
    expect(describeClick(hit(element({ "aria-disabled": "true" }, "Enviar")))).toBe(
      'clicou em "Enviar" (desabilitado)',
    );
    expect(describeClick(hit(element({}, "Enviar", true)))).toBe(
      'clicou em "Enviar" (desabilitado)',
    );
  });

  it("clips long names to 48 characters", () => {
    expect(describeClick(hit(element({}, "x".repeat(60))))).toBe(`clicou em "${"x".repeat(47)}…"`);
  });

  it("returns null when there is nothing to say", () => {
    expect(describeClick(null)).toBeNull();
    expect(describeClick({})).toBeNull();
    expect(describeClick(hit(null))).toBeNull();
    expect(describeClick(hit(element()))).toBeNull();
    expect(describeClick(hit({}))).toBeNull();
  });
});

function setup() {
  const win = fakeTarget();
  const doc = fakeTarget();
  const record = vi.fn();
  const finalize = vi.fn();
  let time = 0;
  const uninstall = installAuditTaps({
    locale: browserPtBR,
    record,
    finalize,
    window: win,
    document: doc,
    now: () => time,
  });
  return {
    win,
    doc,
    record,
    finalize,
    uninstall,
    tick: (ms: number) => (time += ms),
  };
}

describe("installAuditTaps", () => {
  it("records clicks in the capture phase", () => {
    const t = setup();
    expect(t.doc.captures.click).toBe(true);
    t.doc.fire("click", { target: hit(element({}, "Salvar")) });
    t.doc.fire("click", { target: hit(null) });
    expect(t.record.mock.calls).toEqual([["click", 'clicou em "Salvar"']]);
  });

  it("does not throw into the listener when a click hook throws", () => {
    const win = fakeTarget();
    const doc = fakeTarget();
    const record = vi.fn();
    installAuditTaps({
      locale: browserPtBR,
      record,
      finalize: vi.fn(),
      window: win,
      document: doc,
      redactName: () => {
        throw new Error("boom");
      },
    });
    expect(() => doc.fire("click", { target: hit(element({}, "Salvar")) })).not.toThrow();
    // the name is hidden rather than leaked, and with nothing else to say nothing is recorded
    expect(record).not.toHaveBeenCalled();
    expect(
      describeClickWith(hit(element({ "data-testid": "save" }, "Salvar")), {
        locale: browserPtBR,
        redactName: () => {
          throw new Error("boom");
        },
      }),
    ).toBe(browserPtBR.clicked("save", "", false));
  });

  it("records JavaScript errors with the short file location", () => {
    const t = setup();
    t.win.fire("error", {
      message: "x is not defined",
      filename: "https://a.b/assets/app.js?v=1",
      lineno: 12,
    });
    t.win.fire("error", { filename: "", lineno: 0 });
    t.win.fire("error", {
      message: "sem linha",
      filename: "a/b/c.js",
      lineno: 0,
    });
    expect(t.record.mock.calls).toEqual([
      ["error", "erro de JavaScript: x is not defined (app.js:12)"],
      ["error", "erro de JavaScript: sem mensagem"],
      ["error", "erro de JavaScript: sem linha (c.js)"],
    ]);
  });

  it("records unhandled rejections for strings, errors and empty reasons", () => {
    const t = setup();
    t.win.fire("unhandledrejection", { reason: "falhou" });
    t.tick(10_000);
    t.win.fire("unhandledrejection", { reason: new Error("boom") });
    t.tick(10_000);
    t.win.fire("unhandledrejection", { reason: undefined });
    t.tick(10_000);
    t.win.fire("unhandledrejection", { reason: { code: 1 } });
    expect(t.record.mock.calls.map((c) => c[1])).toEqual([
      "promessa rejeitada sem tratamento: falhou",
      "promessa rejeitada sem tratamento: boom",
      "promessa rejeitada sem tratamento: sem mensagem",
      "promessa rejeitada sem tratamento: [object Object]",
    ]);
  });

  // A loop throwing the same error must not flood the log.
  it("records the same error only once per 5 seconds", () => {
    const t = setup();
    t.win.fire("error", { message: "x" });
    t.tick(4_999);
    t.win.fire("error", { message: "x" });
    expect(t.record).toHaveBeenCalledTimes(1);
    t.tick(1);
    t.win.fire("error", { message: "x" });
    expect(t.record).toHaveBeenCalledTimes(2);
    t.win.fire("error", { message: "y" });
    expect(t.record).toHaveBeenCalledTimes(3);
  });

  it("records connection changes", () => {
    const t = setup();
    t.win.fire("offline");
    t.win.fire("online");
    expect(t.record.mock.calls).toEqual([
      ["warn", "sem conexão com a internet"],
      ["info", "conexão voltou"],
    ]);
  });

  it("finalizes when the tab goes to the background and only notes the return", () => {
    const t = setup();
    t.doc.visibilityState = "hidden";
    t.doc.fire("visibilitychange");
    expect(t.record).toHaveBeenLastCalledWith("info", "aba foi para segundo plano");
    expect(t.finalize).toHaveBeenCalledTimes(1);
    t.doc.visibilityState = "visible";
    t.doc.fire("visibilitychange");
    expect(t.record).toHaveBeenLastCalledWith("info", "aba voltou ao primeiro plano");
    expect(t.finalize).toHaveBeenCalledTimes(1);
  });

  it("finalizes on pagehide", () => {
    const t = setup();
    t.win.fire("pagehide");
    expect(t.record).toHaveBeenCalledWith("info", "saiu da tela");
    expect(t.finalize).toHaveBeenCalledTimes(1);
    expect(t.finalize).toHaveBeenCalledWith({ force: true });
  });

  it("ignores the harmless ResizeObserver loop notice", () => {
    const t = setup();
    t.win.fire("error", {
      message: "ResizeObserver loop completed with undelivered notifications.",
    });
    expect(t.record).not.toHaveBeenCalledWith("error", expect.anything());
  });

  it("removes every listener on uninstall", () => {
    const t = setup();
    t.uninstall();
    for (const type of ["error", "unhandledrejection", "offline", "online", "pagehide"]) {
      expect(t.win.count(type)).toBe(0);
    }
    for (const type of ["click", "visibilitychange"]) expect(t.doc.count(type)).toBe(0);
  });

  it("skips the document listeners when there is no document", () => {
    const win = fakeTarget();
    const uninstall = installAuditTaps({
      locale: browserPtBR,
      record: vi.fn(),
      finalize: vi.fn(),
      window: win,
      document: undefined,
    });
    expect(win.count("pagehide")).toBe(1);
    uninstall();
    expect(win.count("pagehide")).toBe(0);
  });

  it("uses the real clock for the error throttle by default", () => {
    const win = fakeTarget();
    const record = vi.fn();
    installAuditTaps({
      locale: browserPtBR,
      record,
      finalize: vi.fn(),
      window: win,
      document: fakeTarget(),
    });
    win.fire("error", { message: "same" });
    win.fire("error", { message: "same" });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("treats a missing file name as no location", () => {
    const t = setup();
    t.win.fire("error", { message: "sem arquivo" });
    expect(t.record).toHaveBeenCalledWith("error", "erro de JavaScript: sem arquivo");
  });
});

describe("installAuditTaps defaults", () => {
  afterEach(() => vi.unstubAllGlobals());

  // On a real page the window is the global object itself.
  it("listens on the global object when no window is given", () => {
    const win = fakeTarget();
    vi.stubGlobal("addEventListener", win.addEventListener);
    vi.stubGlobal("removeEventListener", win.removeEventListener);
    const record = vi.fn();
    const uninstall = installAuditTaps({
      locale: browserPtBR,
      record,
      finalize: vi.fn(),
      document: undefined,
    });
    win.fire("offline");
    expect(record).toHaveBeenCalledWith("warn", "sem conexão com a internet");
    uninstall();
    expect(win.count("offline")).toBe(0);
  });
});

describe("click privacy options", () => {
  const options = { locale: browserPtBR };
  const inside = (ignored: boolean) => ({
    closest: (selector: string) =>
      selector === "[data-audit-ignore]" ? (ignored ? {} : null) : element({}, "Jane Doe"),
    textContent: "",
  });

  it("skips controls inside an ignored area", () => {
    expect(
      describeClickWith(inside(true), {
        ...options,
        ignoreSelector: "[data-audit-ignore]",
      }),
    ).toBeNull();
    expect(
      describeClickWith(inside(false), {
        ...options,
        ignoreSelector: "[data-audit-ignore]",
      }),
    ).toBe('clicou em "Jane Doe"');
  });

  it("rewrites the accessible name, and hides it entirely when the rewriter returns empty", () => {
    expect(
      describeClickWith(hit(element({ "data-testid": "row" }, "Jane Doe")), {
        ...options,
        redactName: () => "person",
      }),
    ).toBe('clicou em "person" [row]');
    expect(
      describeClickWith(hit(element({ "data-testid": "row" }, "Jane Doe")), {
        ...options,
        redactName: () => "",
      }),
    ).toBe('clicou em "row"');
  });
});

describe("hosts without an event target", () => {
  it("installs nothing and does not throw (e.g. server rendering)", () => {
    const uninstall = installAuditTaps({
      locale: browserPtBR,
      record: vi.fn(),
      finalize: vi.fn(),
      window: {} as never,
      document: undefined,
    });
    expect(() => uninstall()).not.toThrow();
  });
});

describe("click privacy: redaction before the cut", () => {
  it("redacts an e-mail in the accessible name before the 48 character limit", () => {
    const target = {
      closest: () => ({
        getAttribute: (name: string) =>
          name === "aria-label"
            ? "Open the full profile page of customer maria.silva@example.com"
            : null,
        hasAttribute: () => false,
        textContent: "",
      }),
    };
    const text = describeClickWith(target, {
      locale: browserPtBR,
      sanitizeText: createTextRedactor(),
    });
    expect(text).toContain("[e-mail]");
    expect(text).not.toContain("maria");
  });
});

describe("resource load failures (opt-in)", () => {
  function setup(resources: boolean) {
    const win = fakeTarget();
    const records: Array<[string, string]> = [];
    installAuditTaps({
      record: (kind, text) => records.push([kind, text]),
      finalize: () => undefined,
      locale: browserPtBR,
      window: win,
      document: undefined,
      baseUrl: "https://app.test/page",
      resources,
    });
    return { win, records };
  }
  const failed = (tagName: string, attrs: Record<string, string>) => ({
    target: { tagName, getAttribute: (name: string) => attrs[name] ?? null },
  });

  it("records nothing and registers no capture listener when off", () => {
    const { win, records } = setup(false);
    win.fireNonBubbling("error", failed("SCRIPT", { src: "/a.js" }));
    expect(records).toEqual([]);
    expect(win.captures.error).toBe(false);
  });

  it("records a failed script as error and an image as warn, with the path only", () => {
    const { win, records } = setup(true);
    expect(win.captures.error).toBe(true);
    win.fireNonBubbling(
      "error",
      failed("SCRIPT", { src: "https://cdn.test/app.js?token=secret#x" }),
    );
    win.fireNonBubbling("error", failed("IMG", { src: "/img/logo.png?v=3" }));
    win.fireNonBubbling("error", failed("LINK", { rel: "stylesheet", href: "/a.css" }));
    expect(records).toEqual([
      ["error", "falha ao carregar script: /app.js"],
      ["warn", "falha ao carregar imagem: /img/logo.png"],
      ["warn", "falha ao carregar folha de estilo: /a.css"],
    ]);
  });

  it("ignores other elements and inline data, and does not duplicate JavaScript errors", () => {
    const { win, records } = setup(true);
    win.fireNonBubbling("error", failed("DIV", {}));
    win.fireNonBubbling("error", failed("LINK", { rel: "icon", href: "/f.ico" }));
    win.fireNonBubbling("error", failed("IMG", { src: "data:image/png;base64,AAAA" }));
    expect(records).toEqual([]);
    // A JavaScript error is still recorded once, by the existing listener.
    win.fire("error", { message: "x" });
    expect(records).toEqual([["error", "erro de JavaScript: x"]]);
  });
});

describe("error counting for the device summary", () => {
  it("counts each error kind without changing what is recorded", () => {
    const target = fakeTarget();
    const counted: string[] = [];
    const recorded: string[] = [];
    installAuditTaps({
      record: (_kind, text) => recorded.push(text),
      finalize: () => undefined,
      locale: browserPtBR,
      window: target,
      document: target,
      onError: (kind) => counted.push(kind),
    });
    target.fire("error", { message: "boom" });
    target.fire("unhandledrejection", { reason: new Error("nope") });
    target.fireNonBubbling("error", {
      target: { tagName: "SCRIPT", getAttribute: () => "/a.js" },
    });
    expect(counted).toEqual(["js", "rejection", "resource"]);
    // The resource failure is counted but not recorded: `resources` is off.
    expect(recorded).toHaveLength(2);
  });
});
