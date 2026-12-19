# @tropicalhub/kit-upload

Uploads from end to end: one declaration per kind of file, resumable transfers (tus 1.0.0), a folder or S3 behind one interface, a browser client with a queue, React hooks and safe downloads. Your tables, who may do what, screen text and what a file means stay in the application. No dependency.

## Declare

```ts
// shared with the screen, which refuses early by the same rule
import { defineUploadPolicy } from "@tropicalhub/kit-upload/protocol";

export const noteFilePolicy = defineUploadPolicy({
  kind: "note.file",
  maxBytes: 100 * 1024 * 1024,
  accept: ["image/*", "application/pdf"], // without it, anything
});
```

```ts
import { createUploads, defineUpload } from "@tropicalhub/kit-upload";

const uploads = createUploads({
  store: createPostgresUploadStore(sql), // /postgres; apply sql/upload.sql first
  files, // createFolderFileStore (/folder) or createS3FileStore (/s3)
  definitions: [
    defineUpload({
      policy: noteFilePolicy,
      parseInput: noteInput.parse,
      authorize: ({ viewer, input }) => canEditNote(viewer.id, input.noteId),
      onComplete: ({ file, input, ownerId }) =>
        sql.begin(async (transaction) => {
          const known = await findFile(transaction, file.uploadId);
          if (known?.ownerId === ownerId) return known;
          if (known) throw new UploadError("invalid_request"); // the browser chose an id of somebody else
          if (!(await canEditNote(ownerId, input.noteId))) throw new UploadError("not_found");
          return insertFile(transaction, { id: file.uploadId, ...file, noteId: input.noteId });
        }),
    }),
  ],
  onError: (error, { kind, step }) => report(error, { kind, step }),
});
const { routes } = createUploadRoutes(uploads, { authenticate: (request) => sessionOf(request) });
```

- `authorize` is asked before the first byte. Access can end while a file travels: ask again in `onComplete`, inside your transaction.
- `onComplete` may run again for the same upload, when its answer was lost. Use `file.uploadId` as the key of your row, and when the row exists answer it before anything else.
- The browser chooses `file.uploadId`. A row with that id and another owner is refused, never answered: keep `ownerId` in your row and compare.
- In `onComplete`, an `UploadError("your_code", { status: 409 })` refuses the file, removes it and reaches the browser with the code. Any other error keeps the file and the browser tries again.
- `file.contentType` is what the bytes say. `name` is clean of paths and control characters, and is still text of a person: show it as text.
- A wrong declaration throws at boot, and the message says what to change.

Run `uploads.sweep()` in a periodic job: it removes what stopped arriving a day ago and the answers nobody needs any more. Give `isInUse: (fileId) => ...`, a query for a row of yours that points to the file: it is asked about the rare file that arrived whole and whose answer was lost, and removes it when no row needs it. Without it, that file stays and `onError` says so, with the step `left`.

## Where the bytes go

- `createFolderFileStore(dir)`: a disk of this machine, or one that every instance mounts. A file only gets its final name when it is whole.
- `createS3FileStore({ bucket, region, accessKeyId, secretAccessKey, endpoint?, prefix? })`: S3, R2, MinIO, SeaweedFS. Large files go in parts while they arrive. Add a lifecycle rule to the bucket that aborts incomplete multipart uploads after two days.
- `files.put(id, bytes)`, `files.read(id)`, `files.remove(id)` also serve what you make yourself, such as a preview: ids are lowercase letters, digits, `.`, `_` and `-`, so `` `${fileId}.preview` `` works.
- When your row goes away, the bytes are yours to remove: `files.remove(fileId)`, after the transaction that removed the row.

### Straight from the browser to S3

Set `isDirect: true` in the policy. Parts go in parallel to addresses signed for one hour, and the server only opens the file at the end, with the same checks. An address takes one part of its exact size, and none after the upload is finished, so what was checked cannot be changed. The bucket needs CORS for `PUT` from your address, and the content security policy of the page needs the address of the bucket in `connect-src`. Use it when files are large or your server is far from the people; otherwise the normal way has fewer moving parts.

## HTTP

`routes` goes into `Bun.serve`; `fetch(request)` answers null when the address is not one of these.

| Route                          | What it does                                                  |
| ------------------------------ | ------------------------------------------------------------- |
| `POST /uploads`                | creates, with the first bytes in the same request if you want |
| `HEAD /uploads/:id`            | how far it got (tus)                                          |
| `GET /uploads/:id`             | the same as JSON, with the result when done                   |
| `PATCH /uploads/:id`           | more bytes, from `Upload-Offset` on                           |
| `DELETE /uploads/:id`          | gives up and removes what arrived                             |
| `GET /uploads/:id/parts`       | addresses for a direct upload                                 |
| `POST /uploads/:id/completion` | ends a direct upload                                          |

Refusals are `{ error: { code } }`: `unauthenticated` 401, `not_found` 404 (also for an upload of somebody else), `unknown_kind`, `invalid_request`, `invalid_name`, `invalid_input`, `empty_file`, `file_too_large` 413, `type_not_allowed` 415, `offset_mismatch` 409, `busy` 423, `checksum_mismatch` 460, `too_many_uploads` 429, `unavailable` 503, and your own.

- Other sites are refused unless named in `origins`: every route that changes something asks for a header that a page of another site cannot send.
- A proxy in front must let the body through without keeping it whole (`proxy_request_buffering off` in nginx) and accept at least the size of one part (8 MiB from this client).
- The client halves its parts by itself when something on the way answers 413.
- `Bun.serve` refuses a body above 128 MiB: raise `maxRequestBodySize` only if clients that send everything in one request matter to you.
- Several instances can serve the same uploads, with the same Postgres and the same file store. Their clocks must agree within `leaseMs`, 15 seconds.
- A file that comes from somewhere else, such as a download or a plain form body: `uploads.receive(viewer, { kind, name, input, body: stream })`. Same checks, same `onComplete`, size not needed.

## Browser

```ts
import { createUploadClient } from "@tropicalhub/kit-upload/client";

export const uploadClient = createUploadClient({
  endpoint: "/api/uploads",
  policies: [noteFilePolicy],
});
```

Create it once, outside of any screen: what is being sent goes on when the screen closes.

- `add` answers the ids at once, so a text can already point to a file that is still going. The id is the `uploadId` of the server.
- `getSnapshot()` gives `status` (`queued`, `sending`, `waiting`, `paused`, `finishing`, `done`, `failed`), `progress`, `bytesPerSecond`, `secondsLeft`, `error.code` and `result`. Only the entry that changed is a new object.
- `pause`, `resume`, `retry`, `cancel`, `dismiss`. Finished ones stay in the list until `dismiss`, or leave after `keepDoneMs`.
- It tries again by itself when the connection fails, faster when the browser says the network is back, and stops at a refusal.
- On another site, `withCredentials: true` sends the cookies, and the server names this site in `origins`.
- On a shared computer, `resumeScope: personId` keeps one person from continuing the file of another.
- After a reload the browser no longer has the file: choosing the same file again continues from where it was.
- Files are read in slices, never whole.

In React, `<UploadProvider client={uploadClient}>`, then `useUploads(filter)` with the filter kept by `useCallback`, `useFileDrop({ onFiles })` (spread `handlers`, style by `isOver`) and `useFilePaste({ onFiles })`. The hooks draw nothing.

## Opening files

`fileResponse(request, file, { contentType, name, as, etag })` answers ranges, `HEAD` and `304`. Pictures, video, audio and PDF open in the browser; SVG, HTML and everything else is downloaded, always. Check who may see it first: this function only answers. `embeddedBy: "same-site"` lets pages of another subdomain show it. With S3, `files.signedUrl(fileId, { expiresInSeconds, name, contentType, as })` gives an address with the same rule of what may open.

`drawImage(source, { box })` makes a preview or an avatar in WebP and leaves out what the camera wrote in the photo, such as the place. It answers null when the file is not a picture or is too large to open.

## Testing

```ts
import { createTestTransport, runFileStoreConformance } from "@tropicalhub/kit-upload/testing";

runFileStoreConformance("my store", async () => createMyStore());
const transport = createTestTransport(http.fetch, ({ count }) => (count === 3 ? "after" : null));
```

`createMemoryUploadStore` and `createMemoryFileStore` are for tests and for a first look. They lose everything when the process ends.

## Not in here

Virus scan (call one in `onComplete` or in a job, before you show the file), video conversion, and folders or versions of files.

<!-- exports:start -->
<!-- exports:end -->

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-upload`

- `function assertFileId(fileId: string): void`: A file id never leaves the place the store gives it.
- `type ByteSource`
- `function checkFile(`: What can be refused before a byte is sent.
- `const contentDisposition`: The RFC 5987 form: any name, in any language, without a way out of the header.
- `function createMemoryFileStore(): FileStore &`: The fake file store.
- `function createMemoryUploadStore(): UploadStore`: The fake upload store: the same rules as Postgres, in memory.
- `function createUploadRoutes<Viewer extends Uploader>(`
- `function createUploads(options: UploadsOptions): Uploads`
- `function decodeMetadata(header: string): Record<string, string> | null`: Null when the header is not well formed.
- `const DEFAULT_UPLOAD_PATH`
- `const defineUpload`
- `function defineUploadPolicy<const Policy extends UploadPolicy>(policy: Policy): Policy`
- `const DETECT_BYTES`: How many bytes `detectContentType` looks at.
- `function detectContentType(head: Uint8Array, name`: The content type by the first bytes; the name only chooses inside a family that is safe whichever it is.
- `async function drawImage(`: Draws a picture again, inside a box and never larger than it was, as WebP.
- `interface DrawnImage`
- `const encodeMetadata`: The `Upload-Metadata` header: keys in the open, values in base64.
- `const fileKind`: How a browser shows the file by itself, safely.
- `type FileKind`
- `function fileResponse(request: Request, file: Blob, options: FileResponseOptions): Response`
- `interface FileResponseOptions`
- `interface FileStore`: The bytes.
- `interface FileTarget`: The part of a record the file store works with.
- `class IncompleteFileError extends Error`: Bytes that should be there are not.
- `const isTypeAccepted`
- `interface NewUpload`
- `const OFFSET_CONTENT_TYPE`
- `interface ReceivedFile`
- `interface SignedPart`: Where one part of a file goes, on the storage itself.
- `interface SignedParts`: The next parts to send.
- `const TUS_VERSION`
- `const UNKNOWN_TYPE`
- `const UPLOAD_ERRORS`: Why an upload was refused.
- `class UploadDeclarationError extends Error`
- `interface UploadDefinition<Input`
- `interface Uploader`: Who is sending.
- `class UploadError extends Error`: A refusal, with a stable code.
- `interface UploadErrorBody`
- `type UploadErrorCode`
- `interface UploadErrorContext`
- `interface UploadPolicy`: The rule of one kind of file, declared once and checked on both sides.
- `interface UploadProgress`
- `interface UploadRecord`: A file on its way, as the stores know it.
- `interface UploadRoutes`
- `interface UploadRoutesOptions<Viewer extends Uploader`
- `interface Uploads`
- `interface UploadsOptions`
- `interface UploadStore`: The uploads in progress.
- `interface UploadView`

### `@tropicalhub/kit-upload/client`

- `function checkFile(`: What can be refused before a byte is sent.
- `interface ClientUpload<Result`
- `const createFetchTransport`: With `fetch`: progress only at the end of each part.
- `function createUploadClient(options: UploadClientOptions`
- `function decodeMetadata(header: string): Record<string, string> | null`: Null when the header is not well formed.
- `const DEFAULT_UPLOAD_PATH`
- `function defineUploadPolicy<const Policy extends UploadPolicy>(policy: Policy): Policy`
- `const encodeMetadata`: The `Upload-Metadata` header: keys in the open, values in base64.
- `const fileKind`: How a browser shows the file by itself, safely.
- `type FileKind`
- `async function filesFrom(`: Call it in the event itself, before anything else is awaited: the browser empties the transfer right after.
- `const hasFiles`: Whether what is being dragged has files: a piece of text or a link of the page does not light up the area.
- `const isTypeAccepted`
- `interface NewClientUpload`
- `const OFFSET_CONTENT_TYPE`
- `interface ResumeStorage`: What survives a reload.
- `interface SignedPart`: Where one part of a file goes, on the storage itself.
- `interface SignedParts`: The next parts to send.
- `interface TransferLike`
- `type Transport`: Rejects when there was no answer at all.
- `interface TransportRequest`
- `interface TransportResponse`
- `const TUS_VERSION`
- `const UPLOAD_ERRORS`: Why an upload was refused.
- `interface UploadClient`
- `interface UploadClientOptions`
- `class UploadDeclarationError extends Error`
- `interface UploadErrorBody`
- `type UploadErrorCode`
- `class UploadFailure extends Error`
- `type UploadFailureCode`: A refusal of the server, or `cancelled` by the person, or `closed` with the client.
- `interface UploadPolicy`: The rule of one kind of file, declared once and checked on both sides.
- `type UploadStatus`
- `interface UploadView`
- `const xhrTransport: Transport`: With XMLHttpRequest, in browsers and React Native: `fetch` does not say how much of a body has gone.

### `@tropicalhub/kit-upload/folder`

- `function createFolderFileStore(dir: string): FileStore`: `dir` gets two folders: `files`, with what is whole, and `arriving`.

### `@tropicalhub/kit-upload/postgres`

- `function createPostgresUploadStore(sql: SQL): UploadStore`

### `@tropicalhub/kit-upload/protocol`

- `function checkFile(`: What can be refused before a byte is sent.
- `function decodeMetadata(header: string): Record<string, string> | null`: Null when the header is not well formed.
- `const DEFAULT_UPLOAD_PATH`
- `function defineUploadPolicy<const Policy extends UploadPolicy>(policy: Policy): Policy`
- `const encodeMetadata`: The `Upload-Metadata` header: keys in the open, values in base64.
- `const fileKind`: How a browser shows the file by itself, safely.
- `type FileKind`
- `const isTypeAccepted`
- `const OFFSET_CONTENT_TYPE`
- `interface SignedPart`: Where one part of a file goes, on the storage itself.
- `interface SignedParts`: The next parts to send.
- `const TUS_VERSION`
- `const UPLOAD_ERRORS`: Why an upload was refused.
- `class UploadDeclarationError extends Error`
- `interface UploadErrorBody`
- `type UploadErrorCode`
- `interface UploadPolicy`: The rule of one kind of file, declared once and checked on both sides.
- `interface UploadView`

### `@tropicalhub/kit-upload/react`

- `interface FileDropHandlers`
- `const UploadProvider`: Keep the client outside of any screen: what is being sent goes on when the screen closes.
- `function useFileDrop(options:`: Spread `handlers` on the area.
- `function useFilePaste(options:`: For `onPaste`: takes a picture or files from the clipboard, and leaves text alone.
- `function useUploadClient(): UploadClient`
- `function useUploads(filter?: (upload: ClientUpload)`: The uploads, live.

### `@tropicalhub/kit-upload/s3`

- `function createS3FileStore(options: S3FileStoreOptions): S3FileStore`
- `class S3Error extends Error`: The storage refused or could not be reached.
- `interface S3FileStore extends FileStore`
- `interface S3FileStoreOptions`

### `@tropicalhub/kit-upload/testing`

- `function createTestTransport(`: A transport over your own handler, without a network, that can fail the way networks do.
- `function patternedBytes(size: number, seed`: Bytes that differ along the file: a piece in the wrong place shows.
- `function runFileStoreConformance(`: `sizes` are the files it sends: the default covers small, uneven and larger than one part of S3.
- `function runUploadStoreConformance(`

<!-- exports:end -->
