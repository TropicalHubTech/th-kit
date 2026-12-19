// Files sent to a note: one declaration, the routes, and what the browser runs. Memory here; Postgres and S3 (or a folder) in production.
import {
  createMemoryFileStore,
  createMemoryUploadStore,
  createUploadRoutes,
  createUploads,
  defineUpload,
  defineUploadPolicy,
  fileResponse,
  UploadError,
} from "@tropicalhub/kit-upload";

/** Shared with the screen, which refuses early by the same rule. */
export const noteFilePolicy = defineUploadPolicy({
  kind: "note.file",
  maxBytes: 100 * 1024 * 1024,
  accept: ["image/*", "application/pdf"],
});

export interface NoteFile {
  id: string;
  noteId: string;
  ownerId: string;
  fileId: string;
  name: string;
  contentType: string;
}

export function createNoteFiles(options: {
  canEdit: (personId: string, noteId: string) => boolean;
}) {
  const rows = new Map<string, NoteFile>();
  const files = createMemoryFileStore();
  const uploads = createUploads({
    store: createMemoryUploadStore(),
    files,
    definitions: [
      defineUpload({
        policy: noteFilePolicy,
        parseInput: (input) => {
          const { noteId } = input as { noteId?: unknown };
          if (typeof noteId !== "string") throw new Error("noteId");
          return { noteId };
        },
        authorize: ({ viewer, input }) => options.canEdit(viewer.id, input.noteId),
        // The id of the upload is the id of the row: called twice, it writes once.
        onComplete: ({ file, input, ownerId }) => {
          const known = rows.get(file.uploadId);
          if (known?.ownerId === ownerId) return known;
          // The browser chooses the id: one of somebody else is refused, never answered.
          if (known) throw new UploadError("invalid_request");
          if (!options.canEdit(ownerId, input.noteId)) throw new UploadError("not_found");
          const { uploadId: id, fileId, name, contentType } = file;
          const row = { id, noteId: input.noteId, ownerId, fileId, name, contentType };
          rows.set(id, row);
          return row;
        },
      }),
    ],
  });
  const authenticate = (request: Request) => {
    const id = request.headers.get("x-person"); // your session
    return id ? { id } : null;
  };
  return {
    rows,
    uploads,
    http: createUploadRoutes(uploads, { authenticate }),
    async download(request: Request, id: string): Promise<Response> {
      const viewer = authenticate(request);
      const row = rows.get(id);
      const file =
        row && viewer && options.canEdit(viewer.id, row.noteId)
          ? await files.read(row.fileId)
          : null;
      if (!row || !file) return new Response(null, { status: 404 });
      return fileResponse(request, file, {
        contentType: row.contentType,
        name: row.name,
        etag: row.fileId,
      });
    },
  };
}
