# Testing React screens with the fake client

`createFakeRealtimeClient(options?)` from `@tropicalhub/kit-realtime-client/testing` implements `RealtimeClient` without a network.

| Method                           | Effect                                                                  |
| -------------------------------- | ----------------------------------------------------------------------- |
| `emit(channel, event, payload?)` | Delivers an event to every subscriber of the channel (ids 1, 2, 3...)   |
| `resync(channel)`                | Runs every `onResync` of the channel                                    |
| `forbid(channel)`                | Runs every `onForbidden`                                                |
| `setStatus(status)`              | Changes what `useRealtimeStatus` renders                                |
| `runPolls(channel)`              | Awaits every `poll` of the channel                                      |
| `subscribersOf(channel)`         | Live subscribers: assert a mount subscribed and an unmount unsubscribed |

Option `resyncOnSubscribe` (default `true`): each subscribe schedules `onResync` in a microtask, like the first live subscription of the real client. A test that counts fetches expects exactly one after mounting; a test that drives resync by hand passes `false`.

Wrap every state-changing call in `act(...)`. Set `IS_REACT_ACT_ENVIRONMENT` to `true` and register a DOM (`@happy-dom/global-registrator`) before rendering in `bun:test`.

Rules worth a test, each in the narrowest test that owns it:

- A typed event updates what the screen shows.
- `onResync` loads the data (and the screen does not load it a second time on mount).
- A `null` key listens to nothing (`subscribersOf(channel)` is empty) and a value subscribes.
- Changing the key unsubscribes the old channel and subscribes the new one.
- `forbid(channel)` shows the "not available" state; `setStatus("polling")` shows the degraded indicator.

Reconnect, replay and backoff belong to the client package: prove them with `createFakeSocketHarness` there, not through React.
