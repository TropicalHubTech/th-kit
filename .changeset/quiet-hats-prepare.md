---
"@tropicalhub/kit-upload": minor
---

Added `preparePicture` to `/pictures`: the one call a request handler makes. It checks the bytes (PNG, JPEG, WebP or GIF) and counts the pixels before anything is treated, rejects with `ImageTooLargeError` for too many and with `PictureQueueFullError` when `maxPending` (20) calls are already in line, and with an `AbortSignal` drops who leaves before the treatment begins, whatever holds the turn. `treatLogo`, `treatPortrait`, `originalOf`, `treatPicture` and `openImage` take `{ maxPixels }` (25,000,000, a positive integer: anything else is a `RangeError`).

- **Changes behaviour.** Only a damaged or unsupported file is answered with `UnreadableImageError`. A server without memory or out of time, and a fault of the code, used to be answered the same way and now reject with their own error. More pixels than are opened reject with `ImageTooLargeError`, which is an `UnreadableImageError`.
- Fixed: a face cascade that failed to load once was never read again, so `treatPortrait` failed for the life of the process.
- Fixed: `readPicture` distorted an SVG with a `viewBox` and no `width` and `height` of its own (or percentages), squeezed to half in Firefox. It is given the size of its `viewBox` before it is drawn.

Size budgets rise: `/pictures` 6.1 to 7.1 KB gzip, `/pictures/client` 0.9 to 1.35 KB.
