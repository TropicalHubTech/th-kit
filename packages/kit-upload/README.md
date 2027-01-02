<div align="center">

# 📤 @tropicalhub/kit-upload

**Uploads from end to end. One declaration says who may send what; the file arrives whole through a bad connection, a reload or a restart of the server, to a folder or to S3.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-upload?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-upload)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-upload?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-upload)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-upload)

</div>

---

## ✨ Why

- 🔁 **Goes on from where it stopped.** Connection lost, page reloaded, server restarted: only what did not arrive is sent again.
- 🌊 **Streams.** A file of any size goes through without staying in memory, on the way in and on the way out.
- 🔎 **Looks inside the file.** The type comes from the bytes, not from the name or from what the browser says.
- 🗄️ **A folder, S3 or your own store.** The same code, proven by a suite you can run against yours.
- 🚀 **Straight to S3 when you want.** Parts go in parallel from the browser to the storage, and your server still checks the file at the end.
- 📊 **A client with everything a screen needs.** Queue, progress, speed, time left, pause, resume, retry, cancel, drop, paste and folders.
- 🤝 **An open protocol.** It speaks [tus 1.0.0](https://tus.io/protocols/resumable-upload), so clients for phones and other languages work too.
- 👀 **Seen before it is sent.** The chosen picture, video, sound or PDF has an address to show it, only when the browser can, and released by the kit.
- 🛡️ **Safe to open.** Downloads answer ranges for video, and nothing that could run a script opens in the browser.
- 🖼️ **Photos and logos ready to show.** A logo comes out whole and centered on its own color, a person framed by the face, whatever was sent.
- 📦 **No dependency.** The client weighs <!-- bench:size.sizes.kit-upload/client.gzipBytes /1000 -->7.7 KB in the browser. Only the treatment of photos needs `sharp`, in an entry of its own.

## 📦 Install

```bash
bun add @tropicalhub/kit-upload
```

## 🚀 Quick start

The server:

```ts
import {
  createUploadRoutes,
  createUploads,
  defineUpload,
  defineUploadPolicy,
} from "@tropicalhub/kit-upload";
import { createFolderFileStore } from "@tropicalhub/kit-upload/folder";
import { createPostgresUploadStore } from "@tropicalhub/kit-upload/postgres";

const files = createFolderFileStore("./files"); // or createS3FileStore({ bucket, region, ... })

const uploads = createUploads({
  store: createPostgresUploadStore(sql), // apply sql/upload.sql first
  files,
  definitions: [
    defineUpload({
      policy: defineUploadPolicy({
        kind: "note.file",
        maxBytes: 100 * 1024 * 1024,
        accept: ["image/*", "application/pdf"],
      }),
      parseInput: noteInput.parse, // { noteId }
      authorize: ({ viewer, input }) => canEditNote(viewer.id, input.noteId),
      onComplete: ({ file, input, ownerId }) => saveNoteFile(file, input.noteId, ownerId),
    }),
  ],
});

const { routes } = createUploadRoutes(uploads, { authenticate: sessionOf });
Bun.serve({ routes: { ...routes } });
```

The browser:

```ts
import { createUploadClient } from "@tropicalhub/kit-upload/client";

const client = createUploadClient({ policies: [noteFilePolicy] });
const [id] = client.add({ kind: "note.file", file, input: { noteId } });

client.subscribe(() => console.log(client.getSnapshot()[0]?.progress)); // 0 to 1
const row = await client.finished(id); // what onComplete answered
```

In React:

```tsx
import { useFileDrop, useUploadClient, useUploads } from "@tropicalhub/kit-upload/react";

const client = useUploadClient();
const sending = useUploads();
const { isOver, handlers } = useFileDrop({
  onFiles: (files) =>
    client.add(files.map((file) => ({ kind: "note.file", file, input: { noteId } }))),
});
```

Looking at a chosen file, before or after it is sent:

```tsx
const preview = useFilePreview(uploadId); // or the File itself
// preview.kind: "image" | "video" | "audio" | "pdf" (with preview.url), "reading", "file" (cannot be shown), "absent" (use the server's)
```

Opening a file:

```ts
const file = await files.read(row.fileId);
return file
  ? fileResponse(request, file, { contentType: row.contentType, name: row.name, etag: row.fileId })
  : new Response(null, { status: 404 });
```

A logo or the photo of a person, treated when it arrives (`bun add sharp@^0.35.6`):

```ts
import { preparePicture, treatLogo } from "@tropicalhub/kit-upload/pictures";

// A route that receives the picture, after its sign-in, with `maxRequestBodySize` on the server: each call in line holds its file.
// Or treatPortrait, for a person.
const bytes = new Uint8Array(await request.arrayBuffer());
const { treated, original } = await preparePicture(bytes, treatLogo, { signal: request.signal });
await files.put(`${id}.treated`, treated.bytes, treated.contentType);
```

In `onComplete` of an upload, call it the same way without `signal`: there is no request there.

It refuses what is not a picture, too many pixels (`ImageTooLargeError`) and a line that is full (`PictureQueueFullError`). On Linux, `MALLOC_MMAP_THRESHOLD_=131072` in the environment of the service gives the memory of a large picture back to the system.

## 📚 API

| Entry                                     | What it has                                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-upload`                 | `defineUpload`, `createUploads`, `createUploadRoutes`, `fileResponse`, `detectContentType`, `drawImage`, fakes    |
| `@tropicalhub/kit-upload/protocol`        | `defineUploadPolicy`, `checkFile`, `fileKind`, error codes, safe for the browser                                  |
| `@tropicalhub/kit-upload/client`          | `createUploadClient`, `watchFilePreview`, `filesFrom` (drop and paste, folders included), transports              |
| `@tropicalhub/kit-upload/react`           | `UploadProvider`, `useUploads`, `useUploadClient`, `useFileDrop`, `useFilePaste`, `useFilePreview`                |
| `@tropicalhub/kit-upload/folder`          | `createFolderFileStore(dir)`                                                                                      |
| `@tropicalhub/kit-upload/pictures`        | `preparePicture`, `treatLogo`, `treatPortrait`, `treatPicture`, `treatStored`; needs `sharp`                      |
| `@tropicalhub/kit-upload/pictures/client` | `readPicture`: any picture the browser opens, as a file the server can treat                                      |
| `@tropicalhub/kit-upload/s3`              | `createS3FileStore({ bucket, region, ... })`, for S3 and what speaks like it                                      |
| `@tropicalhub/kit-upload/postgres`        | `createPostgresUploadStore(sql)`; table in `sql/upload.sql`                                                       |
| `@tropicalhub/kit-upload/testing`         | `runFileStoreConformance`, `runUploadStoreConformance`, `createTestTransport` (a network that fails when you say) |

The rules, the refusal codes, the limits and the setup of S3 are in [AGENTS.md](./AGENTS.md).

## 🤖 For AI agents

`AGENTS.md`, `llms.txt` and `llms-full.txt` ship in the package, with a skill under `skills/`: `bunx @tropicalhub/skills install`.

## 📄 License

MIT
