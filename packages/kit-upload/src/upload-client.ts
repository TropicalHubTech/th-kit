// The client, without a framework: a queue that sends in parts, goes on after a failure, and says at each moment where it is.
import { holdFile } from "./preview-store.ts";
import {
  checkFile,
  DEFAULT_UPLOAD_PATH,
  encodeMetadata,
  OFFSET_CONTENT_TYPE,
  type SignedPart,
  type SignedParts,
  TUS_VERSION,
  type UploadErrorCode,
  type UploadPolicy,
  type UploadView,
} from "./protocol.ts";
import {
  createFetchTransport,
  type Transport,
  type TransportRequest,
  type TransportResponse,
  xhrTransport,
} from "./transport.ts";

const MIB = 1024 * 1024;

export type UploadStatus =
  /** Waits for its turn. */
  | "queued"
  | "sending"
  /** Something failed on the way: tries again by itself. `waitingFor` says what it waits for. */
  | "waiting"
  | "paused"
  /** Everything went; the server is looking at the file. */
  | "finishing"
  | "done"
  /** Refused, or failed too many times. `retry` starts again from where it was. */
  | "failed";

/** `connection`: no answer came. `server`: one came, and said to come back (out for a moment, busy, a proxy in its place). */
export type UploadWait = "connection" | "server";

/** A refusal of the server, or `cancelled` by the person, or `closed` with the client. */
export type UploadFailureCode = UploadErrorCode | "cancelled" | "closed" | (string & {});

export interface ClientUpload<Result = unknown> {
  id: string;
  kind: string;
  name: string;
  size: number;
  type: string;
  /** What you gave to `add`, to find the uploads of one screen. */
  input: unknown;
  status: UploadStatus;
  /** Only while `waiting`. */
  waitingFor: UploadWait | null;
  sentBytes: number;
  /** From 0 to 1. */
  progress: number;
  /** Null while it is too early to say. */
  bytesPerSecond: number | null;
  secondsLeft: number | null;
  error: { code: UploadFailureCode; details: Record<string, unknown> } | null;
  /** What `onComplete` answered on the server. */
  result: Result | null;
}

export interface NewClientUpload {
  kind: string;
  file: Blob & { name?: string; lastModified?: number };
  /** The name to keep, when it is not the one of the file. */
  name?: string;
  input?: unknown;
  /** Chosen here by default. Known at once, so a text can already point to the file. */
  id?: string;
}

/** What survives a reload. `localStorage` fits. */
export interface ResumeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface UploadClientOptions {
  /** Where the routes are. Default `/uploads`. */
  endpoint?: string;
  /** The same declarations of the server: what can be refused is refused before sending. */
  policies?: readonly UploadPolicy[];
  /** Files at the same time. Default 2. */
  concurrency?: number;
  /** The largest body of one request. Default 8 MiB: the proxies on the way often refuse more than 10. */
  chunkBytes?: number;
  /** Parts at the same time of a file that goes straight to the storage. Default 3. */
  partConcurrency?: number;
  /**
   * Failures in a row, without a byte in between, before giving up. Default 8, a little over a minute. Without a network nothing is
   * counted: it waits for as long as it takes.
   */
  attempts?: number;
  /** Sends the SHA-1 of each part, for the server to refuse what changed on the way. Needs https or localhost. Default false. */
  checksum?: boolean;
  /** Continues after a reload when the same file is chosen again. Default `localStorage` when there is one; null turns it off. */
  storage?: ResumeStorage | null;
  transport?: Transport;
  /** Sends the cookies when the server is another site, which must name this one in `origins`. Default false. */
  withCredentials?: boolean;
  /**
   * Who is signed in, when a computer is shared: what one person left in the middle is not continued by the next one who chooses the
   * same file.
   */
  resumeScope?: string;
  /** A request without news for this long is taken as lost. Default 60 seconds. */
  stallMs?: number;
  /** Sent with every request to your server, e.g. an authorization header. Never sent to the storage. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Finished ones leave the list by themselves after this long. Without it they stay until `dismiss`. */
  keepDoneMs?: number;
  now?: () => number;
  /** Whether this device has a network. Default `navigator.onLine`; where there is none, as in React Native, say it here. */
  isOnline?: () => boolean;
  /** Timer seam: runs `run` after `ms` and returns its canceller. */
  schedule?: (run: () => void, ms: number) => () => void;
  random?: () => number;
}

export interface UploadClient {
  /** Puts in the queue. Refused ones stay in the list as `failed`, to be shown. Answers the ids. */
  add(uploads: NewClientUpload | readonly NewClientUpload[]): string[];
  getSnapshot(): readonly ClientUpload[];
  subscribe(listener: () => void): () => void;
  /** Ends when the upload does: its result, or an error with the `code`. */
  finished<Result = unknown>(id: string): Promise<Result>;
  /**
   * The file of an upload, while it is in the list or a screen shows it. Null afterwards and after a reload: this tab no longer has
   * it.
   */
  fileOf(id: string): Blob | null;
  pause(id: string): void;
  resume(id: string): void;
  retry(id: string): void;
  /** Stops it and removes what arrived. */
  cancel(id: string): void;
  /** Takes a finished or refused one off the list. */
  dismiss(id: string): void;
  /** Tries now what was waiting: the network came back. The client already does it on `online`. */
  wake(): void;
  /** Stops everything and lets go of the window. What was on its way can be resumed later. */
  close(): void;
}

export class UploadFailure extends Error {
  override name = "UploadFailure";
  constructor(
    readonly code: UploadFailureCode,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** `Promise.withResolvers`, `AbortSignal.any` and `crypto.randomUUID` are missing in browsers still in use, or outside https. */
function createDeferred() {
  let resolve: (value: unknown) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  // Nobody is obliged to wait for it: the list shows the failure.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function createId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/** Stops with the one it comes from, or by itself. `release` when it is over, or the other one would keep it. */
function childOf(parent: AbortSignal) {
  const child = new AbortController();
  const stop = () => child.abort(parent.reason);
  if (parent.aborted) stop();
  else parent.addEventListener("abort", stop);
  return {
    signal: child.signal,
    stop: () => child.abort(),
    release: () => parent.removeEventListener("abort", stop),
  };
}

/** No answer, or one that says to come back: worth trying again. */
class Passing extends Error {
  constructor(
    readonly waitingFor: UploadWait,
    readonly afterMs: number | null = null,
  ) {
    super("passing");
  }
}

interface Job {
  view: ClientUpload;
  file: NewClientUpload["file"];
  resumeKey: string | null;
  run: AbortController | null;
  cancelWait: (() => void) | null;
  failures: number;
  /** How many times the server lost it and it went again from the first byte. */
  restarts: number;
  /** When and how much, for the speed of the last seconds. */
  samples: { at: number; bytes: number }[];
  settle: ReturnType<typeof createDeferred>;
  /** Keeps the address of the file while the upload is in the list. */
  held: ReturnType<typeof holdFile>;
}

const SPEED_WINDOW_MS = 5_000;
/** Without a network the `online` of the window wakes it; this is for when that does not come. */
const OFFLINE_MS = 30_000;
const MAX_RESTARTS = 3;
/** A smaller part than this is not what something on the way refuses. */
const MIN_CHUNK_BYTES = 256 * 1024;
const ACTIVE = new Set<UploadStatus>(["sending", "finishing"]);

const defaultStorage = (): ResumeStorage | null => {
  try {
    return (globalThis as { localStorage?: ResumeStorage }).localStorage ?? null;
  } catch {
    // Some browsers refuse even to look at it.
    return null;
  }
};

export function createUploadClient(options: UploadClientOptions = {}): UploadClient {
  const endpoint = (options.endpoint ?? DEFAULT_UPLOAD_PATH).replace(/\/+$/, "");
  const policies = new Map(options.policies?.map((policy) => [policy.kind, policy]));
  const concurrency = options.concurrency ?? 2;
  let chunkBytes = options.chunkBytes ?? 8 * MIB;
  const stallMs = options.stallMs ?? 60_000;
  const partConcurrency = options.partConcurrency ?? 3;
  const attempts = options.attempts ?? 8;
  const now = options.now ?? Date.now;
  const isOnline =
    options.isOnline ??
    (() => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine !== false);
  const random = options.random ?? Math.random;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const transport =
    options.transport ??
    (typeof XMLHttpRequest === "undefined" ? createFetchTransport() : xhrTransport);
  const schedule =
    options.schedule ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });

  const jobs = new Map<string, Job>();
  const listeners = new Set<() => void>();
  /** Files that left the list and that a screen still shows. */
  const departed = new Map<string, Blob>();
  let snapshot: readonly ClientUpload[] = [];
  let isClosed = false;

  function publish(): void {
    snapshot = [...jobs.values()].map((job) => job.view);
    for (const listener of listeners) listener();
  }

  function update(job: Job, changes: Partial<ClientUpload>): void {
    // One that was cancelled says nothing more.
    if (jobs.get(job.view.id) !== job) return;
    job.view = { ...job.view, ...(changes.status ? { waitingFor: null } : {}), ...changes };
    publish();
  }

  function report(job: Job, sentBytes: number): void {
    const at = now();
    const { size } = job.view;
    job.samples.push({ at, bytes: sentBytes });
    while ((job.samples[0]?.at ?? at) < at - SPEED_WINDOW_MS && job.samples.length > 2)
      job.samples.shift();
    const first = job.samples[0] as Job["samples"][number];
    const seconds = (at - first.at) / 1_000;
    const bytesPerSecond = seconds >= 0.5 ? Math.max(0, (sentBytes - first.bytes) / seconds) : null;
    update(job, {
      sentBytes,
      progress: size === 0 ? 1 : Math.min(1, sentBytes / size),
      bytesPerSecond,
      secondsLeft: bytesPerSecond ? Math.ceil((size - sentBytes) / bytesPerSecond) : null,
    });
  }

  // ---- The wire ----

  async function ask(
    method: string,
    path: string,
    signal: AbortSignal,
    request: {
      headers?: Record<string, string>;
      body?: Blob;
      onProgress?: (sent: number) => void;
    } = {},
  ): Promise<TransportResponse> {
    const headers = {
      "tus-resumable": TUS_VERSION,
      ...(await options.headers?.()),
      ...request.headers,
    };
    const { onProgress } = request;
    const response = await transfer({
      method,
      url: `${endpoint}${path}`,
      headers,
      body: request.body ?? null,
      withCredentials: options.withCredentials ?? false,
      signal,
      ...(onProgress ? { onProgress } : {}),
    }).catch((error: unknown) => {
      throw signal.aborted ? error : new Passing("connection");
    });
    if (response.status < 400) return response;
    throw refusalOf(response, request.body?.size ?? 0);
  }

  /** The request, given up when nothing is heard of it: a connection that died without saying so would hold its place for minutes. */
  async function transfer(request: TransportRequest): Promise<TransportResponse> {
    const { body, onProgress } = request;
    const child = childOf(request.signal);
    let cancelWatch: () => void = () => {};
    const watch = () => {
      cancelWatch();
      cancelWatch = schedule(child.stop, stallMs);
    };
    // Not every transport says how a body is going: without a word of it there is nothing to judge by.
    if (!body) watch();
    try {
      const response = await transport({
        ...request,
        signal: child.signal,
        onProgress: (sent) => {
          watch();
          onProgress?.(sent);
        },
      });
      // Stopped while the answer was coming: nothing goes on from here.
      if (request.signal.aborted) throw request.signal.reason;
      return response;
    } finally {
      cancelWatch();
      child.release();
    }
  }

  function refusalOf(response: TransportResponse, sentBytes: number): Error {
    const { status } = response;
    let error: { code?: unknown } & Record<string, unknown> = {};
    try {
      error = (JSON.parse(response.text) as { error?: typeof error }).error ?? {};
    } catch {
      // From something on the way, not from this server.
    }
    const { code, ...details } = error;
    const isOurs = typeof code === "string";
    if (isOurs && code === "too_many_uploads") return new UploadFailure(code, details);
    if (!isOurs && status === 413 && sentBytes > MIN_CHUNK_BYTES) {
      // Something on the way takes less than this in one request.
      chunkBytes = Math.max(MIN_CHUNK_BYTES, Math.floor(Math.min(sentBytes, chunkBytes) / 2));
      return new Passing("server", 0);
    }
    // Somebody else holds it, the offset moved, a part changed on the way, or the server is out for a moment.
    if (status >= 500 || status === 460 || [408, 409, 423, 425, 429].includes(status)) {
      const after = Number(response.header("retry-after"));
      if (isOurs && status === 409 && code !== "offset_mismatch")
        return new UploadFailure(code, details);
      return new Passing("server", after > 0 ? after * 1_000 : null);
    }
    return new UploadFailure(isOurs ? code : "unavailable", details);
  }

  const viewIn = (response: TransportResponse): UploadView => {
    try {
      return (JSON.parse(response.text) as { upload: UploadView }).upload;
    } catch {
      // A sign-in page, or a proxy: not an answer of this server.
      throw new Passing("server");
    }
  };

  async function checksumOf(chunk: Blob): Promise<Record<string, string>> {
    if (!options.checksum || chunk.size === 0) return {};
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", await chunk.arrayBuffer()));
    return { "upload-checksum": `sha1 ${btoa(String.fromCharCode(...digest))}` };
  }

  /** The slice, with a type that says nothing: the one of the file would travel as the type of the request. */
  const sliceOf = (job: Job, from: number, to: number) =>
    job.file.slice(from, to, OFFSET_CONTENT_TYPE);

  /** Asks for the upload, with the first bytes in the same request: a small file takes one round trip. */
  async function create(job: Job, signal: AbortSignal): Promise<UploadView> {
    const { id, kind, name, size, type, input } = job.view;
    // Unknown here, it could be one that goes straight to the storage: asked first, and sent after.
    const isDirect = policies.get(kind)?.isDirect ?? !policies.has(kind);
    const first = !isDirect && size > 0 ? sliceOf(job, 0, Math.min(chunkBytes, size)) : null;
    const metadata = encodeMetadata({
      id,
      kind,
      name,
      type: type || undefined,
      input: input === undefined ? undefined : JSON.stringify(input),
    });
    const response = await ask("POST", "", signal, {
      headers: {
        "upload-length": String(size),
        "upload-metadata": metadata,
        ...(first ? { "content-type": OFFSET_CONTENT_TYPE, ...(await checksumOf(first)) } : {}),
      },
      ...(first
        ? { body: first, onProgress: (sent: number) => report(job, Math.min(sent, first.size)) }
        : {}),
    });
    return viewIn(response);
  }

  /** What the server has, or null when it knows nothing of it. */
  async function look(job: Job, signal: AbortSignal): Promise<UploadView | null> {
    try {
      return viewIn(await ask("GET", `/${job.view.id}`, signal));
    } catch (error) {
      if (error instanceof UploadFailure && error.code === "not_found") return null;
      throw error;
    }
  }

  async function sendParts(job: Job, view: UploadView, signal: AbortSignal): Promise<UploadView> {
    const { id, size } = job.view;
    const { size: partSize, count } = view.parts as { size: number; count: number };
    const sent = new Map<number, number>();
    let signed: SignedPart[] = [];
    let nextToSign: number | null = 1;
    let signing: Promise<void> | null = null;
    const child = childOf(signal);
    const all = child.signal;

    async function takePart(): Promise<SignedPart | null> {
      while (signed.length === 0) {
        if (nextToSign === null) return null;
        // Asked for a few at a time, and late: an address is only good for a while.
        signing ??= (async () => {
          const from = nextToSign ?? count;
          const query = `/${id}/parts?from=${from}&count=${partConcurrency * 4}`;
          const answer = await ask("GET", query, all);
          const { parts, next: following } = JSON.parse(answer.text) as SignedParts;
          // What was skipped had arrived before.
          for (let number = from; number < (following ?? count + 1); number += 1)
            sent.set(number, Math.min(partSize, size - (number - 1) * partSize));
          for (const part of parts) sent.delete(part.number);
          signed = parts;
          nextToSign = following;
        })().finally(() => {
          signing = null;
        });
        await signing;
      }
      return signed.shift() ?? null;
    }
    const total = () => [...sent.values()].reduce((sum, bytes) => sum + bytes, 0);
    async function sendOne(part: SignedPart): Promise<void> {
      const body = job.file.slice(part.offset, part.offset + part.size);
      for (let failures = 0; ;) {
        const response = await transfer({
          method: "PUT",
          url: part.url,
          headers: {},
          body,
          withCredentials: false,
          signal: all,
          onProgress: (bytes) => {
            sent.set(part.number, Math.min(bytes, part.size));
            report(job, Math.min(size, total()));
          },
        }).catch((error: unknown) => {
          if (all.aborted) throw error;
          return null;
        });
        if (response && response.status < 300) {
          sent.set(part.number, part.size);
          return report(job, Math.min(size, total()));
        }
        sent.delete(part.number);
        failures += 1;
        // Refused for good, or enough of it: the whole upload waits and asks for new addresses.
        if ((response && response.status < 500) || failures > 3)
          throw new Passing(response ? "server" : "connection");
        await sleep(delayOf(failures), all);
      }
    }
    const worker = async () => {
      for (let part = await takePart(); part; part = await takePart()) await sendOne(part);
    };
    try {
      await Promise.all(Array.from({ length: Math.min(partConcurrency, count) }, worker));
    } finally {
      // One that failed stops the others.
      child.stop();
      child.release();
    }
    update(job, { status: "finishing" });
    return viewIn(await ask("POST", `/${id}/completion`, signal));
  }

  async function deliver(job: Job, signal: AbortSignal): Promise<UploadView> {
    const { id } = job.view;
    // Asked first only when there may be something: after a failure or a reload.
    const isKnown = job.failures > 0 || job.view.sentBytes > 0 || remembered(job) === id;
    const view = (isKnown ? await look(job, signal) : null) ?? (await create(job, signal));
    remember(job);
    if (view.status === "done") return view;
    try {
      return await (view.parts ? sendParts(job, view, signal) : sendChunks(job, view, signal));
    } catch (error) {
      // It was there a moment ago, so it was lost or its time was over: from the start, with the same id.
      const isGone = error instanceof UploadFailure && error.code === "not_found";
      if (!isGone || job.restarts >= MAX_RESTARTS) throw error;
      job.restarts += 1;
      throw new Passing("server");
    }
  }

  async function sendChunks(job: Job, from: UploadView, signal: AbortSignal): Promise<UploadView> {
    const { id, size } = job.view;
    let view = from;
    while (view.offset < size) {
      const { offset } = view;
      report(job, offset);
      const chunk = sliceOf(job, offset, Math.min(offset + chunkBytes, size));
      const isLast = offset + chunk.size === size;
      const response = await ask("PATCH", `/${id}`, signal, {
        headers: {
          "content-type": OFFSET_CONTENT_TYPE,
          "upload-offset": String(offset),
          ...(await checksumOf(chunk)),
        },
        body: chunk,
        onProgress: (sent) => {
          report(job, offset + Math.min(sent, chunk.size));
          if (isLast && sent >= chunk.size) update(job, { status: "finishing" });
        },
      });
      const next = Number(response.header("upload-offset"));
      if (!Number.isSafeInteger(next) || next <= offset) throw new Passing("server");
      job.failures = 0;
      view = { ...view, offset: next };
    }
    report(job, size);
    update(job, { status: "finishing" });
    const last = await look(job, signal);
    if (last?.status !== "done") throw new Passing("server");
    return last;
  }

  // ---- The queue ----

  const delayOf = (failures: number) =>
    Math.min(30_000, 500 * 2 ** (failures - 1)) * (0.5 + random() / 2);
  const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const stop = () => {
        cancel();
        reject(signal.reason);
      };
      const cancel = schedule(() => {
        signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      signal.addEventListener("abort", stop, { once: true });
    });

  async function run(job: Job): Promise<void> {
    const stop = new AbortController();
    job.run = stop;
    job.samples = [];
    update(job, { status: "sending", error: null });
    const before = job.view.sentBytes;
    try {
      const view = await deliver(job, stop.signal);
      forget(job);
      const result = view.result ?? null;
      update(job, {
        status: "done",
        sentBytes: job.view.size,
        progress: 1,
        bytesPerSecond: null,
        secondsLeft: null,
        result,
      });
      job.settle.resolve(result);
      if (options.keepDoneMs !== undefined)
        schedule(() => dismiss(job.view.id), options.keepDoneMs);
    } catch (error) {
      if (stop.signal.aborted) return;
      const quiet = { bytesPerSecond: null, secondsLeft: null };
      // It went a little further: this is a bad connection, not a server that refuses.
      if (job.view.sentBytes > before) job.failures = 0;
      const isOffline =
        error instanceof Passing && error.waitingFor === "connection" && !isOnline();
      // Kept above zero, so that the next try asks the server how far it got.
      job.failures = isOffline ? Math.max(1, job.failures) : job.failures + 1;
      if (error instanceof Passing && (isOffline || job.failures < attempts)) {
        update(job, { status: "waiting", waitingFor: error.waitingFor, ...quiet });
        job.cancelWait = schedule(
          () => {
            job.cancelWait = null;
            update(job, { status: "queued" });
            next();
          },
          isOffline ? OFFLINE_MS : (error.afterMs ?? delayOf(job.failures)),
        );
        return;
      }
      fail(job, error instanceof UploadFailure ? error : new UploadFailure("unavailable"));
    } finally {
      if (job.run === stop) job.run = null;
      next();
    }
  }

  function fail(job: Job, failure: UploadFailure): void {
    const { code, details } = failure;
    // A refusal leaves nothing on the server to continue from.
    if (code !== "unavailable") forget(job);
    update(job, {
      status: "failed",
      error: { code, details },
      bytesPerSecond: null,
      secondsLeft: null,
    });
    job.settle.reject(failure);
  }

  function next(): void {
    if (isClosed) return;
    let running = 0;
    for (const job of jobs.values()) if (ACTIVE.has(job.view.status)) running += 1;
    for (const job of jobs.values()) {
      if (running >= concurrency) return;
      if (job.view.status !== "queued" || job.run) continue;
      running += 1;
      void run(job);
    }
  }

  // ---- After a reload ----

  const MEMORY_KEY = "kit-upload:";
  function resumeKeyOf(input: NewClientUpload): string | null {
    const { file } = input;
    // Without a date two files could look the same.
    if (!storage || !file.lastModified) return null;
    const parts = [
      endpoint,
      options.resumeScope ?? null,
      input.kind,
      input.name ?? file.name,
      file.size,
      file.lastModified,
      input.input,
    ];
    return MEMORY_KEY + JSON.stringify(parts);
  }
  const stored = (key: string | null): string | null => {
    try {
      return key && storage ? storage.getItem(key) : null;
    } catch {
      return null;
    }
  };
  const remembered = (job: Job) => stored(job.resumeKey);
  function remember(job: Job): void {
    try {
      if (job.resumeKey && job.view.size > chunkBytes) storage?.setItem(job.resumeKey, job.view.id);
    } catch {
      // Full, or not allowed: this one only does not survive a reload.
    }
  }
  function forget(job: Job): void {
    try {
      if (job.resumeKey) storage?.removeItem(job.resumeKey);
    } catch {
      // Nothing to do.
    }
  }

  // ---- What a screen does ----

  function add(input: NewClientUpload): string {
    const { file, kind } = input;
    const name = input.name ?? file.name ?? "";
    const resumeKey = resumeKeyOf(input);
    const earlier = stored(resumeKey);
    const id = input.id ?? (earlier && !jobs.has(earlier) ? earlier : createId());
    // Already on its way: asking twice is asking once.
    const known = jobs.get(id);
    if (known && known.view.status !== "failed") return id;
    const job: Job = {
      view: {
        id,
        kind,
        name,
        size: file.size,
        type: file.type,
        input: input.input,
        status: "queued",
        waitingFor: null,
        sentBytes: 0,
        progress: 0,
        bytesPerSecond: null,
        secondsLeft: null,
        error: null,
        result: null,
      },
      file,
      resumeKey,
      run: null,
      cancelWait: null,
      failures: 0,
      restarts: 0,
      samples: [],
      settle: createDeferred(),
      held: holdFile(file),
    };
    known?.held.release();
    jobs.set(id, job);
    const policy = policies.get(kind);
    const refusal = policy && checkFile(policy, file);
    if (refusal) fail(job, new UploadFailure(refusal));
    return id;
  }

  const stopJob = (job: Job) => {
    job.run?.abort();
    job.run = null;
    job.cancelWait?.();
    job.cancelWait = null;
  };

  /** Tells the server to forget it. If it is never heard, what arrived expires by itself. */
  async function remove(id: string): Promise<void> {
    const { signal } = new AbortController();
    for (let failures = 1; failures <= 4; failures += 1) {
      try {
        await ask("DELETE", `/${id}`, signal);
        return;
      } catch (error) {
        // Not there, but the request that creates it may still be on its way: asked once more.
        const isGone = error instanceof UploadFailure;
        if (isGone && failures > 1) return;
      }
      await sleep(delayOf(failures), signal);
      // Added again meanwhile, with the same id.
      if (isClosed || jobs.has(id)) return;
    }
  }

  function leave(job: Job): void {
    const { id } = job.view;
    jobs.delete(id);
    departed.set(id, job.file);
    job.held.release(() => {
      if (departed.get(id) === job.file) departed.delete(id);
    });
  }

  function dismiss(id: string): void {
    const job = jobs.get(id);
    if (job?.view.status !== "done" && job?.view.status !== "failed") return;
    leave(job);
    publish();
  }

  function restart(id: string, from: readonly UploadStatus[]): void {
    const job = jobs.get(id);
    if (!job || !from.includes(job.view.status)) return;
    stopJob(job);
    if (job.view.status === "failed") job.settle = createDeferred();
    // Asks the server how far it got before sending anything.
    job.failures = 1;
    update(job, { status: "queued", error: null });
    next();
  }

  const wake = () => {
    for (const job of jobs.values())
      if (job.view.status === "waiting") restart(job.view.id, ["waiting"]);
  };
  const page = globalThis as {
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
  page.addEventListener?.("online", wake);

  return {
    add(uploads) {
      const list = Array.isArray(uploads) ? uploads : [uploads as NewClientUpload];
      const ids = list.map(add);
      publish();
      next();
      return ids;
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    finished<Result>(id: string) {
      const job = jobs.get(id);
      return (job?.settle.promise ??
        Promise.reject(new UploadFailure("not_found"))) as Promise<Result>;
    },
    fileOf: (id) => jobs.get(id)?.file ?? departed.get(id) ?? null,
    pause(id) {
      const job = jobs.get(id);
      if (!job || ["done", "failed", "finishing", "paused"].includes(job.view.status)) return;
      stopJob(job);
      update(job, { status: "paused", bytesPerSecond: null, secondsLeft: null });
      next();
    },
    resume: (id) => restart(id, ["paused"]),
    retry: (id) => restart(id, ["failed", "waiting"]),
    cancel(id) {
      const job = jobs.get(id);
      if (!job || job.view.status === "done") return;
      const mayExist = job.view.sentBytes > 0 || job.failures > 0 || job.run !== null;
      stopJob(job);
      forget(job);
      leave(job);
      job.settle.reject(new UploadFailure("cancelled"));
      publish();
      if (mayExist) void remove(id);
      next();
    },
    dismiss,
    wake,
    close() {
      isClosed = true;
      for (const job of jobs.values()) {
        stopJob(job);
        job.held.release();
        job.settle.reject(new UploadFailure("closed"));
      }
      page.removeEventListener?.("online", wake);
      listeners.clear();
    },
  };
}
