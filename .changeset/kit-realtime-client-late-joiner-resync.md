---
"@tropicalhub/kit-realtime-client": patch
---

Fixed: a subscriber added to a channel while the socket was down never got `onResync` when the channel resumed without a gap, so that screen stayed without its first state. It is now called once for whoever joined meanwhile; the subscribers that were already there are not asked to read again.
