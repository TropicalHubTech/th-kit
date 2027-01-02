---
"@tropicalhub/kit-upload": patch
---

Lighter pictures, both ways.

- **Logos.** `treatLogo` kept a logo exact (lossless) up to 80 KB, several times the weight of a compressed one. It now stays exact only while that weighs at most twice the compressed version (WebP at quality 92), as most flat drawings do; gradients, photos and files already soiled by compression are compressed.
- **Sending.** `readPicture` answers at most 1600 pixels a side (it was 2048), which is all the treatment uses, and a camera photo is a JPEG at quality 0.85 (it was 0.92). A file that travelled as it was but is heavy for its size (over 200 KB and over 0.3 bytes a pixel), as a photo saved as PNG, is drawn again: as WebP, or as JPEG where the browser cannot write WebP and nothing is see-through. It is sent as chosen when drawing it again would not make it lighter, and when it is a JPEG in the colors of print, which the server converts better.
- Fixed: a see-through PNG named as a JPEG lost its transparency when `readPicture` had to draw it again.

Size budget of `/pictures/client` rises: 1.35 to 1.75 KB gzip.

What to do: `TREATMENT_REVISION` is now 3, so `treatStored` treats what is stored again, from the originals. The file `readPicture` answers may now be a WebP where it was a PNG: a policy that receives it accepts `image/png`, `image/jpeg` and `image/webp`.
