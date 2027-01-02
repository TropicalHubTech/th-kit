# @tropicalhub/kit-upload

## 1.4.1

### Patch Changes

- 16d967f: Lighter pictures, both ways.

  - **Logos.** `treatLogo` kept a logo exact (lossless) up to 80 KB, several times the weight of a compressed one. It now stays exact only while that weighs at most twice the compressed version (WebP at quality 92), as most flat drawings do; gradients, photos and files already soiled by compression are compressed.
  - **Sending.** `readPicture` answers at most 1600 pixels a side (it was 2048), which is all the treatment uses, and a camera photo is a JPEG at quality 0.85 (it was 0.92). A file that travelled as it was but is heavy for its size (over 200 KB and over 0.3 bytes a pixel), as a photo saved as PNG, is drawn again: as WebP, or as JPEG where the browser cannot write WebP and nothing is see-through. It is sent as chosen when drawing it again would not make it lighter, and when it is a JPEG in the colors of print, which the server converts better.
  - Fixed: a see-through PNG named as a JPEG lost its transparency when `readPicture` had to draw it again.

  Size budget of `/pictures/client` rises: 1.35 to 1.75 KB gzip.

  What to do: `TREATMENT_REVISION` is now 3, so `treatStored` treats what is stored again, from the originals. The file `readPicture` answers may now be a WebP where it was a PNG: a policy that receives it accepts `image/png`, `image/jpeg` and `image/webp`.

## 1.4.0

### Minor Changes

- f9719e2: An upload that waits says for what: `waitingFor` is `connection` when no answer came and `server` when one came and said to come back, and null in any other status.

  - **Changes behaviour.** Without a network (`navigator.onLine` is false) the client waits for as long as it takes. It used to count those failures too and give up after a little over a minute, leaving the person to press "try again". `isOnline` in the options says it where there is no `navigator.onLine`, as in React Native.
  - `ClientUpload` has one more field, `waitingFor`: whoever builds one by hand adds it.

  Size budget rises: `/client` 7.7 to 7.85 KB gzip.

## 1.3.0

### Minor Changes

- 4d99c36: Added `preparePicture` to `/pictures`: the one call a request handler makes. It checks the bytes (PNG, JPEG, WebP or GIF) and counts the pixels before anything is treated, rejects with `ImageTooLargeError` for too many and with `PictureQueueFullError` when `maxPending` (20) calls are already in line, and with an `AbortSignal` drops who leaves before the treatment begins, whatever holds the turn. `treatLogo`, `treatPortrait`, `originalOf`, `treatPicture` and `openImage` take `{ maxPixels }` (25,000,000, a positive integer: anything else is a `RangeError`).

  - **Changes behaviour.** Only a damaged or unsupported file is answered with `UnreadableImageError`. A server without memory or out of time, and a fault of the code, used to be answered the same way and now reject with their own error. More pixels than are opened reject with `ImageTooLargeError`, which is an `UnreadableImageError`.
  - Fixed: a face cascade that failed to load once was never read again, so `treatPortrait` failed for the life of the process.
  - Fixed: `readPicture` distorted an SVG with a `viewBox` and no `width` and `height` of its own (or percentages), squeezed to half in Firefox. It is given the size of its `viewBox` before it is drawn.

  Size budgets rise: `/pictures` 6.1 to 7.1 KB gzip, `/pictures/client` 0.9 to 1.35 KB.

## 1.2.0

### Minor Changes

- 9f93ec0: Look at a file before sending it. `watchFilePreview` (`/client`) and `useFilePreview` (`/react`) say what a chosen file can be shown as (`image`, `video`, `audio`, `pdf`, or nothing) and give its address, tried in the browser by the bytes, so what it cannot draw or play is said instead of showing a broken picture. The address lasts while the upload is in the client or a screen shows it, and is then revoked. Nothing that could run as a page gets an address of the application; an SVG comes as a `data:` address. `client.fileOf(id)` gives the file of an upload, and answers null once the tab no longer has it.

  `UploadClient` has one more method, `fileOf`: whoever writes a fake of it by hand adds it.

## 1.1.1

### Patch Changes

- 989343d: The React entry points start with the `"use client"` directive so Next.js App Router components can import the hooks directly from the package subpath.

## 1.1.0

### Minor Changes

- Photos and logos made ready to show. `/pictures` has `treatLogo` (whole, centered, on its own color, without what was left around it) and `treatPortrait` (upright, framed by the face), `treatPicture`, which also answers the original to keep, and `treatStored`, which treats again what an earlier revision made. `/pictures/client` has `readPicture`, which turns any picture the browser opens into a file the server can treat. The treatment needs `sharp`, an optional peer: who does not import `/pictures` installs and loads nothing more.

## 1.0.2

### Patch Changes

- f889360: The documentation now teaches `bunx @tropicalhub/skills install`, which also works in a project that has not installed `@tropicalhub/skills` yet.

## 1.0.1

### Patch Changes

- 3f8e70c: Fixed: the bytes of a direct upload go straight to the storage, so nothing renewed its `expiresInMs` (24 hours by default): one that took longer, or was paused and continued the next day, was removed by `sweep` with parts already sent and started again from zero. Asking for the addresses of the next parts now renews it, with at most one write per half of that time.
- 55e84e6: Fixed: an `input` with a NUL character, or an emoji cut in half, was refused by Postgres and answered `unavailable`, so the browser kept trying again. It is now answered `invalid_input`.

## 1.0.0

### Major Changes

- b679072: First release. One declaration per kind of file, resumable transfers over tus 1.0.0, a folder or S3 behind one interface (through the server or straight from the browser), Postgres and memory sessions, a browser client with a queue, progress, pause and retry, React hooks, files answered in ranges and never able to run a script, and conformance suites for stores of your own.
