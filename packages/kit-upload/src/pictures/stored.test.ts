import { expect, test } from "bun:test";
import sharp from "sharp";
import { type PictureSource, type TreatedPicture, treatLogo, treatStored } from "./index.ts";

const picture = async (background: string) =>
  new Uint8Array(
    await sharp({ create: { width: 60, height: 40, channels: 3, background } })
      .png()
      .toBuffer(),
  );
const NOON = new Date("2026-01-01T12:00:00Z");

function storeOf(sources: Record<string, PictureSource>) {
  const written = new Map<string, TreatedPicture>();
  return {
    written,
    untreated: async () => Object.keys(sources),
    source: async (id: string) => sources[id] ?? null,
    async replace(id: string, made: TreatedPicture, storedAt: Date) {
      if (sources[id]?.storedAt !== storedAt) return false;
      written.set(id, made);
      return true;
    },
  };
}

test("stored pictures are treated from what was sent, and one that fails stays as it is without stopping the rest", async () => {
  const original = await picture("#0a4a78");
  const store = storeOf({
    damaged: { bytes: new Uint8Array([1, 2, 3]), isOriginal: false, storedAt: NOON },
    kept: { bytes: original, isOriginal: true, storedAt: NOON },
    raw: { bytes: original, isOriginal: false, storedAt: NOON },
  });
  const failed: string[] = [];
  const count = await treatStored(store, treatLogo, 2, {
    onFailed: (id) => failed.push(id),
    now: () => NOON,
  });
  expect(count).toBe(2);
  expect(failed).toEqual(["damaged"]);
  // Written again at each better treatment, an original would fade.
  expect(store.written.get("kept")?.original).toBe(original);
  expect(store.written.get("raw")?.original).not.toBe(original);
});

test("a stop leaves the rest for the next time, and a picture changed meanwhile is not counted", async () => {
  const bytes = await picture("#dc1428");
  const store = storeOf({
    one: { bytes, isOriginal: true, storedAt: NOON },
    two: { bytes, isOriginal: true, storedAt: NOON },
  });
  let asked = 0;
  const count = await treatStored({ ...store, replace: async () => false }, treatLogo, 2, {
    onFailed: () => {},
    now: () => NOON,
    isStopping: () => (asked += 1) > 1,
  });
  expect(count).toBe(0);
  expect(asked).toBe(2);
});
