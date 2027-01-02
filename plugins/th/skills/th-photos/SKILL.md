---
name: th-photos
description: "Tropical Hub rule that every photo or logo entering an app is treated automatically before use: the person sends the image as they have it, in any format and aspect ratio, and the app delivers it ready. A logo loses its excess margins, is centered, and has its background filled with its own color, without being cropped, distorted, or redrawn; a person's photo is straightened and framed on the face. The treatment comes from the @tropicalhub/kit-upload package (/pictures on the server, /pictures/client in the browser); the skill says how to use it, keep the original, and redo old photos. Use when creating or changing any upload, replacement, or display of a profile photo, avatar, client or company logo, cover, or user-submitted image, when importing images from another system, and when someone says the photo or logo is ugly (\"feia\"), cropped (\"cortada\"), crooked (\"torta\"), stretched (\"esticada\"), blurry (\"borrada\"), small (\"pequena\"), off-center (\"descentralizada\"), or has bars (\"com tarja\")."
---

# Treat the photo before using it

People using the app do not edit images. They send a screenshot, the file from a website, or a phone photo, and the result has to look like someone made it. So no photo is stored or shown raw: the app treats it first, without asking anything.

## What the result must have

**Client or company logo**
- Whole and with its original proportions: never cropped, stretched, recolored, or redrawn by AI.
- No excess around it, centered, in a square, with similar breathing room on all of them, so that a list of logos looks like a set.
- Background filled with the color the logo already has. A logo with no background gets the color it is readable on, and a white logo does not vanish into white.
- The same in light and dark themes: the background is part of the image.

**Photo of a person**
- Upright, with the face in the middle, room for hair and shoulders, without the black bars of a screenshot.
- Nothing on the face is retouched. The face is only located for framing, never recognized or stored as data.

**Both**
- Sharp on high-density screens (twice the largest place it appears) and lightweight.
- Without what the camera wrote into the file: location, device, and time.

Other user-submitted images (cover, product, attachment with a thumbnail) follow the same principle: straighten, strip the camera data, limit the size, and frame for the place where it appears. Documents, bug screenshots, and attachments that someone is going to read stay as they came.

## How to do it

1. **Install the treatment; do not copy or rewrite it.** `bun add @tropicalhub/kit-upload sharp@^0.35.6` (1.3.0 or newer). The hard cases (logo trimmed flush, knocked out, on a gradient, screenshot with margins) are already solved and tested there. The full example is under "Photos and logos" in the package's `AGENTS.md`. `sharp` is loaded only by whoever imports `/pictures`.
2. **Treat on the server, on the single path that writes.** From `@tropicalhub/kit-upload/pictures`, whatever answers a request calls `preparePicture(bytes, treatLogo)` or `preparePicture(bytes, treatPortrait)`, which returns the treated image and the original: it refuses, before treating, what is not a PNG, JPEG, WebP or GIF, too many pixels and a line that is already full, and in a route it takes the request's `signal`. A job that goes one by one, such as an import or the initial load, calls `treatPicture`. Every entry goes through there: screen, import, integration, and initial load. Only `UnreadableImageError` (with its `ImageTooLargeError`) is the file's fault, and the response says so on the photo field; any other failure is the server's. It works with the kit's own upload (in `onComplete`) and with any other: it only needs the bytes.
3. **In the browser, only read and show.** The chosen photo is shown before sending with `useFilePreview` of `@tropicalhub/kit-upload/react`. `readPicture(file, { maxBytes })`, from `@tropicalhub/kit-upload/pictures/client`, accepts any format the browser opens, redraws what the server cannot open (SVG, HEIC, AVIF), and shrinks what is too large. The API checks again from the bytes: type, size, and pixel count.
4. **Keep the original** next to the treated one, with the treatment revision and the time. Without it, a better treatment has nothing to start from.
5. **Redo the existing ones.** `treatStored` treats those stored before this rule or by an earlier revision, one at a time, in the worker, at startup. One that fails stays as it is and is reported. A new package version with better treatment brings a new `TREATMENT_REVISION`, and they are redone automatically.
6. **Change the image address on every change** (version in the URL), otherwise the browser keeps showing the old one.

## On the screen

- A button to choose the file, and nothing else: no manual cropping, no asking for a square image, aspect ratio, format, or size limit. The help text says they can send it as it is.
- While it is being treated, the chosen image appears with a waiting indicator; then it gives way to the finished one, without flicker.
- The person sees the finished result and can replace or remove it. If it fails, the previous one comes back.
- An image that is too small is accepted, with a warning that it may not be sharp.
- The place that shows the photo has a fixed side and does not crop the logo again. Logos in a rounded-corner square; people in a circle.

## Verification

Look at the result, not just the test. Build a before-and-after sheet and check, in light and dark, at the smallest and largest size it appears:

- **Logo:** screenshot with margins; wide wordmark; tall logo; white with no background; dark with no background; trimmed flush; rounded-corner icon, with and without a white background; knocked-out lettering; gradient; tiny file; heavily compressed JPG.
- **Person:** sideways phone photo; small face in a corner; full body; plain wall behind; screenshot with bars; photo with no face at all.
- **File:** corrupted, with a wrong extension, huge, animated.
- **Server:** many at once. Open one at a time in each process: each image takes hundreds of megabytes in the worst case.

Found a case that comes out badly: fix it in TH Kit, in `packages/kit-upload/src/pictures`, with a test for the case and `TREATMENT_REVISION` plus one, so that every app gets it on update.

An app that still has the old copy (`packages/images`): install the package, switch the imports, delete the copy and `read-photo.ts`. `readPicture` returns a file, no longer base64 text.
