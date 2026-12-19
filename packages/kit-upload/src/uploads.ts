// The engine: who may send what, how far each upload got, and what happens when the file is whole. No HTTP here.
import { DETECT_BYTES, detectContentType, UNKNOWN_TYPE } from "./detect.ts";
import { UploadError } from "./errors.ts";
import {
  checkFile,
  defineUploadPolicy,
  isTypeAccepted,
  type SignedPart,
  type SignedParts,
  UploadDeclarationError,
  type UploadPolicy,
  type UploadView,
} from "./protocol.ts";
import {
  type FileStore,
  type FileTarget,
  IncompleteFileError,
  type UploadRecord,
  type UploadStore,
} from "./types.ts";

/** Who is sending. Anything else your `authenticate` answers reaches `authorize` as it is. */
export interface Uploader {
  id: string;
}

export interface ReceivedFile {
  /** The same in every attempt: keep it as the key of your row, and a second call changes nothing. */
  uploadId: string;
  /** Where the bytes are: `files.read(fileId)`. Keep it. */
  fileId: string;
  name: string;
  size: number;
  /** What the file is, by what is inside it. */
  contentType: string;
}

export interface UploadDefinition<Input = any, Viewer extends Uploader = any> {
  policy: UploadPolicy;
  /** Checks what came along with the file (a function, or `schema.parse`). Throwing refuses the upload. */
  parseInput?: (input: unknown) => Input;
  /**
   * Asked before the first byte. Answer false (or throw an `UploadError`) to refuse. Ask again in `onComplete`, inside your
   * transaction: access can end while a file travels.
   */
  authorize: (context: {
    viewer: Viewer;
    input: Input;
    file: { name: string; size: number };
  }) => boolean | Promise<boolean>;
  /**
   * The file is whole: write your row. What it answers goes to the browser, as JSON. It may run again for the same upload when the
   * answer was lost: use `uploadId` as the key, and when the row exists answer it before asking anything else. An `UploadError` refuses the file and removes it; any other error keeps it, and
   * the browser tries again.
   */
  onComplete: (context: { file: ReceivedFile; input: Input; ownerId: string }) => unknown;
}

export const defineUpload = <Input = undefined, Viewer extends Uploader = Uploader>(
  definition: UploadDefinition<Input, Viewer>,
): UploadDefinition<Input, Viewer> => {
  defineUploadPolicy(definition.policy);
  if (typeof definition.authorize !== "function" || typeof definition.onComplete !== "function")
    throw new UploadDeclarationError(
      `defineUpload("${definition.policy.kind}"): authorize and onComplete are both needed. Nobody sends a file without a rule that allows it.`,
    );
  return definition;
};

export interface UploadsOptions {
  store: UploadStore;
  files: FileStore;
  definitions: readonly UploadDefinition[];
  limits?: {
    /** Unfinished uploads one person may have. Default 200. */
    unfinishedPerOwner?: number;
    /** The sizes of these together. Default 20 GiB. */
    unfinishedBytesPerOwner?: number;
  };
  /** How long an upload may stay unfinished. Default 24 hours. */
  expiresInMs?: number;
  /** How long the answer of a finished one is kept, for a browser that lost it. Default 24 hours. */
  keepDoneMs?: number;
  /** A connection that sends nothing for this long is taken as lost. Default 30 seconds. */
  idleMs?: number;
  /**
   * How long an upload stays held by an instance that died: until then nobody else can continue it. It is renewed while bytes
   * arrive. Default 15 seconds.
   */
  leaseMs?: number;
  now?: () => Date;
  /** What failed and the sender was only told `unavailable`. */
  onError?: (error: unknown, context: { kind: string; step: string }) => void;
}

export interface NewUpload {
  /** Chosen by the sender, so that asking twice is asking once. A UUID. */
  id?: string;
  kind: string;
  name: string;
  size: number;
  /** What the sender believes it is. Only to refuse early: the real type is read from the file. */
  type?: string;
  input?: unknown;
  metadata?: string;
}

export type ByteSource = ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> | Uint8Array;

/** A part with a checksum is held whole, to be refused before anything is written. */
export const MAX_CHECKED_BYTES = 32 * 1024 * 1024;
const MAX_NAME = 255;
const MAX_SIGNED_PARTS = 100;
const SIGNED_PART_SECONDS = 3_600;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A name and nothing more: what a disk or a header would read as something else becomes a space. */
export const cleanName = (name: string): string =>
  name.replace(/[\p{Cc}\p{Bidi_Control}/\\]+/gu, " ").trim();

export type Uploads = ReturnType<typeof createUploads>;

export function createUploads(options: UploadsOptions) {
  const { store, files } = options;
  const now = options.now ?? (() => new Date());
  const expiresInMs = options.expiresInMs ?? 86_400_000;
  const keepDoneMs = options.keepDoneMs ?? 86_400_000;
  const idleMs = options.idleMs ?? 30_000;
  const leaseMs = options.leaseMs ?? 15_000;
  const maxCount = options.limits?.unfinishedPerOwner ?? 200;
  const maxBytes = options.limits?.unfinishedBytesPerOwner ?? 20 * 1024 ** 3;
  const definitions = new Map<string, UploadDefinition>();
  for (const definition of options.definitions) {
    const { kind } = definition.policy;
    if (definitions.has(kind))
      throw new UploadDeclarationError(`createUploads: "${kind}" is declared twice.`);
    if (definition.policy.isDirect && !files.direct)
      throw new UploadDeclarationError(
        `createUploads: "${kind}" is direct, and this file store cannot receive from a browser. Use createS3FileStore, or drop isDirect.`,
      );
    definitions.set(kind, definition);
  }

  /** Uploads being written by this process: a sender that comes back takes the place of its own lost connection. */
  const writing = new Map<string, { stop: AbortController; ended: Promise<void> }>();
  const later = (ms: number) => new Date(now().getTime() + ms);
  const targetOf = ({ fileId, size, handle }: UploadRecord) => ({ fileId, size, handle });

  function viewOf(record: UploadRecord): UploadView {
    const { id, kind, name, size, offset, status, expiresAt } = record;
    return {
      id,
      kind,
      name,
      size,
      offset,
      status,
      expiresAt: expiresAt.toISOString(),
      ...(status === "done" ? { result: record.result } : {}),
      ...(record.isDirect && files.direct ? { parts: files.direct.parts(size) } : {}),
    };
  }

  async function find(viewer: Uploader, id: string): Promise<UploadRecord> {
    const record = UUID.test(id) ? await store.find(id) : null;
    // One of somebody else is the same as none.
    if (!record || record.ownerId !== viewer.id || record.expiresAt <= now())
      throw new UploadError("not_found");
    return record;
  }

  function definitionOf(kind: string): UploadDefinition {
    const definition = definitions.get(kind);
    if (!definition) throw new UploadError("unknown_kind");
    return definition;
  }

  async function parseInput(definition: UploadDefinition, input: unknown): Promise<unknown> {
    if (!definition.parseInput) return null;
    try {
      return await definition.parseInput(input);
    } catch (error) {
      throw error instanceof UploadError ? error : new UploadError("invalid_input");
    }
  }

  function nameOf(name: string): string {
    const clean = cleanName(name);
    if (clean === "" || clean.length > MAX_NAME) throw new UploadError("invalid_name");
    return clean;
  }

  /** Runs `work` as the only writer of the upload. */
  async function hold<Result>(
    record: UploadRecord,
    work: (held: UploadRecord, token: string, lost: AbortSignal) => Promise<Result>,
  ): Promise<Result> {
    const { id } = record;
    const earlier = writing.get(id);
    if (earlier) {
      earlier.stop.abort();
      await earlier.ended;
    }
    const stop = new AbortController();
    let end = () => {};
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    // Two that waited for the same one: the second waits for the first.
    if (writing.has(id)) throw new UploadError("busy");
    writing.set(id, { stop, ended });
    const token = crypto.randomUUID();
    try {
      const held = await store.claim(id, token, now(), later(leaseMs));
      if (!held) {
        const current = await store.find(id);
        throw new UploadError(current ? "busy" : "not_found");
      }
      try {
        return await work(held, token, stop.signal);
      } finally {
        await store.release(id, token);
      }
    } finally {
      writing.delete(id);
      end();
    }
  }

  /** The bytes of one request, until they end, the connection is lost, or there are more than fit. */
  function reading(source: ByteSource, room: number, signal: AbortSignal) {
    const state = { isBroken: false, isTooLong: false };
    async function* bytes(): AsyncGenerator<Uint8Array> {
      if (source instanceof Uint8Array) {
        state.isTooLong = source.byteLength > room;
        if (!state.isTooLong && source.byteLength > 0) yield source;
        return;
      }
      const iterator = source[Symbol.asyncIterator]();
      type Step = IteratorResult<Uint8Array> | "lost" | "idle" | "stopped";
      // Not a race against one promise that lives as long as the upload: that one would keep every piece in memory.
      let interrupt: (step: Step) => void = () => {};
      const onStop = () => interrupt("stopped");
      signal.addEventListener("abort", onStop);
      let left = room;
      try {
        for (;;) {
          const { promise, resolve } = Promise.withResolvers<Step>();
          interrupt = resolve;
          const timer = setTimeout(() => resolve("idle"), idleMs);
          if (signal.aborted) resolve("stopped");
          // What breaks on the way is not a failure of ours: what arrived before it counts.
          else
            iterator.next().then(
              (step) => resolve(step),
              () => resolve("lost"),
            );
          const step = await promise;
          clearTimeout(timer);
          if (typeof step === "string") {
            state.isBroken = true;
            return;
          }
          if (step.done) return;
          const chunk = step.value;
          if (chunk.byteLength > left) {
            state.isTooLong = true;
            return;
          }
          left -= chunk.byteLength;
          if (chunk.byteLength > 0) yield chunk;
        }
      } finally {
        signal.removeEventListener("abort", onStop);
        // Not awaited: a connection that is gone may never answer.
        if (state.isBroken || state.isTooLong) void iterator.return?.()?.catch(() => undefined);
      }
    }
    return { bytes: bytes(), state };
  }

  async function checked(
    source: ByteSource,
    room: number,
    checksum: string,
    signal: AbortSignal,
  ): Promise<Uint8Array> {
    const [algorithm, expected] = checksum.split(" ");
    if ((algorithm !== "sha1" && algorithm !== "sha256") || !expected)
      throw new UploadError("invalid_request");
    const { bytes, state } = reading(source, Math.min(room, MAX_CHECKED_BYTES), signal);
    const chunks: Uint8Array[] = [];
    for await (const chunk of bytes) chunks.push(chunk);
    if (state.isTooLong) throw new UploadError("invalid_request");
    const whole = Buffer.concat(chunks);
    const actual = new Bun.CryptoHasher(algorithm).update(whole).digest("base64");
    if (actual !== expected) throw new UploadError("checksum_mismatch");
    return whole;
  }

  /**
   * The file is whole in the store: looks inside it and hands it to the application. In a second attempt the application may already
   * have a row that points to the file, so a refusal then never removes the bytes.
   */
  async function settle(
    record: UploadRecord,
    token: string,
    isSecondAttempt: boolean,
  ): Promise<UploadRecord> {
    const definition = definitionOf(record.kind);
    const refuse = async (error: UploadError): Promise<never> => {
      await store.remove(record.id, token);
      if (isSecondAttempt) options.onError?.(error, { kind: record.kind, step: "refused_again" });
      else await files.remove(record.fileId);
      throw error;
    };
    await files.finish(targetOf(record));
    const contentType = await typeOf(record.fileId, record.name);
    if (!isTypeAccepted(definition.policy, contentType))
      return refuse(new UploadError("type_not_allowed"));
    let result: unknown;
    try {
      result = await definition.onComplete({
        file: {
          uploadId: record.id,
          fileId: record.fileId,
          name: record.name,
          size: record.size,
          contentType,
        },
        input: record.input,
        ownerId: record.ownerId,
      });
    } catch (error) {
      if (error instanceof UploadError) return refuse(error);
      options.onError?.(error, { kind: record.kind, step: "complete" });
      throw new UploadError("unavailable");
    }
    const expiresAt = later(keepDoneMs);
    await store.finish(record.id, token, result, expiresAt);
    const kept = result === undefined ? null : JSON.parse(JSON.stringify(result));
    return { ...record, status: "done", result: kept, expiresAt };
  }

  async function typeOf(fileId: string, name: string): Promise<string> {
    const file = await files.read(fileId);
    if (!file) throw new IncompleteFileError(fileId);
    const head = await file.slice(0, DETECT_BYTES).arrayBuffer();
    return file.size === 0 ? UNKNOWN_TYPE : detectContentType(new Uint8Array(head), name);
  }

  /** The store lost bytes it had confirmed: the only honest answer is to start again. */
  async function restartIfLost<Result>(record: UploadRecord, work: Promise<Result>) {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof IncompleteFileError)) throw error;
      options.onError?.(error, { kind: record.kind, step: "read" });
      await store.remove(record.id);
      await files.discard(targetOf(record));
      throw new UploadError("not_found");
    }
  }

  async function drop(record: UploadRecord): Promise<void> {
    if (record.status === "receiving") await files.discard(targetOf(record));
  }

  return {
    /** The limit a kind declares, for a server that answers before reading anything. */
    policy: (kind: string): UploadPolicy | null => definitions.get(kind)?.policy ?? null,
    /** The largest of all kinds. */
    maxBytes: Math.max(0, ...options.definitions.map(({ policy }) => policy.maxBytes)),

    async create(viewer: Uploader, input: NewUpload): Promise<UploadView> {
      const definition = definitionOf(input.kind);
      const id = input.id ?? crypto.randomUUID();
      if (!UUID.test(id) || !Number.isSafeInteger(input.size) || input.size < 0)
        throw new UploadError("invalid_request");
      const existing = await store.find(id);
      if (existing && existing.ownerId === viewer.id && existing.expiresAt <= now()) {
        await drop(existing);
        await store.remove(id);
      } else if (existing) {
        // Asked again because the answer was lost. Of somebody else, or another file: the id is simply not theirs to use.
        const isSame = existing.kind === input.kind && existing.size === input.size;
        if (existing.ownerId !== viewer.id || !isSame) throw new UploadError("invalid_request");
        return viewOf(existing);
      }
      const name = nameOf(input.name);
      const refusal = checkFile(definition.policy, {
        size: input.size,
        ...(input.type ? { type: input.type } : {}),
      });
      if (refusal) throw new UploadError(refusal);
      const parsed = await parseInput(definition, input.input);
      const file = { name, size: input.size };
      if (!(await definition.authorize({ viewer, input: parsed, file })))
        throw new UploadError("not_found");
      const usage = await store.usage(viewer.id);
      if (usage.count >= maxCount || usage.bytes + input.size > maxBytes)
        throw new UploadError("too_many_uploads");

      const isDirect = definition.policy.isDirect === true;
      const fileId = crypto.randomUUID();
      const handle = await files.begin({ fileId, size: input.size, isDirect });
      const record: UploadRecord = {
        id,
        kind: input.kind,
        ownerId: viewer.id,
        fileId,
        name,
        input: parsed ?? null,
        size: input.size,
        offset: 0,
        handle,
        isDirect,
        metadata: input.metadata ?? "",
        status: "receiving",
        result: null,
        expiresAt: later(expiresInMs),
      };
      if (await store.create(record)) return viewOf(record);
      await files.discard(targetOf(record));
      return this.create(viewer, input);
    },

    /** Writes what came from `offset` on. Keeps what arrived also when the connection was lost in the middle. */
    async write(
      viewer: Uploader,
      id: string,
      offset: number,
      source: ByteSource,
      extra: { checksum?: string } = {},
    ): Promise<UploadView> {
      const found = await find(viewer, id);
      if (found.isDirect) throw new UploadError("invalid_request");
      if (found.status === "done") {
        // The last part came again because its answer was lost.
        if (offset <= found.size) return viewOf(found);
        throw new UploadError("offset_mismatch");
      }
      const work = hold(found, async (held, token, stopped) => {
        if (held.offset !== offset) throw new UploadError("offset_mismatch");
        const room = held.size - offset;
        let saved = offset;
        let isHeld = true;
        const lost = new AbortController();
        const signal = AbortSignal.any([stopped, lost.signal]);
        const renewal = setInterval(() => {
          void store.advance(id, token, saved, later(leaseMs)).then(
            (isStill) => {
              if (isStill) return;
              isHeld = false;
              lost.abort();
            },
            (error: unknown) => options.onError?.(error, { kind: held.kind, step: "renew" }),
          );
        }, leaseMs / 3);
        try {
          const body = extra.checksum
            ? await checked(source, room, extra.checksum, signal)
            : source;
          const { bytes, state } = reading(body, room, signal);
          const end = await files.append(targetOf(held), offset, bytes, (position) => {
            saved = position;
          });
          clearInterval(renewal);
          if (state.isTooLong) throw new UploadError("invalid_request");
          if (!isHeld || !(await store.advance(id, token, end, later(leaseMs))))
            throw new UploadError("busy");
          const record = { ...held, offset: end };
          return viewOf(end === held.size ? await settle(record, token, offset === end) : record);
        } finally {
          clearInterval(renewal);
        }
      });
      return restartIfLost(found, work);
    },

    /** How far it got. One that is whole but was not handed over yet is handed over now. */
    async read(viewer: Uploader, id: string): Promise<UploadView & { metadata: string }> {
      const found = await find(viewer, id);
      const isWaiting = found.status === "receiving" && !found.isDirect && !writing.has(id);
      const record =
        isWaiting && found.offset === found.size
          ? await restartIfLost(
              found,
              hold(found, (held, token) => settle(held, token, held.size > 0)),
            )
          : found;
      return { ...viewOf(record), metadata: record.metadata };
    },

    /** Addresses on the storage for the next parts that did not arrive, valid for an hour. Only of a direct upload. */
    async sign(viewer: Uploader, id: string, from: number, count: number): Promise<SignedParts> {
      const found = await find(viewer, id);
      const { direct } = files;
      if (!found.isDirect || !direct || found.status === "done")
        throw new UploadError("invalid_request");
      const { size: partSize, count: total } = direct.parts(found.size);
      if (
        !Number.isInteger(from) ||
        !Number.isInteger(count) ||
        from < 1 ||
        from > total ||
        count < 1
      )
        throw new UploadError("invalid_request");
      const target = targetOf(found);
      const sizeOf = (number: number) => Math.min(partSize, found.size - (number - 1) * partSize);
      const received = new Map(
        (await direct.received(target)).map((part) => [part.number, part.size]),
      );
      const parts: SignedPart[] = [];
      let number = from;
      for (; number <= total && parts.length < Math.min(count, MAX_SIGNED_PARTS); number += 1) {
        const size = sizeOf(number);
        if (received.get(number) === size) continue;
        const url = direct.sign(target, number, SIGNED_PART_SECONDS);
        parts.push({ number, url, offset: (number - 1) * partSize, size });
      }
      return { parts, next: number <= total ? number : null };
    },

    /** The browser says that every part of a direct upload went. The storage is asked, not believed. */
    async complete(viewer: Uploader, id: string): Promise<UploadView> {
      const found = await find(viewer, id);
      if (found.status === "done") return viewOf(found);
      const { direct } = files;
      if (!found.isDirect || !direct) throw new UploadError("invalid_request");
      const done = await hold(found, async (held, token) => {
        const parts = await direct.received(targetOf(held));
        if (parts.reduce((sum, part) => sum + part.size, 0) !== held.size)
          throw new UploadError("offset_mismatch");
        const isSecondAttempt = held.offset === held.size;
        if (!(await store.advance(id, token, held.size, later(leaseMs))))
          throw new UploadError("busy");
        return settle({ ...held, offset: held.size }, token, isSecondAttempt);
      });
      return viewOf(done);
    },

    /** Gives up. One that finished already belongs to the application, and its file stays. */
    async cancel(viewer: Uploader, id: string): Promise<void> {
      const found = await find(viewer, id);
      if (found.status === "done") {
        await store.remove(id);
        return;
      }
      await hold(found, async (held, token) => {
        await drop(held);
        await store.remove(id, token);
      });
    },

    /**
     * Receives a whole file on the server, from any stream and without knowing its size: a plain request body, a download, a part
     * of a message. The same checks and the same `onComplete`; what breaks in the middle leaves nothing.
     */
    async receive(
      viewer: Uploader,
      input: Omit<NewUpload, "size" | "metadata"> & { body: ByteSource },
    ): Promise<unknown> {
      const definition = definitionOf(input.kind);
      const { policy } = definition;
      const name = nameOf(input.name);
      const parsed = await parseInput(definition, input.input);
      if (!(await definition.authorize({ viewer, input: parsed, file: { name, size: 0 } })))
        throw new UploadError("not_found");
      const fileId = crypto.randomUUID();
      const target: FileTarget = {
        fileId,
        size: null,
        handle: await files.begin({ fileId, size: null, isDirect: false }),
      };
      let isKept = false;
      try {
        const { bytes, state } = reading(input.body, policy.maxBytes, new AbortController().signal);
        const size = await files.append(target, 0, bytes);
        if (state.isTooLong) throw new UploadError("file_too_large");
        if (state.isBroken) throw new UploadError("invalid_request");
        const refusal = checkFile(policy, { size });
        if (refusal) throw new UploadError(refusal);
        await files.finish({ ...target, size });
        const contentType = await typeOf(fileId, name);
        if (!isTypeAccepted(policy, contentType)) throw new UploadError("type_not_allowed");
        const file = { uploadId: input.id ?? crypto.randomUUID(), fileId, name, size, contentType };
        const result = await definition.onComplete({ file, input: parsed, ownerId: viewer.id });
        isKept = true;
        return result;
      } finally {
        if (!isKept) {
          await files.discard(target);
          await files.remove(fileId);
        }
      }
    },

    /** Removes what nobody finished in time. Run it from a recurring job. Answers how many. */
    async sweep(limit = 500): Promise<number> {
      const expired = await store.expired(now(), limit);
      for (const record of expired) {
        const token = crypto.randomUUID();
        // Somebody may have come back to it at this moment.
        if (
          record.status === "receiving" &&
          !(await store.claim(record.id, token, now(), later(leaseMs)))
        )
          continue;
        await drop(record);
        await store.remove(record.id);
      }
      return expired.length;
    },
  };
}
