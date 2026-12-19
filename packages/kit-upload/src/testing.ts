// The rules every store must keep. Run them against a store of your own, and use the fakes in the tests of an application.
import { describe, expect, test } from "bun:test";
import { createFetchTransport, type Transport } from "./transport.ts";
import {
  type FileStore,
  type FileTarget,
  IncompleteFileError,
  type UploadRecord,
  type UploadStore,
} from "./types.ts";

const MIB = 1024 * 1024;

/** Bytes that differ along the file: a piece in the wrong place shows. */
export function patternedBytes(size: number, seed = 1): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  let state = seed >>> 0 || 1;
  for (let index = 0; index < size; index += 1) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    bytes[index] = state >>> 16;
  }
  return bytes;
}

async function* inPieces(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const contentOf = async (file: Blob | null) =>
  file === null ? null : digest(new Uint8Array(await file.arrayBuffer()));

/** `sizes` are the files it sends: the default covers small, uneven and larger than one part of S3. */
export function runFileStoreConformance(
  name: string,
  setup: () => Promise<FileStore>,
  options: { skip?: boolean; sizes?: readonly number[]; timeoutMs?: number } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  const sizes = options.sizes ?? [1, 70_001, 5 * MIB + 3, 17 * MIB + 11];
  const timeoutMs = options.timeoutMs ?? 60_000;
  suite(`file store conformance: ${name}`, () => {
    const start = async (store: FileStore, size: number | null): Promise<FileTarget> => {
      const fileId = crypto.randomUUID();
      return { fileId, size, handle: await store.begin({ fileId, size, isDirect: false }) };
    };

    test(
      "a file sent in uneven parts is the same file at the end",
      async () => {
        const store = await setup();
        for (const size of sizes) {
          const bytes = patternedBytes(size, size);
          const target = { ...(await start(store, size)), size };
          const third = Math.floor(size / 3);
          const cuts = [...new Set([0, third, third + 1, Math.floor(size * 0.8), size])].toSorted(
            (first, second) => first - second,
          );
          for (const [index, from] of cuts.entries()) {
            const to = cuts[index + 1];
            if (to === undefined) continue;
            const end = await store.append(
              target,
              from,
              inPieces(bytes.subarray(from, to), 65_537),
            );
            expect(end).toBe(to);
          }
          await store.finish(target);
          const file = await store.read(target.fileId);
          expect(file?.size).toBe(size);
          expect(await contentOf(file)).toBe(digest(bytes));
          const from = Math.floor(size / 2);
          const part = file?.slice(from, Math.min(size, from + 1_000)) ?? null;
          expect(await contentOf(part)).toBe(digest(bytes.subarray(from, from + 1_000)));
        }
      },
      timeoutMs,
    );

    test(
      "what came after the saved offset is written over, and nothing of it is left",
      async () => {
        const store = await setup();
        const size = 9 * MIB;
        const bytes = patternedBytes(size, 7);
        const target = { ...(await start(store, size)), size };
        const saved = 2 * MIB + 5;
        await store.append(target, 0, inPieces(bytes.subarray(0, saved), 100_000));
        // Another attempt that went further, and whose progress was never saved.
        await store.append(target, saved, inPieces(patternedBytes(size - saved - 9, 99), 300_000));
        await store.append(target, saved, inPieces(bytes.subarray(saved), 300_000));
        await store.finish(target);
        expect(await contentOf(await store.read(target.fileId))).toBe(digest(bytes));
      },
      timeoutMs,
    );

    test(
      "a file of unknown size, finishing twice, and a file that is not whole",
      async () => {
        const store = await setup();
        for (const size of [0, 10, 6 * MIB + 1, 16 * MIB]) {
          const bytes = patternedBytes(size, 3);
          const target = await start(store, null);
          expect(await store.append(target, 0, inPieces(bytes, 1_000_003))).toBe(size);
          await store.finish({ ...target, size });
          await store.finish({ ...target, size });
          expect(await contentOf(await store.read(target.fileId))).toBe(digest(bytes));
        }
        const short = { ...(await start(store, 100)), size: 100 };
        await store.append(short, 0, inPieces(patternedBytes(40), 40));
        await expect(store.finish(short)).rejects.toThrow(IncompleteFileError);
        await expect(store.append(short, 60, inPieces(patternedBytes(40), 40))).rejects.toThrow(
          IncompleteFileError,
        );
      },
      timeoutMs,
    );

    test(
      "what is thrown away or removed is gone, twice is not an error, and an id is never a path",
      async () => {
        const store = await setup();
        const target = { ...(await start(store, 10)), size: 10 };
        await store.append(target, 0, inPieces(patternedBytes(4), 4));
        await store.discard(target);
        await store.discard(target);
        const whole = { ...(await start(store, 4)), size: 4 };
        await store.append(whole, 0, inPieces(patternedBytes(4), 4));
        // Nothing more to write: the end is where it already was.
        expect(await store.append(whole, 4, inPieces(new Uint8Array(), 1))).toBe(4);
        await store.finish(whole);
        await store.discard(whole);
        expect((await store.read(whole.fileId))?.size).toBe(4);
        await expect(store.finish(target)).rejects.toThrow(IncompleteFileError);
        const fileId = crypto.randomUUID();
        await store.put(fileId, patternedBytes(5));
        await store.put(`${fileId}.preview`, patternedBytes(6));
        await store.remove(fileId);
        await store.remove(fileId);
        expect(await store.read(fileId)).toBeNull();
        expect((await store.read(`${fileId}.preview`))?.size).toBe(6);
        for (const id of ["../../etc/passwd", "..", `${fileId}/../x`, fileId.toUpperCase()])
          await expect((async () => store.read(id))()).rejects.toThrow(RangeError);
      },
      timeoutMs,
    );
  });
}

const recordOf = (changes: Partial<UploadRecord> = {}): UploadRecord => ({
  id: crypto.randomUUID(),
  kind: "note.file",
  ownerId: "person-1",
  fileId: crypto.randomUUID(),
  name: "Report (final).pdf",
  input: { noteId: "7", tags: ["a", null] },
  size: 100,
  offset: 0,
  handle: null,
  isDirect: false,
  metadata: "kind bm90ZS5maWxl",
  status: "receiving",
  result: null,
  expiresAt: new Date("2030-01-02T00:00:00.000Z"),
  ...changes,
});

export function runUploadStoreConformance(
  name: string,
  setup: () => Promise<UploadStore>,
  options: { skip?: boolean } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  const now = new Date("2030-01-01T00:00:00.000Z");
  const later = (ms: number) => new Date(now.getTime() + ms);
  const token = () => crypto.randomUUID();
  const at = (offset: number, ms: number) => ({
    offset,
    leaseUntil: later(ms),
    expiresAt: later(90_000),
  });

  suite(`upload store conformance: ${name}`, () => {
    test("keeps what it is given, and an id only once", async () => {
      const store = await setup();
      const record = recordOf();
      const created = await Promise.all([1, 2, 3].map(() => store.create(record)));
      expect(created.filter(Boolean)).toHaveLength(1);
      expect(await store.find(record.id)).toEqual(record);
      for (const input of [null, "text", 5, ["x"]]) {
        const other = recordOf({ input });
        await store.create(other);
        expect((await store.find(other.id))?.input).toEqual(input);
      }
      expect(await store.find(token())).toBeNull();
    });

    test("one writer at a time, until it lets go or its time is over", async () => {
      const store = await setup();
      const record = recordOf();
      await store.create(record);
      const tokens = Array.from({ length: 8 }, token);
      const claims = await Promise.all(
        tokens.map((one) => store.claim(record.id, one, now, later(1_000))),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      const first = tokens[claims.findIndex(Boolean)] as string;
      expect(await store.advance(record.id, first, at(40, 2_000))).toBe(true);
      // A renewal that was late does not undo it.
      expect(await store.advance(record.id, first, at(10, 2_000))).toBe(true);
      const second = token();
      expect(await store.claim(record.id, second, later(1_500), later(9_000))).toBeNull();
      const taken = await store.claim(record.id, second, later(2_000), later(9_000));
      expect(taken).toMatchObject({ offset: 40, expiresAt: later(90_000) });
      // The one that lost it changes nothing any more.
      expect(await store.advance(record.id, first, at(90, 9_000))).toBe(false);
      expect(await store.finish(record.id, first, "late", later(9_000))).toBe(false);
      expect(await store.remove(record.id, first)).toBe(false);
      await store.release(record.id, first);
      expect(await store.claim(record.id, token(), later(2_500), later(9_000))).toBeNull();
      await store.release(record.id, second);
      expect((await store.claim(record.id, token(), later(2_500), later(9_000)))?.offset).toBe(40);
    });

    test("a finished one keeps its answer, is not written again, and no longer counts", async () => {
      const store = await setup();
      const [one, other] = [recordOf(), recordOf({ size: 50 })];
      await store.create(one);
      await store.create(other);
      await store.create(recordOf({ ownerId: "person-2" }));
      await store.create(recordOf({ expiresAt: now }));
      expect(await store.usage("person-1", now)).toEqual({ count: 2, bytes: 150 });
      const holder = token();
      await store.claim(one.id, holder, now, later(1_000));
      const result = { row: { id: "r1" }, list: [] };
      expect(await store.finish(one.id, holder, result, later(5_000))).toBe(true);
      expect(await store.find(one.id)).toMatchObject({ status: "done", offset: 100, result });
      expect(await store.claim(one.id, token(), later(9_000), later(10_000))).toBeNull();
      expect(await store.usage("person-1", now)).toEqual({ count: 1, bytes: 50 });
      expect(await store.usage("nobody", now)).toEqual({ count: 0, bytes: 0 });
    });

    test("what is past its time is found, except what somebody holds", async () => {
      const store = await setup();
      const [old, held, fresh] = [
        recordOf({ expiresAt: later(-1) }),
        recordOf({ expiresAt: later(-1) }),
        recordOf({ expiresAt: later(1) }),
      ];
      for (const record of [old, held, fresh]) await store.create(record);
      await store.claim(held.id, token(), now, later(1_000));
      expect((await store.expired(now, 10)).map((record) => record.id)).toEqual([old.id]);
      expect(await store.remove(old.id)).toBe(true);
      expect(await store.remove(old.id)).toBe(false);
      expect(await store.expired(now, 10)).toEqual([]);
    });
  });
}

/**
 * A transport over your own handler, without a network, that can fail the way networks do. `fail` is asked before each request, with
 * its number: `"before"` never arrives, `"after"` arrives and the answer is lost, `"middle"` breaks with half of the body sent.
 */
export function createTestTransport(
  handle: (request: Request) => Promise<Response | null>,
  fail: (request: {
    method: string;
    url: string;
    count: number;
  }) => "before" | "middle" | "after" | null = () => null,
): Transport & { requests: string[] } {
  const requests: string[] = [];
  const respond = async (request: Request) =>
    (await handle(request)) ?? new Response(null, { status: 404 });
  const send = createFetchTransport(async (url, init) => {
    const method = init.method ?? "GET";
    const address = new URL(url, "http://localhost").href;
    requests.push(method);
    const failure = fail({ method, url: address, count: requests.length });
    if (failure === "before") throw new TypeError("network");
    if (failure === "middle" && init.body instanceof Blob) {
      const half = new Uint8Array(await init.body.slice(0, init.body.size / 2).arrayBuffer());
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(half),
        pull: (controller) => controller.error(new TypeError("network")),
      });
      await respond(new Request(address, { ...init, body, signal: null }));
      throw new TypeError("network");
    }
    const response = await respond(new Request(address, init));
    if (failure === "after") throw new TypeError("network");
    return response;
  });
  return Object.assign(send, { requests });
}
