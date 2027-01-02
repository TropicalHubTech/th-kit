---
name: tropicalhub-kit-upload
description: Guides correct use of @tropicalhub/kit-upload, uploads from end to end for Bun (defineUpload, createUploads, createUploadRoutes, createFolderFileStore from /folder, createS3FileStore from /s3, createPostgresUploadStore from /postgres, createUploadClient from /client, useUploads, useFileDrop, useFilePaste and useFilePreview from /react, watchFilePreview from /client, fileResponse, drawImage, preparePicture, treatLogo and treatPortrait from /pictures, readPicture from /pictures/client). Use when the user asks for file upload, attachments, avatars, profile photos, company logos, a photo or logo that shows cropped, crooked, off center or with a white border, drag and drop, pasting images, previewing or opening an attachment before it is sent, progress bars, pause and resume, large files, streaming a body to disk or S3, multipart or presigned uploads, tus, serving or previewing files, range requests for video, or when code imports @tropicalhub/kit-upload. Also use to replace a hand-written upload route or a FormData parser.
---

# @tropicalhub/kit-upload

One declaration per kind of file: who may send it, how large, of which types, and what row it becomes. The kit carries the bytes, goes on after a failure and answers the file. Tables, access rules, screen text and the look of the screen stay in the application.

## Steps

1. In the shared contract package, `defineUploadPolicy({ kind, maxBytes, accept })` from `/protocol`.
2. Apply `sql/upload.sql`. Create `files` (`/folder` or `/s3`) and `createUploads({ store: createPostgresUploadStore(sql), files, definitions })`.
3. In each `defineUpload`: `parseInput` for what comes along, `authorize` before the first byte, `onComplete` to write the row.
4. Give `createUploadRoutes(uploads, { authenticate }).routes` to `Bun.serve`.
5. Run `uploads.sweep()` in a periodic job, with `isInUse` asking your table.
6. In the browser, one `createUploadClient` outside of any screen, and the hooks of `/react`.
7. Open files with `fileResponse`, after checking who may see them.

## Right patterns

- `onComplete` in one transaction: find the row by `file.uploadId`; answer it if its owner is `ownerId`, refuse if it is somebody else; ask for the access again; insert with `uploadId` as the key.
- Keep `fileId`, `name`, `size` and `contentType` in your row. Never keep a path or an address.
- Remove the bytes after the transaction that removed the row, in a job that can be tried again.
- Show an attachment as soon as `add` answers: the id is already the final one.
- Look at a file before sending it: `useFilePreview(idOrFile)`. A click on the thumbnail opens it large; `url === null` means not clickable, and `absent` means use the preview of the server. Never your own map of object URLs.
- Turn `error.code` into screen text in one place.
- A photo of a person or a logo: `readPicture` from `/pictures/client` in the browser, then `preparePicture(bytes, treatPortrait)` or `treatLogo` from `/pictures` in `onComplete` or in the route that receives it (`bun add sharp@^0.35.6`): it checks the bytes and the pixels, keeps the line short and takes `signal`. Do not write your own queue or sort the library's messages: only `UnreadableImageError` (and its `ImageTooLargeError`) is the file's fault. Never ask for a crop, a square or a format. The recipe is in the full reference, under Photos and logos.
- Previews: `drawImage`, then `files.put(`${fileId}.preview`, bytes)`. A failed preview never refuses the file.

## Pitfalls

- `onComplete` can run twice. An insert without the key of the upload makes two rows.
- The browser chooses `uploadId`. Answering a row without comparing its owner gives one person the row of another.
- Throwing `UploadError` in `onComplete` removes the file. For a failure of your own database, let the error through: the file stays and the browser tries again.
- `URL.createObjectURL` on a chosen HTML or SVG file gives a page that acts as your application, and leaks until revoked.
- The type the browser says is only a hint. Decide by `file.contentType`.
- Do not write your own `Content-Disposition` or serve the folder as static files: an SVG or HTML opened from your address runs as your site.
- Without `sweep`, what people give up on stays on the disk.
- The memory stores are for tests.
- `isDirect` needs CORS on the bucket and the address of the bucket in the content security policy. Start without it.
- Which files a person may send or see is a business decision: ask, do not invent it.

Full reference: `node_modules/@tropicalhub/kit-upload/llms-full.txt`.
