import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { createCollectingTransport, createFakeClock } from "../core/testing.ts";
import { AuditProvider, useAudit, type UseAudit } from "./index.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => GlobalRegistrator.unregister());

let container: HTMLElement | undefined;
let mounted: Root | undefined;
// A provider left mounted keeps receiving what the tests of the other files record.
afterEach(async () => {
  await act(async () => mounted?.unmount());
  mounted = undefined;
  container?.remove();
});

function setup(props: { restartKey?: number; enabled?: boolean } = {}) {
  const clock = createFakeClock();
  const transport = createCollectingTransport();
  let hook: UseAudit | undefined;
  const Probe = () => {
    hook = useAudit();
    return null;
  };
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted = root;
  const render = (extra: { restartKey?: number; enabled?: boolean }) =>
    act(() => {
      root.render(
        createElement(
          AuditProvider,
          {
            ...extra,
            options: {
              ...clock,
              userId: () => "7",
              version: "1",
              transport,
              captures: { fetch: false, xhr: false, navigation: false },
            },
          },
          createElement(Probe),
        ),
      );
    });
  render(props);
  return { clock, transport, root, render, hook: () => hook! };
}

describe("AuditProvider and useAudit", () => {
  it("records through the hook and delivers the batch on unmount", async () => {
    const { transport, root, hook } = setup();
    expect(hook().sessionId).toMatch(/\S/);
    hook().record("info", "hello");
    await act(async () => root.unmount());
    const texts = transport.batches.flatMap((batch) => batch.events.map((event) => event.text));
    expect(texts).toContain("hello");
    expect(transport.batches[0]?.source).toBe("browser");
  });

  it("opens another session when restartKey changes", async () => {
    const { render, hook } = setup({ restartKey: 1 });
    const first = hook().sessionId;
    await render({ restartKey: 2 });
    expect(hook().sessionId).not.toBe(first);
    expect(hook().sessionId).toBeDefined();
  });

  it("starts nothing while disabled", () => {
    const { hook } = setup({ enabled: false });
    expect(hook().sessionId).toBeUndefined();
    expect(() => hook().record("info", "x")).not.toThrow();
  });

  it("is a no-op outside a provider", () => {
    let hook: UseAudit | undefined;
    container = document.createElement("div");
    act(() => {
      createRoot(container!).render(
        createElement(() => {
          hook = useAudit();
          return null;
        }),
      );
    });
    expect(hook!.sessionId).toBeUndefined();
    expect(() => hook!.record("info", "x")).not.toThrow();
  });
});
