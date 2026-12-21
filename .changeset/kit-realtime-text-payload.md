---
"@tropicalhub/kit-realtime": patch
---

Fixed: `appendEvent` with a string payload that is not JSON stored the row and then threw, and that row made the sweep and every new handshake fail (503) until it left the window. A text payload is now read back as it was written.
