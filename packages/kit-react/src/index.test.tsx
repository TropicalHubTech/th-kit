import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defineChannelFormat } from "@tropicalhubtech/kit-realtime/protocol";
import { createFakeRealtimeClient } from "@tropicalhubtech/kit-realtime-client/testing";
import { RealtimeProvider, useChannelEvents, useRealtimeStatus } from "./index.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const cart = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});

function mount(
  client: ReturnType<typeof createFakeRealtimeClient>,
  element: React.ReactElement,
): { root: Root; host: HTMLElement } {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(createElement(RealtimeProvider, { client }, element)));
  return { root, host };
}

function CartBadge(props: { userId: number | null; onResync: () => void }) {
  const [items, setItems] = useState(0);
  const status = useRealtimeStatus();
  // A new handler object on every render must not resubscribe.
  useChannelEvents(cart, props.userId, {
    on: { "cart.changed": (payload) => setItems(payload.items) },
    onResync: props.onResync,
  });
  return createElement("span", null, `${status}:${items}`);
}

describe("react hooks", () => {
  test("a typed event updates the screen; the connection status is reflected", async () => {
    const client = createFakeRealtimeClient();
    let resyncs = 0;
    const { host, root } = mount(
      client,
      createElement(CartBadge, { userId: 7, onResync: () => void (resyncs += 1) }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(host.textContent).toBe("open:0");
    expect(resyncs).toBe(1);
    act(() => client.emit("cart:user:7", "cart.changed", { items: 4 }));
    expect(host.textContent).toBe("open:4");
    act(() => root.unmount());
  });

  test("re-rendering does not resubscribe, changing the key does, unmounting unsubscribes, and a null key listens to nothing", async () => {
    const client = createFakeRealtimeClient({ resyncOnSubscribe: false });
    const { host, root } = mount(
      client,
      createElement(CartBadge, { userId: 7, onResync: () => {} }),
    );
    const first = client.subscribersOf("cart:user:7")[0];
    act(() =>
      root.render(
        createElement(
          RealtimeProvider,
          { client },
          createElement(CartBadge, { userId: 7, onResync: () => {} }),
        ),
      ),
    );
    expect(client.subscribersOf("cart:user:7")).toEqual([first] as never);
    act(() =>
      root.render(
        createElement(
          RealtimeProvider,
          { client },
          createElement(CartBadge, { userId: 8, onResync: () => {} }),
        ),
      ),
    );
    expect(client.subscribersOf("cart:user:7")).toHaveLength(0);
    expect(client.subscribersOf("cart:user:8")).toHaveLength(1);
    act(() =>
      root.render(
        createElement(
          RealtimeProvider,
          { client },
          createElement(CartBadge, { userId: null, onResync: () => {} }),
        ),
      ),
    );
    expect(client.subscribersOf("cart:user:8")).toHaveLength(0);
    act(() =>
      root.render(
        createElement(
          RealtimeProvider,
          { client },
          createElement(CartBadge, { userId: 9, onResync: () => {} }),
        ),
      ),
    );
    act(() => root.unmount());
    expect(client.subscribersOf("cart:user:9")).toHaveLength(0);
    expect(host.textContent).toBe("");
  });

  test("a hook without a provider says what is missing", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const original = console.error;
    console.error = () => {};
    try {
      expect(() =>
        act(() => root.render(createElement(CartBadge, { userId: 1, onResync: () => {} }))),
      ).toThrow("<RealtimeProvider>");
    } finally {
      console.error = original;
    }
  });
});
