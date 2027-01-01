# Realtime as a declarative base

## Layers

1. **Transactional outbox**: whoever changes state writes the event in the same transaction; delivery never depends on the process being up at that instant.
2. **Server hub**: delivers from the outbox through database notification plus a safety sweep, with no per-connection query, reading the row by its exact id so as not to skip an id that committed later.
3. **Declared channel**: each channel type is declared in one place with: name format, how to authorize (credential by token, by owner session, admin only), which events flow, and the typed payload of each. Authorization is checked on every subscription, and a nonexistent, malformed, or someone else's channel gives the same response, so nobody can probe ids. Creating a new channel is declaring it, never editing the hub.
4. **Resumption**: the client reports the last id seen; the server resends what was missed, or asks for a full reload when the history is not reliable. An event carries little: what the screen needs to reconcile, never sensitive data.
5. A single **browser client**: one socket per page, reconnection with backoff and jitter, resumption, fallback to polling when the socket fails, a single point for reading the initial state and re-reading after a gap.
6. **Default limits**: connections per IP and in total, subscriptions per connection, message rate and size, origin checked, session rechecked at intervals, backpressure, clean shutdown.

## What a new feature should need to declare

Channel name, authorization rule, events, and payloads. The rest comes from the base.

## In production

The socket endpoint is served on the same host as the store, with the proxy forwarding the upgrade; a host-bound cookie does not travel to another domain.
