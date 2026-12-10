---
name: tropicalhub-kit-react
description: "Adds live realtime updates to React 19 components with @tropicalhub/kit-react: RealtimeProvider, useChannelEvents (typed per-event handlers), useChannel, useRealtimeStatus, useRealtimeClient over the kit realtime client. Use when the user wants a React screen, badge, list or dashboard that updates live, WebSocket in React, a connection indicator, refetch after reconnect, or imports RealtimeProvider, useChannelEvents, useChannel, useRealtimeStatus from @tropicalhub/kit-react. Covers provider placement, null keys, onResync as the initial load, poll lifecycle, SSR and StrictMode behavior, and testing with createFakeRealtimeClient."
---

# @tropicalhub/kit-react (React hooks)

## When to use

Use in React 19 apps (Next.js, Vite, Remix, Expo with a WebSocket) to bind a component to a realtime channel. The hooks hold no business logic: reconnect, resume, polling and deduplication live in `@tropicalhub/kit-realtime-client` (skill `tropicalhub-kit-realtime-client`); the channel declarations and hub live in `@tropicalhub/kit-realtime` (skill `tropicalhub-kit-realtime`). Never open a `WebSocket` inside `useEffect`.

Full reference: `node_modules/@tropicalhub/kit-react/llms-full.txt` and `README.md`. Testing deep dive: `references/testing.md`.

## Mental model

- One realtime client per page, handed down by `RealtimeProvider`. A component only declares which channel it listens to and what to do on events.
- The subscription lifecycle is the component's lifecycle: subscribe on mount (or when the channel name changes), unsubscribe on unmount.
- `onResync` means "read the state over HTTP now". It is the component's initial load as well as the recovery path after any gap. Events are nudges.
- Fake provider for tests: pass `createFakeRealtimeClient()` to the provider and drive it with `emit`.

## Setup

Peer: `react` ^19. Install the three packages: `bun add @tropicalhub/kit-react @tropicalhub/kit-realtime-client @tropicalhub/kit-realtime`. The channel format is shared with the server and imported only from `@tropicalhub/kit-realtime/protocol`.

```ts
// cart-format.ts (shared with the server)
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const cartFormat = defineChannelFormat<{ "cart.changed": { items: number } }>({
  kind: "cart",
  prefix: "cart:user:",
  key: "id",
  events: ["cart.changed"],
});
```

```tsx
// app.tsx
import { useState } from "react";
import { createBrowserRealtimeClient } from "@tropicalhub/kit-realtime-client";
import {
  RealtimeProvider,
  useChannel,
  useChannelEvents,
  useRealtimeStatus,
} from "@tropicalhub/kit-react";
import { cartFormat } from "./cart-format";

declare function fetchCart(): Promise<{ items: number }>;

const client = createBrowserRealtimeClient(); // once, outside the render

export function App({ userId }: { userId: number | null }) {
  return (
    <RealtimeProvider client={client}>
      <CartBadge userId={userId} />
    </RealtimeProvider>
  );
}

function CartBadge({ userId }: { userId: number | null }) {
  const [items, setItems] = useState(0);
  const status = useRealtimeStatus();
  const refresh = () => fetchCart().then((cart) => setItems(cart.items));
  useChannelEvents(cartFormat, userId, {
    on: { "cart.changed": (payload) => setItems(payload.items) }, // payload.items is typed
    onResync: refresh, // first load, and after any gap: no separate useEffect fetch
    poll: refresh, // runs on a timer only while the socket is down
  });
  return <span data-status={status}>{items}</span>;
}

// Raw channel name, only when there is no format:
export function RawListener({ userId }: { userId: number | null }) {
  useChannel(userId === null ? null : `cart:user:${userId}`, {
    onEvent: (event) => console.log(event.event, event.payload),
  });
  return null;
}
```

Next.js: put the provider in a client component (`"use client"`) near the root. Server Components cannot call the hooks. The module-level `createBrowserRealtimeClient()` is safe during server rendering (nothing opens).

## Patterns

1. `useChannelEvents(format, key, { on, onResync, onForbidden, poll })` for declared channels; `useChannel(name | null, handlers)` for raw names.
2. Pass `null` as the key while the id is unknown (user not loaded): nothing is subscribed until it is a value.
3. Put the single data load in `onResync` and reuse it as `poll`. Do not also fetch in `useEffect` on mount.
4. Update state from the event payload when it is enough, otherwise call the same refresh function.
5. Render the connection state with `useRealtimeStatus()` (`idle`, `connecting`, `open`, `polling`).
6. Inline handler objects and arrow functions are fine: they are read through a ref and never resubscribe.
7. `useRealtimeClient()` returns the client for custom needs (for example `reconnectNow()` on a visibility event).

## Pitfalls

- The provider must be above every hook; a hook without it throws "useRealtimeClient needs a <RealtimeProvider> above it". Put it once near the root.
- Create the client once outside the render (module scope or a stable ref). `createBrowserRealtimeClient()` inside a component body creates a new socket every render. The provider does not close the client on unmount.
- The subscription depends only on the channel name and on whether `poll` is present. Changing the key (user switch) resubscribes; changing handler functions does not. Toggling `poll` between present and absent resubscribes. Keep `poll` always present or always absent for a component.
- The key must be valid for the format. An `id` key accepts a positive integer of up to 10 digits; `0`, negative numbers or a UUID string produce a channel the server answers with `forbidden`, so `onForbidden` runs. Pass `null`, not `0` or `""`, for "not ready".
- Do not fetch on mount and also in `onResync`: the first subscription already triggers `onResync` once the channel is live, so the data loads twice. Conversely, until the socket connects (or polling starts after two failed attempts) nothing loads: always provide `poll` when the screen must still work with the socket down.
- `onForbidden` is sticky for the channel and polling stops for it. A signed-out session reconnects as anonymous and private channels end in `onForbidden`: render the signed-out state.
- Payloads above the hub limit arrive as `{}` typed as the full payload. Prefer refetching over trusting large payloads.
- A throwing handler breaks delivery to later subscribers of the same event. Catch inside handlers.
- `useRealtimeStatus` returns `idle` during server rendering and hydration, then the real value: do not branch page layout on it, use a small indicator or a data attribute.
- React StrictMode double-runs effects (subscribe, unsubscribe, subscribe). That is safe, but with the fake client assert on final state, not on the number of subscribe calls.
- The client must reach the hub on the page origin (`/realtime` by default) and the hub must list that origin in `allowedOrigins`; see the client and server skills.

## Testing

Pass the fake client to the provider; no network. `createFakeRealtimeClient` comes from `@tropicalhub/kit-realtime-client/testing`. Rendering in `bun:test` needs a DOM and `react-dom`, which the kit does not install. Install them once, with `react-dom` on the same version as `react`:

```bash
bun add -d react-dom @types/react-dom @happy-dom/global-registrator
```

The test registers happy-dom in `beforeAll` (`GlobalRegistrator.register()`) and unregisters it in `afterAll`, and sets `IS_REACT_ACT_ENVIRONMENT` so `act` works; both are in the example. Typechecking `document` needs `"DOM"` in `lib` of the tsconfig (`"lib": ["ESNext", "DOM"]`).

```tsx
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { RealtimeProvider, useChannelEvents } from "@tropicalhub/kit-react";
import { createFakeRealtimeClient } from "@tropicalhub/kit-realtime-client/testing";
import { cartFormat } from "./cart-format";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

function CartBadge({ userId }: { userId: number | null }) {
  const [items, setItems] = useState(0);
  useChannelEvents(cartFormat, userId, {
    on: { "cart.changed": (payload) => setItems(payload.items) },
  });
  return createElement("span", null, String(items));
}

test("a typed event updates the badge", () => {
  const fake = createFakeRealtimeClient({ resyncOnSubscribe: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() =>
    root.render(
      createElement(RealtimeProvider, { client: fake }, createElement(CartBadge, { userId: 7 })),
    ),
  );
  act(() => fake.emit("cart:user:7", "cart.changed", { items: 3 }));
  expect(host.textContent).toBe("3");
  act(() => root.unmount());
});
```

Fake notes: `resyncOnSubscribe` defaults to `true` (each subscribe schedules `onResync` in a microtask: `await act(async () => { await Promise.resolve(); })` before asserting). Use `fake.setStatus("polling")`, `fake.forbid(channel)`, `fake.runPolls(channel)` and `fake.subscribersOf(channel)`. Reconnect and resume are proven in the client package with `createFakeSocketHarness`, not through React.

## Before saying you are done

1. One client at module scope (or a stable ref) and one `RealtimeProvider` above all hooks, in a client component.
2. Every live component has `onResync` as the load path and a stable decision about `poll`.
3. Keys that are not ready are `null`; keys match the format's shape.
4. `onForbidden` has a visible outcome in the UI.
5. The component tests use the fake client and cover an event, a resync and the forbidden or polling state that matters.
6. The hub path is reachable on the page origin and the origin is allowed on the server.
7. Typecheck, lint and tests of the project pass with no warnings.
