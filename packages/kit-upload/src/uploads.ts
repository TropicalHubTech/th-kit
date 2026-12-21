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
import { cleanName, MAX_NAME } from "./names.ts";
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
  /** The same in every attempt: keep it as the key of your row, and a second call changes nothing. Chosen by the browser. */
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
    /** `size` is null for what `receive` takes without knowing it. */
    file: { name: string; size: number | null };
  }) => boolean | Promise<boolean>;
  /**
   * The file is whole: write your row. What it answers goes to the browser, as JSON. It may run again for the same upload when the
   * answer was lost: use `uploadId` as the key, and when a row of the same `ownerId` exists answer it before asking anything else. One
   * of somebody else is a refusal: the browser chooses the id. An `UploadError` refuses the file and removes it; any other error keeps
   * it, and the browser tries again.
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

export interface UploadErrorContext {
  kind: string;
  /** `left` is not a failure: a whole file stayed in the store and may have no row. */
  step: "complete" | "renew" | "read" | "sweep" | "left";
  fileId: string;
}

export interface UploadsOptions {
  store: UploadStore;
  files: FileStore;
  definitions: readonly UploadDefinition[];
  limits?: {
    /** Unfinished uploads one person may have. A guard, not an exact count when many start together. Default 200. */
    unfinishedPerOwner?: number;
    /** The sizes of these together. Default 20 GiB. */
    unfinishedBytesPerOwner?: number;
  };
  /** How long an unfinished upload waits without a new byte (a direct one: without its sender asking for more parts). Default 24 hours. */
  expiresInMs?: number;
  /** How long the answer of a finished one is kept, for a browser that lost it. Default 24 hours. */
  keepDoneMs?: number;
  /** A connection that sends nothing for this long is taken as lost. Default 30 seconds. */
  idleMs?: number;
  /**
   * How long an upload stays held by an instance that died: until then nobody else can continue it. Renewed while one works on it.
   * The clocks of the instances must agree within this time. Default 15 seconds.
   */
  leaseMs?: number;
  /**
   * Whether a row of yours points to this file. Asked about a file that arrived whole and whose upload ended without a known answer:
   * with it, one that nobody needs is removed; without it, it stays and is reported as `left`.
   */
  isInUse?: (fileId: string) => boolean | Promise<boolean>;
  now?: () => Date;
  /** What failed and the sender was only told `unavailable`. */
  onError?: (error: unknown, context: UploadErrorContext) => void;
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

const MAX_SIGNED_PARTS = 100;
const SIGNED_PART_SECONDS = 3_600;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** How many parts are looked at together, at most what S3 lists at a time. */
const PARTS_PAGE = 1_000;

export interface Uploads {
  /** The largest file any kind takes. */
  maxBytes: number;
  create(viewer: Uploader, input: NewUpload): Promise<UploadView>;
  /** Writes what came from `offset` on. Keeps what arrived also when the connection was lost in the middle. */
  write(
    viewer: Uploader,
    id: string,
    offset: number,
    source: ByteSource,
    extra?: {
      /** As in tus: `sha1 <base64>` or `sha256 <base64>`. What does not match is not kept. */
      checksum?: string;
    },
  ): Promise<UploadView>;
  /** How far it got. One that is whole but was not handed over yet is handed over now. */
  read(viewer: Uploader, id: string): Promise<UploadView & { metadata: string }>;
  /** Addresses on the storage for the next parts that did not arrive, valid for an hour. Only of a direct upload. */
  sign(viewer: Uploader, id: string, from: number, count: number): Promise<SignedParts>;
  /** The browser says that every part of a direct upload went. The storage is asked, not believed. */
  complete(viewer: Uploader, id: string): Promise<UploadView>;
  /** Gives up. One that finished already belongs to the application, and its file stays. */
  cancel(viewer: Uploader, id: string): Promise<void>;
  /**
   * Receives a whole file on the server, from any stream and without knowing its size: a plain request body, a download, a part of a
   * message. The same checks and the same `onComplete`, whose answer it gives; what breaks in the middle leaves nothing.
   */
  receive(
    viewer: Uploader,
    input: Omit<NewUpload, "size" | "metadata"> & { body: ByteSource },
  ): Promise<unknown>;
  /** Removes what nobody finished in time. Run it from a recurring job. Answers how many. */
  sweep(limit?: number): Promise<number>;
}

/** An upload while one writer holds it. */
interface Held {
  record: UploadRecord;
  token: string;
  /** Somebody else took its place. */
  signal: AbortSignal;
  /** These bytes are already safe. */
  moved(offset: number): void;
  /** Saves it now. Throws when the upload is no longer held. */
  save(offset: number): Promise<void>;
}

const toJson = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));

/** Reads the header of the checksum extension. */
function checksumOf(header: string) {
  const [algorithm, expected] = header.split(" ");
  if ((algorithm !== "sha1" && algorithm !== "sha256") || !expected)
    throw new UploadError("invalid_request");
  const hasher = new Bun.CryptoHasher(algorithm);
  return {
    add: (chunk: Uint8Array) => void hasher.update(chunk),
    isRight: () => hasher.digest("base64") === expected,
  };
}

/** Whether some text in it has a NUL or half of a surrogate pair (an emoji cut in the middle), which Postgres does not store. */
function holdsRefusedText(value: unknown): boolean {
  const escapes = JSON.stringify(value)?.match(/\\(?:u(?:0000|d[89a-f][0-9a-f]{2})|.)/g) ?? [];
  return escapes.some((escape) => /^\\u(?:0000|d)/.test(escape));
}

export function createUploads(options: UploadsOptions): Uploads {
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
    if (!definition.parseInput) return undefined;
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

  const isWhole = (record: UploadRecord) => record.offset === record.size;

  /** Runs `work` as the only writer of the upload, and keeps holding it until `work` ends. */
  async function hold<Result>(
    record: UploadRecord,
    work: (held: Held) => Promise<Result>,
  ): Promise<Result> {
    const { id, kind, fileId } = record;
    const earlier = writing.get(id);
    if (earlier) {
      earlier.stop.abort();
      await earlier.ended;
    }
    // Two that waited for the same one: the second waits for the first.
    if (writing.has(id)) throw new UploadError("busy");
    const stop = new AbortController();
    const { promise: ended, resolve: end } = Promise.withResolvers<void>();
    writing.set(id, { stop, ended });
    const token = crypto.randomUUID();
    try {
      const claimed = await store.claim(id, token, now(), later(leaseMs));
      if (!claimed) throw new UploadError((await store.find(id)) ? "busy" : "not_found");
      let saved = claimed.offset;
      const advance = (offset: number) =>
        store.advance(id, token, {
          offset,
          leaseUntil: later(leaseMs),
          expiresAt: later(expiresInMs),
        });
      const renewal = setInterval(() => {
        void advance(saved).then(
          (isStill) => isStill || stop.abort(),
          (error: unknown) => options.onError?.(error, { kind, fileId, step: "renew" }),
        );
      }, leaseMs / 3);
      try {
        return await work({
          record: claimed,
          token,
          signal: stop.signal,
          moved: (offset) => {
            saved = offset;
          },
          async save(offset) {
            saved = offset;
            if (!(await advance(offset))) throw new UploadError("busy");
          },
        });
      } catch (error) {
        if (!(error instanceof IncompleteFileError)) throw error;
        // The store lost bytes it had confirmed: the only honest answer is to start again.
        options.onError?.(error, { kind, fileId, step: "read" });
        await drop(claimed);
        await store.remove(id, token);
        throw new UploadError("not_found");
      } finally {
        clearInterval(renewal);
        await store.release(id, token);
      }
    } finally {
      writing.delete(id);
      end();
    }
  }

  /**
   * The bytes of a direct upload do not pass through here: that its sender still asks for addresses is what says it goes on. Written at
   * most once per half of the wait. When somebody else holds the upload, they renew it.
   */
  async function keep({ id, expiresAt }: UploadRecord): Promise<void> {
    if (expiresAt.getTime() - now().getTime() > expiresInMs / 2) return;
    const token = crypto.randomUUID();
    const claimed = await store.claim(id, token, now(), later(leaseMs));
    if (!claimed) return;
    try {
      await store.advance(id, token, {
        offset: claimed.offset,
        leaseUntil: later(leaseMs),
        expiresAt: later(expiresInMs),
      });
    } finally {
      await store.release(id, token);
    }
  }

  /** A whole file whose upload ended without a known answer: the application may have a row that points to it. */
  async function leave(fileId: string, kind: string): Promise<void> {
    if (!(await files.read(fileId))) return;
    if (!options.isInUse)
      return options.onError?.(new Error("a whole file was left"), { kind, fileId, step: "left" });
    if (!(await options.isInUse(fileId))) await files.remove(fileId);
  }

  async function drop(record: UploadRecord): Promise<void> {
    if (record.status === "done") return;
    await files.discard(targetOf(record));
    // It is only handed over after the last offset is saved: before that, no row can point to it.
    if (isWhole(record)) await leave(record.fileId, record.kind);
    else await files.remove(record.fileId);
  }

  /** Ends one that is past its time. False when somebody came back to it at this moment. */
  async function expire(record: UploadRecord): Promise<boolean> {
    if (record.status === "done") return store.remove(record.id);
    const token = crypto.randomUUID();
    const claimed = await store.claim(record.id, token, now(), later(leaseMs));
    if (!claimed) return false;
    if (claimed.expiresAt > now()) {
      await store.release(record.id, token);
      return false;
    }
    await drop(claimed);
    return store.remove(record.id, token);
  }

  /** The bytes of one request, until they end, the connection is lost, or there are more than fit. */
  function reading(
    source: ByteSource,
    room: number,
    signal: AbortSignal,
    see: (chunk: Uint8Array) => void = () => {},
  ) {
    const state = { isBroken: false, isTooLong: false };
    async function* bytes(): AsyncGenerator<Uint8Array> {
      if (source instanceof Uint8Array) {
        state.isTooLong = source.byteLength > room;
        if (state.isTooLong || source.byteLength === 0) return;
        see(source);
        yield source;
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
          if (chunk.byteLength === 0) continue;
          see(chunk);
          yield chunk;
        }
      } finally {
        signal.removeEventListener("abort", onStop);
        // Not awaited: a connection that is gone may never answer.
        if (state.isBroken || state.isTooLong) void iterator.return?.()?.catch(() => undefined);
      }
    }
    return { bytes: bytes(), state };
  }

  /** The file is whole in the store: looks inside it and hands it to the application. */
  async function settle({ record, token }: Held, isFirstAttempt: boolean): Promise<UploadView> {
    const { id, kind, fileId, name, size, ownerId } = record;
    const definition = definitionOf(kind);
    const refuse = async (error: UploadError): Promise<never> => {
      await (isFirstAttempt ? files.remove(fileId) : leave(fileId, kind));
      await store.remove(id, token);
      throw error;
    };
    await files.finish(targetOf(record));
    const contentType = await typeOf(fileId, name);
    if (!isTypeAccepted(definition.policy, contentType))
      return refuse(new UploadError("type_not_allowed"));
    let result: unknown;
    try {
      const file = { uploadId: id, fileId, name, size, contentType };
      const input = definition.parseInput ? record.input : undefined;
      result = await definition.onComplete({ file, input, ownerId });
    } catch (error) {
      if (error instanceof UploadError) return refuse(error);
      options.onError?.(error, { kind, fileId, step: "complete" });
      throw new UploadError("unavailable");
    }
    const expiresAt = later(keepDoneMs);
    await store.finish(id, token, result, expiresAt);
    return viewOf({ ...record, offset: size, status: "done", result: toJson(result), expiresAt });
  }

  /** It was whole before this writer came, so somebody may have handed it over already. */
  const isFirst = async (record: UploadRecord) =>
    !isWhole(record) || (record.size === 0 && (await files.read(record.fileId)) === null);

  async function typeOf(fileId: string, name: string): Promise<string> {
    const file = await files.read(fileId);
    if (!file) throw new IncompleteFileError(fileId);
    const head = await file.slice(0, DETECT_BYTES).arrayBuffer();
    return file.size === 0 ? UNKNOWN_TYPE : detectContentType(new Uint8Array(head), name);
  }

  async function create(viewer: Uploader, input: NewUpload): Promise<UploadView> {
    const definition = definitionOf(input.kind);
    const id = input.id ?? crypto.randomUUID();
    if (!UUID.test(id) || !Number.isSafeInteger(input.size) || input.size < 0)
      throw new UploadError("invalid_request");
    const existing = await store.find(id);
    if (existing) {
      // Asked again because the answer was lost. Of somebody else, or another file: the id is simply not theirs to use.
      const isSame = existing.kind === input.kind && existing.size === input.size;
      if (existing.ownerId !== viewer.id) throw new UploadError("invalid_request");
      const isOver = existing.expiresAt <= now() && (await expire(existing));
      if (!isOver && !isSame) throw new UploadError("invalid_request");
      if (!isOver) return viewOf(existing);
    }
    const name = nameOf(input.name);
    const refusal = checkFile(definition.policy, {
      size: input.size,
      ...(input.type ? { type: input.type } : {}),
    });
    if (refusal) throw new UploadError(refusal);
    const parsed = await parseInput(definition, input.input);
    // Kept as `jsonb`, which refuses these: said now, or it reads as a server to try again later.
    if (holdsRefusedText(parsed)) throw new UploadError("invalid_input");
    const file = { name, size: input.size };
    if (!(await definition.authorize({ viewer, input: parsed, file })))
      throw new UploadError("not_found");
    const usage = await store.usage(viewer.id, now());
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
      input: toJson(parsed),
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
    return create(viewer, input);
  }

  return {
    maxBytes: Math.max(0, ...options.definitions.map(({ policy }) => policy.maxBytes)),
    create,

    async write(viewer, id, offset, source, extra = {}) {
      const found = await find(viewer, id);
      if (found.isDirect) throw new UploadError("invalid_request");
      if (found.status === "done") {
        // The last part came again because its answer was lost.
        if (offset <= found.size) return viewOf(found);
        throw new UploadError("offset_mismatch");
      }
      const checksum = extra.checksum === undefined ? null : checksumOf(extra.checksum);
      return hold(found, async (held) => {
        const { record } = held;
        if (record.offset !== offset) throw new UploadError("offset_mismatch");
        const { bytes, state } = reading(source, record.size - offset, held.signal, checksum?.add);
        // With a checksum nothing counts before the end: what is wrong is written over by the next attempt.
        const end = await files.append(targetOf(record), offset, bytes, (position) => {
          if (!checksum) held.moved(position);
        });
        if (state.isTooLong) throw new UploadError("invalid_request");
        if (checksum && !checksum.isRight()) throw new UploadError("checksum_mismatch");
        await held.save(end);
        return end === record.size
          ? settle(held, await isFirst(record))
          : viewOf({ ...record, offset: end });
      });
    },

    async read(viewer, id) {
      const found = await find(viewer, id);
      const isWaiting = found.status === "receiving" && !found.isDirect && !writing.has(id);
      const view =
        isWaiting && isWhole(found)
          ? await hold(found, async (held) => settle(held, await isFirst(held.record)))
          : viewOf(found);
      return { ...view, metadata: found.metadata };
    },

    async sign(viewer, id, from, count) {
      const found = await find(viewer, id);
      const { direct } = files;
      if (!found.isDirect || !direct || found.status === "done")
        throw new UploadError("invalid_request");
      const { size: partSize, count: total } = direct.parts(found.size);
      const isValid = Number.isInteger(from) && from >= 1 && from <= total;
      if (!isValid || !Number.isInteger(count) || count < 1)
        throw new UploadError("invalid_request");
      const target = targetOf(found);
      const wanted = Math.min(count, MAX_SIGNED_PARTS);
      const parts: SignedPart[] = [];
      let number = from;
      while (number <= total && parts.length < wanted) {
        const to = Math.min(total + 1, number + PARTS_PAGE);
        const page = await direct.received(target, { from: number, to });
        const received = new Map(page.map((part) => [part.number, part.size]));
        for (; number < to && parts.length < wanted; number += 1) {
          const offset = (number - 1) * partSize;
          const size = Math.min(partSize, found.size - offset);
          if (received.get(number) === size) continue;
          const url = await direct.sign(target, { number, size }, SIGNED_PART_SECONDS);
          parts.push({ number, url, offset, size });
        }
      }
      await keep(found);
      return { parts, next: number <= total ? number : null };
    },

    async complete(viewer, id) {
      const found = await find(viewer, id);
      if (found.status === "done") return viewOf(found);
      const { direct } = files;
      if (!found.isDirect || !direct) throw new UploadError("invalid_request");
      return hold(found, async (held) => {
        const { record } = held;
        const isFirstAttempt = await isFirst(record);
        // After the first attempt the parts are gone: they became the file.
        if (isFirstAttempt) {
          const parts = await direct.received(targetOf(record));
          if (parts.reduce((sum, part) => sum + part.size, 0) !== record.size)
            throw new UploadError("offset_mismatch");
          await held.save(record.size);
        }
        return settle(held, isFirstAttempt);
      });
    },

    async cancel(viewer, id) {
      const found = await find(viewer, id);
      if (found.status === "done") {
        await store.remove(id);
        return;
      }
      await hold(found, async ({ record, token }) => {
        await drop(record);
        await store.remove(id, token);
      });
    },

    async receive(viewer, input) {
      const { kind } = input;
      const definition = definitionOf(kind);
      const { policy } = definition;
      const name = nameOf(input.name);
      const parsed = await parseInput(definition, input.input);
      if (!(await definition.authorize({ viewer, input: parsed, file: { name, size: null } })))
        throw new UploadError("not_found");
      const fileId = crypto.randomUUID();
      const target: FileTarget = {
        fileId,
        size: null,
        handle: await files.begin({ fileId, size: null, isDirect: false }),
      };
      let isHandedOver = false;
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
        // From here on a row may point to it, unless the application refuses.
        isHandedOver = true;
        return await definition.onComplete({ file, input: parsed, ownerId: viewer.id });
      } catch (error) {
        if (isHandedOver && !(error instanceof UploadError)) await leave(fileId, kind);
        else {
          await files.discard(target);
          await files.remove(fileId);
        }
        throw error;
      }
    },

    async sweep(limit = 500) {
      let count = 0;
      for (const record of await store.expired(now(), limit))
        try {
          if (await expire(record)) count += 1;
        } catch (error) {
          // The next one does not wait for what went wrong with this one.
          const { kind, fileId } = record;
          options.onError?.(error, { kind, fileId, step: "sweep" });
        }
      return count;
    },
  };
}
