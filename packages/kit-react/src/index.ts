import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  type EventMessage,
  type RealtimeClient,
  type RealtimeStatus,
  type Subscriber,
  type TypedHandlers,
} from "@tropicalhubtech/kit-realtime-client";
import type { ChannelFormat } from "@tropicalhubtech/kit-realtime/protocol";

// Thin hooks over the framework-free client. No business logic lives here: every rule (reconnect, resume, polling, dedup) is in
// `@tropicalhubtech/kit-realtime-client`; this file only ties its lifecycle to a component's.

const RealtimeContext = createContext<RealtimeClient | null>(null);

/** Gives every screen below it the page's one realtime client (build it once, outside the render). */
export function RealtimeProvider(props: { client: RealtimeClient; children?: ReactNode }) {
  return createElement(RealtimeContext.Provider, { value: props.client }, props.children);
}

export function useRealtimeClient(): RealtimeClient {
  const client = useContext(RealtimeContext);
  if (client === null) throw new Error("useRealtimeClient needs a <RealtimeProvider> above it");
  return client;
}

/** The connection state: `idle`, `connecting`, `open` or `polling`. Rendered on the server as `idle`. */
export function useRealtimeStatus(): RealtimeStatus {
  const client = useRealtimeClient();
  return useSyncExternalStore(
    (listener) => client.onStatus(listener),
    () => client.status(),
    () => "idle",
  );
}

export interface ChannelHandlers {
  onEvent?(event: EventMessage): void;
  /** "Read the state over HTTP now": runs when the channel goes live and after any reconnect that may have missed events. */
  onResync?(): void;
  onForbidden?(): void;
  /** The same HTTP read, on a timer while the socket is down; may return seconds until the next poll. */
  poll?(): Promise<number | void>;
}

/**
 * Listens on one channel for as long as the component lives. The subscription depends only on the channel name: new handler
 * functions on every render are read through a ref and never resubscribe. A null channel listens to nothing.
 */
export function useChannel(channel: string | null, handlers: ChannelHandlers): void {
  const client = useRealtimeClient();
  const latest = useRef(handlers);
  latest.current = handlers;
  // The core decides to poll by whether the subscriber has `poll` when it subscribes.
  const hasPoll = handlers.poll !== undefined;
  useEffect(() => {
    if (channel === null) return;
    const subscriber: Subscriber = {
      onEvent: (event) => latest.current.onEvent?.(event),
      onResync: () => latest.current.onResync?.(),
      onForbidden: () => latest.current.onForbidden?.(),
      ...(hasPoll ? { poll: () => latest.current.poll?.() ?? Promise.resolve() } : {}),
    };
    return client.subscribe(channel, subscriber);
  }, [client, channel, hasPoll]);
}

/** `useChannel` for a declared channel format: the name is built by the format and each event arrives with its payload type. */
export function useChannelEvents<Format extends ChannelFormat<any>>(
  format: Format,
  key: string | number | null,
  handlers: TypedHandlers<Format>,
): void {
  const { on, ...rest } = handlers;
  const handlersByEvent = on as
    | Record<string, ((payload: unknown, event: EventMessage) => void) | undefined>
    | undefined;
  useChannel(key === null ? null : format.name(key), {
    ...rest,
    onEvent: (event) => handlersByEvent?.[event.event]?.(event.payload, event),
  });
}
