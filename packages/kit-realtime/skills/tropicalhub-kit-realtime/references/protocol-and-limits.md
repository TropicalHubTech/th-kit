# Wire protocol and limits

JSON text frames only. A custom client may use `parseClientMessage`, `parseServerMessage`, `compareEventIds` and `isEventId` from `@tropicalhub/kit-realtime/protocol`.

- Client to server: `{ type: "subscribe", channel, after? }` (`after` is the last event id seen, a decimal string), `{ type: "unsubscribe", channel }`, `{ type: "ping" }`.
- Server to client: `hello` (`heartbeatSeconds`, `authenticated`), `subscribed` (`cursor`, `resync`), `unsubscribed`, `event` (`channel`, `id`, `event`, `payload`, `at`), `error` (`code`, `channel?`), `heartbeat`, `pong`.
- Error codes (`ErrorCode`): `forbidden`, `invalid_message`, `rate_limited`, `too_many_subscriptions`, `unavailable`.
- Close codes (`CloseCode`): 1001 going away, 1008 policy violation (rate limit), 1013 try again later (slow consumer), 4401 session ended, 4403 access changed (reconnect at once).
- Event ids are bigints sent as strings: compare with `compareEventIds`, never `<` on strings or `Number`.
- `subscribed.resync` true means the client cannot trust its state: first subscription (no `after`), trimmed history, or more missed events than `maxReplay`. Replayed events, if any, follow.
- The server sends `heartbeat` every 20 s (`HEARTBEAT_SECONDS`). A client that hears nothing for twice that treats the socket as dead.

Default limits (`DEFAULT_HUB_LIMITS`, override with `limits`): `maxConnections` 10000, `maxConnectionsPerIp` 20, `maxSubscriptionsPerConnection` 16, `messageBurst` 40 (or twice the subscriptions, when that is more), `messagesPerSecond` 4, `ringSize` 256, `maxPayloadBytes` 8192, `backpressureBytes` 524288, `maxReplay` 200. Fixed: 1024-byte client frames, channel names up to 200 characters.

Hub options with timers: `sweepMs` 2000, `tickMs` 5000, `heartbeatMs` 20000, `sessionCheckMs` 60000, `sweepWindowSeconds` 30.

Error sink keys sent to `onError`: `realtime_relay_failed`, `realtime_subscribe_failed`, `realtime_authenticate_failed`, `realtime_session_check_failed`, `realtime_listen_failed`.
