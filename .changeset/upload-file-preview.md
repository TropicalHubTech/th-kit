---
"@tropicalhub/kit-upload": minor
---

Look at a file before sending it. `watchFilePreview` (`/client`) and `useFilePreview` (`/react`) say what a chosen file can be shown as (`image`, `video`, `audio`, `pdf`, or nothing) and give its address, tried in the browser by the bytes, so what it cannot draw or play is said instead of showing a broken picture. The address lasts while the upload is in the client or a screen shows it, and is then revoked. Nothing that could run as a page gets an address of the application; an SVG comes as a `data:` address. `client.fileOf(id)` gives the file of an upload, and answers null once the tab no longer has it.

`UploadClient` has one more method, `fileOf`: whoever writes a fake of it by hand adds it.
