import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UploadError } from "./errors.ts";
import { createFolderFileStore } from "./folder.ts";
import { createUploadRoutes } from "./http.ts";
import { createMemoryFileStore, createMemoryUploadStore } from "./memory.ts";
import { encodeMetadata, OFFSET_CONTENT_TYPE, type UploadView } from "./protocol.ts";
import { createS3FileStore } from "./s3.ts";
import { createTestTransport, patternedBytes } from "./testing.ts";
import type { FileStore } from "./types.ts";
import {
  createUploadClient,
  type UploadClientOptions,
  type UploadFailure,
} from "./upload-client.ts";
import { createUploads, defineUpload, type ReceivedFile, type UploadsOptions } from "./uploads.ts";

const KIB = 1024;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

type Note = { noteId: string };
const parseNote = (input: unknown): Note => {
  const { noteId } = input as Partial<Note>;
  if (typeof noteId !== "string") throw new Error("noteId");
  return { noteId };
};

/** A small application: notes with files. `closed` refuses, `broken` fails. */
function startApp(options: Partial<UploadsOptions> & { isDirect?: boolean } = {}) {
  const rows = new Map<string, ReceivedFile & Note & { ownerId: string }>();
  let failures = 0;
  const { isDirect = false, ...rest } = options;
  const files: FileStore = options.files ?? createMemoryFileStore();
  const store = options.store ?? createMemoryUploadStore();
  const note = defineUpload<Note>({
    policy: { kind: "note.file", maxBytes: 40 * KIB * KIB, isDirect },
    parseInput: parseNote,
    authorize: ({ viewer, input }) => input.noteId !== `hidden-from-${viewer.id}`,
    onComplete: ({ file, input, ownerId }) => {
      if (input.noteId === "closed") throw new UploadError("note_closed", { status: 409 });
      if (input.noteId === "broken" && failures < 2) {
        failures += 1;
        throw new Error("database away");
      }
      const known = rows.get(file.uploadId);
      if (known && known.ownerId !== ownerId) throw new UploadError("invalid_request");
      rows.set(file.uploadId, { ...file, ...input, ownerId });
      return { noteId: input.noteId, contentType: file.contentType };
    },
  });
  const photo = defineUpload({
    policy: { kind: "photo", maxBytes: 100 * KIB, accept: ["image/*"] },
    authorize: () => true,
    onComplete: ({ file }) => file.fileId,
  });
  const uploads = createUploads({ definitions: [note, photo], ...rest, store, files });
  const http = createUploadRoutes(uploads, {
    authenticate: (request) => {
      const id = request.headers.get("x-person");
      return id ? { id } : null;
    },
  });
  const client = (extra: UploadClientOptions = {}, person = "ann") =>
    createUploadClient({
      policies: [note.policy, photo.policy],
      transport: createTestTransport(http.fetch),
      storage: null,
      schedule: (run) => {
        const timer = setTimeout(run, 0);
        return () => clearTimeout(timer);
      },
      headers: () => ({ "x-person": person }),
      chunkBytes: 64 * KIB,
      ...extra,
    });
  const contentOf = async (id: string) => {
    const row = rows.get(id);
    const file = row && (await files.read(row.fileId));
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  };
  return { rows, files, store, uploads, http, client, contentOf };
}

const fileOf = (bytes: Uint8Array<ArrayBuffer>, name = "data.bin") =>
  new File([bytes], name, { lastModified: 5 });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => "accepted",
    (error: unknown) => (error as UploadFailure).code,
  );

/** A raw request, as another client would make it. */
const ask = async (
  app: ReturnType<typeof startApp>,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: BodyInit,
) => {
  const request = new Request(`http://localhost/uploads${path}`, {
    method,
    headers: { "x-person": "ann", "tus-resumable": "1.0.0", ...headers },
    ...(body === undefined ? {} : { body }),
  });
  return (await app.http.fetch(request)) as Response;
};
const metadataOf = (input: unknown, extra: Record<string, string> = {}) =>
  encodeMetadata({ kind: "note.file", name: "a.bin", input: JSON.stringify(input), ...extra });
const create = async (
  app: ReturnType<typeof startApp>,
  size: number,
  extra: Record<string, string> = {},
) => {
  const headers = {
    "upload-length": String(size),
    "upload-metadata": metadataOf({ noteId: "1" }, extra),
  };
  const response = await ask(app, "POST", "", headers);
  return { response, upload: ((await response.json()) as { upload: UploadView }).upload };
};
const patch = (
  app: ReturnType<typeof startApp>,
  id: string,
  offset: number,
  body: BodyInit,
  extra = {},
) =>
  ask(
    app,
    "PATCH",
    `/${id}`,
    { "content-type": OFFSET_CONTENT_TYPE, "upload-offset": String(offset), ...extra },
    body,
  );

describe("a file through the client", () => {
  test("arrives whole, in one request when small and in parts when large, and its answer comes back", async () => {
    const app = startApp();
    const transport = createTestTransport(app.http.fetch);
    const client = app.client({ transport });
    const [small, large] = [patternedBytes(1_000), patternedBytes(300 * KIB, 2)];
    const [first = ""] = client.add({
      kind: "note.file",
      file: fileOf(small),
      input: { noteId: "1" },
    });
    expect(await client.finished(first)).toEqual({
      noteId: "1",
      contentType: "application/octet-stream",
    });
    expect(transport.requests).toEqual(["POST"]);
    const [second = ""] = client.add({
      kind: "note.file",
      file: fileOf(large),
      input: { noteId: "1" },
    });
    const seen = new Set<string>();
    const stop = client.subscribe(() => {
      const upload = client.getSnapshot().find((one) => one.id === second);
      if (upload) seen.add(`${upload.status} ${upload.progress === 1}`);
    });
    await client.finished(second);
    stop();
    expect(await app.contentOf(first)).toEqual(small);
    expect(await app.contentOf(second)).toEqual(large);
    expect([...seen]).toContain("done true");
    expect(app.rows.get(second)).toMatchObject({
      name: "data.bin",
      size: large.byteLength,
      ownerId: "ann",
    });
  });

  test("survives a network that fails before, in the middle and after the answer, at every request", async () => {
    const bytes = patternedBytes(290 * KIB, 3);
    for (const way of ["before", "middle", "after"] as const)
      for (let at = 1; at <= 8; at += 1) {
        const app = startApp();
        const transport = createTestTransport(app.http.fetch, ({ count }) =>
          count === at || count === at + 1 ? way : null,
        );
        const client = app.client({ transport });
        const [id = ""] = client.add({
          kind: "note.file",
          file: fileOf(bytes),
          input: { noteId: "1" },
        });
        await client.finished(id);
        expect(await app.contentOf(id)).toEqual(bytes);
        expect(app.rows.size).toBe(1);
      }
  });

  test("a failure of the application is tried again, and its refusal is final and leaves nothing", async () => {
    const app = startApp();
    const client = app.client();
    const add = (noteId: string) =>
      client.add({
        kind: "note.file",
        file: fileOf(patternedBytes(100 * KIB)),
        input: { noteId },
      })[0] as string;
    const broken = add("broken");
    await client.finished(broken);
    expect(app.rows.get(broken)?.noteId).toBe("broken");
    const closed = add("closed");
    expect(await codeOf(client.finished(closed))).toBe("note_closed");
    expect(client.getSnapshot().find((one) => one.id === closed)?.status).toBe("failed");
    expect((app.files as ReturnType<typeof createMemoryFileStore>).files.size).toBe(1);
    expect(await app.store.find(closed)).toBeNull();
  });

  test("gives up after the failures it was told, and goes on from there when asked", async () => {
    const app = startApp();
    let isDown = false;
    const transport = createTestTransport(app.http.fetch, () => (isDown ? "before" : null));
    const client = app.client({ transport, attempts: 3 });
    const bytes = patternedBytes(400 * KIB, 4);
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    const stop = client.subscribe(() => {
      if ((client.getSnapshot()[0]?.sentBytes ?? 0) >= 128 * KIB) isDown = true;
    });
    expect(await codeOf(client.finished(id))).toBe("unavailable");
    stop();
    isDown = false;
    const before = transport.requests.length;
    client.retry(id);
    await client.finished(id);
    // Nothing that had arrived was sent again.
    expect(transport.requests.slice(before).filter((method) => method === "POST")).toEqual([]);
    expect(await app.contentOf(id)).toEqual(bytes);
  });

  test("says whether it waits for the connection or for the server", async () => {
    const app = startApp();
    let failure: "connection" | "server" | null = null;
    const transport = createTestTransport(
      async (request) =>
        failure === "server" ? new Response(null, { status: 503 }) : app.http.fetch(request),
      () => (failure === "connection" ? "before" : null),
    );
    const client = app.client({ transport });
    const waits = new Set<string | null>();
    const seen = new Set<string | null>();
    client.subscribe(() => {
      const upload = client.getSnapshot()[0];
      if (!upload) return;
      (upload.status === "waiting" ? waits : seen).add(upload.waitingFor);
      if (waits.has(failure)) failure = null;
    });
    for (const reason of ["connection", "server"] as const) {
      waits.clear();
      failure = reason;
      const file = fileOf(patternedBytes(10 * KIB, 4));
      const [id = ""] = client.add({ kind: "note.file", file, input: { noteId: "1" } });
      await client.finished(id);
      client.dismiss(id);
      expect([...waits]).toEqual([reason]);
    }
    // What it waited for is not said once it goes again.
    expect([...seen]).toEqual([null]);
  });

  test("without a network it waits for as long as it takes, and goes on when it is back", async () => {
    const app = startApp();
    let isOnline = false;
    const transport = createTestTransport(app.http.fetch, () => (isOnline ? null : "before"));
    const client = app.client({ transport, attempts: 2, isOnline: () => isOnline });
    const bytes = patternedBytes(100 * KIB, 4);
    client.subscribe(() => {
      if (transport.requests.length >= 10) isOnline = true;
    });
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    await client.finished(id);
    expect(await app.contentOf(id)).toEqual(bytes);
  });

  test("pauses, resumes after a reload with the same file, and a cancelled one leaves nothing", async () => {
    const app = startApp();
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
    const bytes = patternedBytes(500 * KIB, 5);
    const input = { kind: "note.file", file: fileOf(bytes), input: { noteId: "1" } };
    const first = app.client({ storage });
    const [id = ""] = first.add(input);
    await new Promise<void>((resolve) => {
      first.subscribe(() => {
        if ((first.getSnapshot()[0]?.sentBytes ?? 0) < 200 * KIB) return;
        first.pause(id);
        resolve();
      });
    });
    expect(first.getSnapshot()[0]?.status).toBe("paused");
    first.close();
    const transport = createTestTransport(app.http.fetch);
    const second = app.client({ storage, transport });
    expect(second.add(input)).toEqual([id]);
    await second.finished(id);
    expect(transport.requests).not.toContain("POST");
    expect(await app.contentOf(id)).toEqual(bytes);
    expect(kept.size).toBe(0);

    const third = app.client();
    const [gone = ""] = third.add(input);
    await new Promise<void>((resolve) => {
      third.subscribe(() => {
        if ((third.getSnapshot()[0]?.sentBytes ?? 0) >= 128 * KIB) resolve();
      });
    });
    const ended = codeOf(third.finished(gone));
    third.cancel(gone);
    expect(await ended).toBe("cancelled");
    expect(third.getSnapshot()).toEqual([]);
    while (await app.store.find(gone)) await Bun.sleep(1);
    expect(app.rows.has(gone)).toBe(false);
  });

  test("what the server lost in the middle goes again from the start", async () => {
    const app = startApp();
    const bytes = patternedBytes(300 * KIB, 12);
    let isLost = false;
    const transport = createTestTransport(async (request) => {
      if (request.method === "PATCH" && !isLost) {
        isLost = true;
        const id = request.url.split("/").at(-1) as string;
        await app.store.remove(id);
      }
      return app.http.fetch(request);
    });
    const client = app.client({ transport });
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    await client.finished(id);
    expect(await app.contentOf(id)).toEqual(bytes);
  });

  test("sends only so many at a time, and refuses before sending what the rule already refuses", async () => {
    const app = startApp();
    const transport = createTestTransport(app.http.fetch);
    const client = app.client({ transport, concurrency: 2 });
    let most = 0;
    client.subscribe(() => {
      const running = client
        .getSnapshot()
        .filter((one) => ["sending", "finishing"].includes(one.status));
      most = Math.max(most, running.length);
    });
    const ids = client.add(
      Array.from({ length: 7 }, (_, seed) => ({
        kind: "note.file",
        file: fileOf(patternedBytes(90 * KIB, seed)),
        input: { noteId: "1" },
      })),
    );
    await Promise.all(ids.map((id) => client.finished(id)));
    expect(most).toBe(2);
    const sent = transport.requests.length;
    const refused = client.add([
      {
        kind: "photo",
        file: new File([new Uint8Array(200 * KIB)], "a.png", { type: "image/png" }),
      },
      { kind: "photo", file: new File(["x"], "a.pdf", { type: "application/pdf" }) },
      { kind: "photo", file: new File([], "a.png", { type: "image/png" }) },
    ]);
    const codes = refused.map(
      (id) => client.getSnapshot().find((one) => one.id === id)?.error?.code,
    );
    expect(codes).toEqual(["file_too_large", "type_not_allowed", "empty_file"]);
    expect(transport.requests).toHaveLength(sent);
  });

  test("with checksums, what changed on the way is refused and sent again", async () => {
    const app = startApp();
    let corrupted = 0;
    const transport = createTestTransport(async (request) => {
      if (request.method !== "PATCH" || corrupted === 2) return app.http.fetch(request);
      corrupted += 1;
      const body = new Uint8Array(await request.arrayBuffer());
      body[10] = (body[10] ?? 0) ^ 1;
      return app.http.fetch(
        new Request(request.url, { method: "PATCH", headers: request.headers, body }),
      );
    });
    const client = app.client({ transport, checksum: true });
    const bytes = patternedBytes(200 * KIB, 6);
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    await client.finished(id);
    expect(corrupted).toBe(2);
    expect(await app.contentOf(id)).toEqual(bytes);
  });
});

describe("what happens on the way", () => {
  test("a proxy that takes less in one request gets smaller parts", async () => {
    const app = startApp();
    const limit = 700 * KIB;
    let refused = 0;
    const transport = createTestTransport(async (request) => {
      if (Number((await request.clone().arrayBuffer()).byteLength) <= limit)
        return app.http.fetch(request);
      refused += 1;
      return new Response("<html>too large</html>", { status: 413 });
    });
    const client = app.client({ transport, chunkBytes: 2 * KIB * KIB });
    const bytes = patternedBytes(3 * KIB * KIB, 13);
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    await client.finished(id);
    expect(refused).toBe(2);
    expect(await app.contentOf(id)).toEqual(bytes);
  });

  test("a connection that dies without saying so is given up, and the file goes on", async () => {
    const app = startApp();
    const own = createTestTransport(app.http.fetch);
    let hung = 0;
    const transport: UploadClientOptions["transport"] = (request) => {
      if (request.method !== "PATCH" || hung > 0) return own(request);
      hung += 1;
      request.onProgress?.(1);
      return new Promise((_, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason));
      });
    };
    const client = app.client({ transport });
    const bytes = patternedBytes(200 * KIB, 14);
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    await client.finished(id);
    expect(hung).toBe(1);
    expect(await app.contentOf(id)).toEqual(bytes);
  });

  test("cancelled while it was being created, it is removed all the same", async () => {
    const app = startApp();
    const { promise: isCancelled, resolve: cancelled } = Promise.withResolvers<void>();
    const { promise: isCreated, resolve: created } = Promise.withResolvers<void>();
    let deletes = 0;
    const transport = createTestTransport(async (request) => {
      if (request.method === "POST") {
        await isCancelled;
        const response = await app.http.fetch(request);
        created();
        return response;
      }
      if (request.method !== "DELETE") return app.http.fetch(request);
      deletes += 1;
      // The first one gets there before what it wants to remove.
      if (deletes === 1) {
        const response = await app.http.fetch(request);
        cancelled();
        await isCreated;
        return response;
      }
      return app.http.fetch(request);
    });
    const client = app.client({ transport, policies: [] });
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(patternedBytes(10)),
      input: { noteId: "1" },
    });
    while (transport.requests.length === 0) await Bun.sleep(0);
    client.cancel(id);
    await isCreated;
    while (await app.store.find(id)) await Bun.sleep(0);
    expect(deletes).toBe(2);
  });

  test("on a shared computer nobody continues the file of somebody else, and closing ends every wait", async () => {
    const app = startApp();
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
    const bytes = patternedBytes(400 * KIB, 15);
    const input = { kind: "note.file", file: fileOf(bytes), input: { noteId: "1" } };
    const ann = app.client({ storage, resumeScope: "ann" });
    const [first = ""] = ann.add(input);
    const ended = codeOf(ann.finished(first));
    await new Promise<void>((resolve) => {
      ann.subscribe(() => {
        if ((ann.getSnapshot()[0]?.sentBytes ?? 0) > 100 * KIB) resolve();
      });
    });
    ann.close();
    expect(await ended).toBe("closed");
    const bob = app.client({ storage, resumeScope: "bob" }, "bob");
    const [second = ""] = bob.add(input);
    expect(second).not.toBe(first);
    await bob.finished(second);
    expect(app.rows.get(second)?.ownerId).toBe("bob");
  });
});

describe("the server decides", () => {
  test("by what is inside the file, whatever its name and the browser say", async () => {
    const app = startApp();
    const client = app.client();
    const photo = (bytes: BlobPart, name = "a.png") =>
      client.add({
        kind: "photo",
        file: new File([bytes], name, { type: "image/png" }),
      })[0] as string;
    expect(await codeOf(client.finished(photo(PNG)))).toBe("accepted");
    for (const bytes of [
      "<html><script>1</script></html>",
      `<svg xmlns="http://www.w3.org/2000/svg"/>`,
      "%PDF-1.7",
    ])
      expect(await codeOf(client.finished(photo(bytes)))).toBe("type_not_allowed");
    expect((app.files as ReturnType<typeof createMemoryFileStore>).files.size).toBe(1);
  });

  test("nobody reaches an upload of somebody else, nor learns that it exists", async () => {
    const app = startApp();
    const { upload } = await create(app, 100);
    const stranger = { "x-person": "bob" };
    const answers = [
      await ask(app, "HEAD", `/${upload.id}`, stranger),
      await ask(app, "GET", `/${upload.id}`, stranger),
      await patch(app, upload.id, 0, "x", stranger),
      await ask(app, "DELETE", `/${upload.id}`, stranger),
      await ask(app, "GET", `/${crypto.randomUUID()}`, stranger),
      await ask(app, "GET", "/not-an-id", stranger),
    ];
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 404));
    const headers = {
      ...stranger,
      "upload-length": "100",
      "upload-metadata": metadataOf({ noteId: "1" }, { id: upload.id }),
    };
    expect((await ask(app, "POST", "", headers)).status).toBe(400);
    expect((await ask(app, "GET", `/${upload.id}`, { "x-person": "" })).status).toBe(401);
    const hidden = {
      "upload-length": "5",
      "upload-metadata": metadataOf({ noteId: "hidden-from-ann" }),
    };
    expect((await ask(app, "POST", "", hidden)).status).toBe(404);
    expect((await app.store.find(upload.id))?.offset).toBe(0);
  });

  test("only from the offset it has, never past the size, and a repeated last part changes nothing", async () => {
    const app = startApp();
    const { upload } = await create(app, 10);
    expect((await patch(app, upload.id, 4, "xxxx")).status).toBe(409);
    expect((await patch(app, upload.id, 0, "0123")).headers.get("upload-offset")).toBe("4");
    expect((await patch(app, upload.id, 0, "0123")).status).toBe(409);
    expect((await patch(app, upload.id, 4, "0123456789")).status).toBe(400);
    expect((await ask(app, "HEAD", `/${upload.id}`)).headers.get("upload-offset")).toBe("4");
    expect((await patch(app, upload.id, 4, "456789")).status).toBe(204);
    const again = await patch(app, upload.id, 4, "456789");
    expect([again.status, again.headers.get("upload-offset")]).toEqual([204, "10"]);
    expect(app.rows.size).toBe(1);
    expect(Buffer.from((await app.contentOf(upload.id)) ?? []).toString()).toBe("0123456789");
  });

  test("a writer that comes back takes the place of its own lost connection", async () => {
    const app = startApp();
    const { upload } = await create(app, 10);
    const stuck = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode("0123")),
    });
    const first = app.uploads.write({ id: "ann" }, upload.id, 0, stuck);
    await Bun.sleep(5);
    expect(
      await codeOf(app.uploads.write({ id: "ann" }, upload.id, 0, Buffer.from("0123456789"))),
    ).toBe("offset_mismatch");
    expect((await first).offset).toBe(4);
    const done = await app.uploads.write({ id: "ann" }, upload.id, 4, Buffer.from("456789"));
    expect(done.status).toBe("done");
  });

  test("many at once on the same upload, and still one file and one row", async () => {
    const app = startApp();
    const bytes = patternedBytes(200 * KIB, 8);
    const id = crypto.randomUUID();
    const clients = Array.from({ length: 5 }, () =>
      app.client({ chunkBytes: 30 * KIB, attempts: 60 }),
    );
    for (const client of clients)
      client.add({ id, kind: "note.file", file: fileOf(bytes), input: { noteId: "1" } });
    await Promise.all(clients.map((client) => client.finished(id)));
    expect(await app.contentOf(id)).toEqual(bytes);
    expect(app.rows.size).toBe(1);
  });

  test("how much one person may have on the way, and what nobody finished is removed", async () => {
    let time = Date.parse("2030-01-01T00:00:00Z");
    const app = startApp({ limits: { unfinishedPerOwner: 2 }, now: () => new Date(time) });
    const { upload } = await create(app, 10);
    await patch(app, upload.id, 0, "012");
    await create(app, 10);
    expect((await create(app, 10)).response.status).toBe(429);
    expect(await app.uploads.sweep()).toBe(0);
    time += 86_400_001;
    expect((await ask(app, "GET", `/${upload.id}`)).status).toBe(404);
    expect(await app.uploads.sweep()).toBe(2);
    // The same id can be used again, from the start.
    const again = await create(app, 10, { id: upload.id });
    expect([again.response.status, again.upload.offset]).toEqual([201, 0]);
  });

  test("a second refusal never removes a file the application may already point to", async () => {
    const files = createMemoryFileStore();
    const store = createMemoryUploadStore();
    let calls = 0;
    const uploads = createUploads({
      // The answer of the first attempt is lost before it is kept.
      store: {
        ...store,
        finish: async (...values) =>
          calls === 1 ? Promise.reject(new Error("lost")) : store.finish(...values),
      },
      files,
      definitions: [
        defineUpload({
          policy: { kind: "doc", maxBytes: 100 },
          authorize: () => true,
          onComplete: () => {
            calls += 1;
            if (calls > 1) throw new UploadError("archived");
          },
        }),
      ],
    });
    const viewer = { id: "ann" };
    const { id } = await uploads.create(viewer, { kind: "doc", name: "a", size: 3 });
    await expect(uploads.write(viewer, id, 0, Buffer.from("abc"))).rejects.toThrow("lost");
    expect(await codeOf(uploads.read(viewer, id))).toBe("archived");
    expect(files.files.size).toBe(1);
  });

  test("while the application works on a file nobody else hands it over, also from another instance", async () => {
    const store = createMemoryUploadStore();
    const files = createMemoryFileStore();
    let calls = 0;
    const { promise: isFree, resolve: free } = Promise.withResolvers<void>();
    const start = () =>
      createUploads({
        store,
        files,
        leaseMs: 30,
        definitions: [
          defineUpload({
            policy: { kind: "doc", maxBytes: 100 },
            authorize: () => true,
            onComplete: async () => {
              calls += 1;
              await isFree;
              return calls;
            },
          }),
        ],
      });
    const [one, other] = [start(), start()];
    const viewer = { id: "ann" };
    const { id } = await one.create(viewer, { kind: "doc", name: "a", size: 3 });
    const writing = one.write(viewer, id, 0, Buffer.from("abc"));
    while (calls === 0) await Bun.sleep(0);
    // Longer than the lease, which is only over when the one that holds it is gone.
    await Bun.sleep(80);
    expect(await codeOf(other.read(viewer, id))).toBe("busy");
    free();
    expect((await writing).result).toBe(1);
    expect((await other.read(viewer, id)).result).toBe(1);
  });

  test("a whole file left without an answer stays when a row needs it, and goes when none does", async () => {
    for (const isInUse of [true, false]) {
      let time = Date.parse("2030-01-01T00:00:00Z");
      const files = createMemoryFileStore();
      const uploads = createUploads({
        store: createMemoryUploadStore(),
        files,
        now: () => new Date(time),
        isInUse: () => isInUse,
        definitions: [
          defineUpload({
            policy: { kind: "doc", maxBytes: 100 },
            authorize: () => true,
            onComplete: () => Promise.reject(new Error("answer lost")),
          }),
        ],
      });
      const { id } = await uploads.create({ id: "ann" }, { kind: "doc", name: "a", size: 3 });
      expect(await codeOf(uploads.write({ id: "ann" }, id, 0, Buffer.from("abc")))).toBe(
        "unavailable",
      );
      expect(files.files.size).toBe(1);
      time += 86_400_001;
      expect(await uploads.sweep()).toBe(1);
      expect(files.files.size).toBe(isInUse ? 1 : 0);
    }
  });

  test("time only runs out for what stopped arriving", async () => {
    let time = Date.parse("2030-01-01T00:00:00Z");
    const app = startApp({ now: () => new Date(time) });
    const { upload } = await create(app, 3);
    for (const offset of [0, 1, 2]) {
      time += 80_000_000;
      expect((await patch(app, upload.id, offset, "x")).status).toBe(204);
      expect(await app.uploads.sweep()).toBe(0);
    }
    expect(app.rows.size).toBe(1);
  });

  test("another site only gets in when it is named, and then with the headers it needs", async () => {
    const uploads = startApp().uploads;
    const http = createUploadRoutes(uploads, {
      authenticate: () => ({ id: "ann" }),
      origins: ["https://app.example.com"],
    });
    const preflight = async (origin: string) => {
      const headers = {
        origin,
        "access-control-request-method": "PATCH",
        "access-control-request-headers": "authorization,tus-resumable",
      };
      const request = new Request("http://localhost/uploads/x", { method: "OPTIONS", headers });
      const response = (await http.fetch(request)) as Response;
      return ["access-control-allow-origin", "access-control-allow-headers"].map((name) =>
        response.headers.get(name),
      );
    };
    expect(await preflight("https://app.example.com")).toEqual([
      "https://app.example.com",
      "authorization,tus-resumable",
    ]);
    expect(await preflight("https://evil.example.com")).toEqual([null, null]);
  });

  test("receives a whole file from any stream, and one that is too large or breaks leaves nothing", async () => {
    const app = startApp();
    const files = (app.files as ReturnType<typeof createMemoryFileStore>).files;
    const receive = (
      kind: string,
      body: ReadableStream<Uint8Array> | Uint8Array,
      input?: unknown,
    ) => app.uploads.receive({ id: "ann" }, { kind, name: "a.png", input, body });
    expect(await receive("photo", PNG)).toBeString();
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(KIB)),
    });
    expect(await codeOf(receive("photo", endless))).toBe("file_too_large");
    const breaking = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(PNG),
      pull: (controller) => controller.error(new Error("gone")),
    });
    expect(await codeOf(receive("photo", breaking))).toBe("invalid_request");
    expect(await codeOf(receive("note.file", PNG, {}))).toBe("invalid_input");
    expect(files.size).toBe(1);
  });

  test("an input with text a database refuses is invalid, not a server to try again later", async () => {
    const app = startApp();
    const create = (noteId: string) =>
      app.uploads.create(
        { id: "ann" },
        { kind: "note.file", name: "a.png", size: PNG.length, input: { noteId } },
      );
    expect(await codeOf(create("a\u0000b"))).toBe("invalid_input");
    expect(await codeOf(create("cut emoji \ud83d"))).toBe("invalid_input");
    expect(await codeOf(create("\\u0000 as text \u{1f600}"))).not.toBe("invalid_input");
  });
});

test("a large file goes through without staying in memory", async () => {
  let alive = 0;
  let most = 0;
  const registry = new FinalizationRegistry(() => {
    alive -= 1;
  });
  const pieces = 400;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent === pieces) return controller.close();
      sent += 1;
      const piece = new Uint8Array(KIB);
      registry.register(piece, null);
      alive += 1;
      controller.enqueue(piece);
      if (sent % 50 !== 0) return;
      await Bun.sleep(0);
      Bun.gc(true);
      await Bun.sleep(0);
      most = Math.max(most, alive);
    },
  });
  const files = createMemoryFileStore();
  const app = startApp({
    files: {
      ...files,
      append: async (_target, offset, chunks) => {
        let end = offset;
        for await (const chunk of chunks) end += chunk.byteLength;
        return end;
      },
      finish: (target) => files.put(target.fileId, new Uint8Array(target.size)),
    },
  });
  const { upload } = await create(app, pieces * KIB);
  expect((await app.uploads.write({ id: "ann" }, upload.id, 0, body)).status).toBe("done");
  expect(most).toBeLessThan(pieces / 2);
});

describe("over a real socket, to a folder", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "kit-upload-http-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("a connection cut in the middle keeps what arrived, and the rest completes the file", async () => {
    const app = startApp({ files: createFolderFileStore(dir) });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", routes: app.http.routes });
    try {
      const bytes = patternedBytes(3 * KIB * KIB, 9);
      const { upload } = await create(app, bytes.byteLength);
      const address = `${server.url}uploads/${upload.id}`;
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port as number,
        socket: { data() {} },
      });
      socket.write(
        `PATCH /uploads/${upload.id} HTTP/1.1\r\nhost: localhost\r\nx-person: ann\r\ntus-resumable: 1.0.0\r\nupload-offset: 0\r\ncontent-type: ${OFFSET_CONTENT_TYPE}\r\ncontent-length: ${bytes.byteLength}\r\n\r\n`,
      );
      socket.write(bytes.subarray(0, 100_000));
      socket.flush();
      await Bun.sleep(20);
      socket.terminate();
      const headers = { "x-person": "ann", "tus-resumable": "1.0.0" };
      const offsetNow = async () =>
        Number((await fetch(address, { method: "HEAD", headers })).headers.get("upload-offset"));
      let offset = await offsetNow();
      while (offset === 0) offset = await offsetNow();
      expect(offset).toBeLessThanOrEqual(100_000);
      const rest = await fetch(address, {
        method: "PATCH",
        headers: {
          ...headers,
          "content-type": OFFSET_CONTENT_TYPE,
          "upload-offset": String(offset),
        },
        body: bytes.slice(offset),
      });
      expect(rest.status).toBe(204);
      expect(await app.contentOf(upload.id)).toEqual(bytes);
    } finally {
      await server.stop(true);
    }
  });
});

test("a direct upload whose sender still asks for parts is not swept, and one nobody asks for is", async () => {
  let time = 0;
  const files: FileStore = {
    ...createMemoryFileStore(),
    direct: {
      parts: () => ({ size: 5 * KIB * KIB, count: 2 }),
      sign: (_target, { number }) => `https://storage.example.com/${number}`,
      received: async () => [],
    },
  };
  const app = startApp({ files, isDirect: true, now: () => new Date(time), expiresInMs: 1_000 });
  const ann = { id: "ann" };
  const { id } = await app.uploads.create(ann, {
    kind: "note.file",
    name: "video.mp4",
    size: 10 * KIB * KIB,
    input: { noteId: "n1" },
  });
  time = 800;
  await app.uploads.sign(ann, id, 1, 1);
  time = 1_600;
  expect(await app.uploads.sweep()).toBe(0);
  expect((await app.uploads.sign(ann, id, 2, 1)).parts).toHaveLength(1);
  time = 2_700;
  expect(await app.uploads.sweep()).toBe(1);
});

const endpoint = Bun.env.TEST_S3_ENDPOINT;
describe.skipIf(!endpoint)("straight to the storage", () => {
  test("every part goes to S3, what had arrived is not sent again, and the server asks S3 before believing", async () => {
    const files = createS3FileStore({
      endpoint: endpoint as string,
      bucket: "kit-upload",
      region: "us-east-1",
      accessKeyId: "test",
      secretAccessKey: "test-secret",
      partBytes: 5 * KIB * KIB,
    });
    const app = startApp({ files, isDirect: true });
    const bytes = patternedBytes(23 * KIB * KIB, 10);
    let puts = 0;
    const sentTo: string[] = [];
    let isDown = false;
    const own = createTestTransport(app.http.fetch, () => (isDown ? "before" : null));
    const transport: UploadClientOptions["transport"] = async (request) => {
      if (request.method !== "PUT") return own(request);
      if (isDown) throw new TypeError("network");
      puts += 1;
      sentTo.push(request.url);
      if (puts === 3) isDown = true;
      const response = await fetch(request.url, { method: "PUT", body: request.body });
      request.onProgress?.(request.body?.size ?? 0);
      return {
        status: response.status,
        header: (name) => response.headers.get(name),
        text: await response.text(),
      };
    };
    const client = app.client({ transport, attempts: 2, partConcurrency: 1 });
    const [id = ""] = client.add({
      kind: "note.file",
      file: fileOf(bytes),
      input: { noteId: "1" },
    });
    expect(await codeOf(client.finished(id))).toBe("unavailable");
    isDown = false;
    expect(await codeOf(app.uploads.complete({ id: "ann" }, id))).toBe("offset_mismatch");
    client.retry(id);
    await client.finished(id);
    expect(puts).toBe(5);
    expect(await app.contentOf(id)).toEqual(bytes);

    const [small = ""] = client.add({
      kind: "note.file",
      file: fileOf(PNG),
      input: { noteId: "2" },
    });
    expect(await client.finished(small)).toEqual({ noteId: "2", contentType: "image/png" });
    const row = app.rows.get(small) as ReceivedFile;
    // The address that took the bytes is worth nothing after they were checked, whatever the size of the file.
    const changed = await fetch(sentTo.at(-1) as string, { method: "PUT", body: "<script>" });
    expect(changed.status).toBeGreaterThanOrEqual(400);
    expect(await app.contentOf(small)).toEqual(new Uint8Array(PNG));
    const { upload } = await create(app, 10);
    const { parts } = await app.uploads.sign({ id: "ann" }, upload.id, 1, 1);
    const tooMuch = await fetch(parts[0]?.url as string, { method: "PUT", body: "x".repeat(11) });
    expect(tooMuch.status).toBe(403);

    const url = files.signedUrl(row.fileId, {
      expiresInSeconds: 60,
      name: "photo 日.png",
      contentType: "image/png",
    });
    const opened = await fetch(url);
    expect(new Uint8Array(await opened.arrayBuffer())).toEqual(new Uint8Array(PNG));
    expect(opened.headers.get("content-disposition")).toBe(
      "attachment; filename*=UTF-8''photo%20%E6%97%A5.png",
    );
  }, 60_000);
});
