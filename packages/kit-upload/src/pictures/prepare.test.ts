// The one call of a request handler: what it refuses before opening anything, how many it lets wait, and who gives up.
import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import {
  ImageTooLargeError,
  originalOf,
  PictureQueueFullError,
  preparePicture,
  reading,
  treatLogo,
  type Treatment,
  UnreadableImageError,
} from "./index.ts";

const flat = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#0a4a78" } });
const small = async () => new Uint8Array(await flat(40, 30).png().toBuffer());

/** A treatment that ends only when told to, and counts who reached it. */
function held() {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const treat: Treatment = async (bytes) => {
    calls += 1;
    await gate;
    return originalOf(bytes);
  };
  return { treat, release: () => release(), calls: () => calls };
}
const untouched: Treatment = () => Promise.reject(new Error("it should not have been opened"));

test("a picture comes back treated, with its original to treat again later", async () => {
  for (const format of ["png", "jpeg", "webp", "gif"] as const) {
    const sent = new Uint8Array(await flat(40, 30).toFormat(format).toBuffer());
    const { treated, original } = await preparePicture(sent, originalOf);
    expect(treated.contentType).toBe("image/webp");
    expect((await sharp(original).metadata()).format).toBe("webp");
  }
});

describe("what is refused before it is treated", () => {
  test("another kind of file, even one that could be drawn", async () => {
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    );
    for (const sent of [svg, new TextEncoder().encode("not a picture"), new Uint8Array()]) {
      const failure = await preparePicture(sent, untouched).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(UnreadableImageError);
      expect(failure).not.toBeInstanceOf(ImageTooLargeError);
    }
  });

  test("more pixels than the limit, told apart from a wrong type", async () => {
    const huge = new Uint8Array(await flat(5001, 5000).png().toBuffer());
    await expect(preparePicture(huge, untouched)).rejects.toBeInstanceOf(ImageTooLargeError);
    await expect(
      preparePicture(await small(), untouched, { maxPixels: 1000 }),
    ).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  test("a limit that is not a number of pixels is refused, not taken as no limit", async () => {
    for (const maxPixels of [0, -1, 1.5, Number.NaN]) {
      await expect(preparePicture(await small(), untouched, { maxPixels })).rejects.toBeInstanceOf(
        RangeError,
      );
      await expect(originalOf(await small(), { maxPixels })).rejects.toBeInstanceOf(RangeError);
    }
  });

  test("and a limit raised above the default reaches the treatment and the original", async () => {
    const huge = new Uint8Array(await flat(5001, 5000).png().toBuffer());
    const { treated } = await preparePicture(huge, treatLogo, { maxPixels: 26_000_000 });
    expect(treated.contentType).toBe("image/webp");
  });

  test("a damaged file, which only opening it shows, is still unreadable", async () => {
    const noisy = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: "#000",
        noise: { type: "gaussian", mean: 128, sigma: 60 },
      },
    })
      .jpeg()
      .toBuffer();
    await expect(
      preparePicture(noisy.subarray(0, noisy.length / 2), originalOf),
    ).rejects.toBeInstanceOf(UnreadableImageError);
  });
});

describe("the line", () => {
  test("has a limit, with an error of its own, and takes more once it moves", async () => {
    const sent = await small();
    const slow = held();
    const line = [1, 2].map(() => preparePicture(sent, slow.treat, { maxPending: 2 }));
    await expect(preparePicture(sent, untouched, { maxPending: 2 })).rejects.toBeInstanceOf(
      PictureQueueFullError,
    );
    slow.release();
    await Promise.all(line);
    await preparePicture(sent, originalOf, { maxPending: 1 });
    // A setting that could not be read, such as `Number(undefined)`, neither opens the line without end nor looks like a full one.
    await expect(
      preparePicture(sent, untouched, { maxPending: Number.NaN }),
    ).rejects.toBeInstanceOf(RangeError);
  });

  test("who gives up before the turn is answered at once, is never treated and leaves room", async () => {
    const sent = await small();
    const slow = held();
    const first = preparePicture(sent, slow.treat, { maxPending: 2 });
    // The first has its turn; the second is given a moment to join the line behind it.
    while (slow.calls() === 0) await Bun.sleep(1);
    const leaving = new AbortController();
    const second = preparePicture(sent, untouched, { maxPending: 2, signal: leaving.signal });
    await Bun.sleep(20);
    await expect(preparePicture(sent, untouched, { maxPending: 2 })).rejects.toBeInstanceOf(
      PictureQueueFullError,
    );
    leaving.abort();
    await expect(second).rejects.toBe(leaving.signal.reason);
    const third = preparePicture(sent, slow.treat, { maxPending: 2 });
    slow.release();
    await Promise.all([first, third]);
    expect(slow.calls()).toBe(2);
  });

  test("who gives up while other work holds the treatment is never treated", async () => {
    let release = () => {};
    // As `treatStored` or a direct `treatLogo` does: work that did not come through `preparePicture`.
    const other = reading(() => new Promise<void>((resolve) => (release = resolve)));
    const order: string[] = [];
    const leaving = new AbortController();
    const call = preparePicture(await small(), untouched, { signal: leaving.signal });
    const answer = call.catch((error: unknown) => {
      order.push("answered");
      return error;
    });
    await Bun.sleep(20);
    leaving.abort();
    await Bun.sleep(0);
    order.push("released");
    release();
    await other;
    expect(await answer).toBe(leaving.signal.reason);
    expect(order).toEqual(["answered", "released"]);
  });

  test("a treatment that reads twice at once does not wait for itself", async () => {
    const twice: Treatment = async (bytes) =>
      (await Promise.all([originalOf(bytes), originalOf(bytes)]))[0];
    const { treated } = await preparePicture(await small(), twice);
    expect(treated.contentType).toBe("image/webp");
  });

  test("a file is told the same thing beside others as on its own", async () => {
    const noisy = () =>
      sharp({
        create: {
          width: 200,
          height: 200,
          channels: 3,
          background: "#000",
          noise: { type: "gaussian", mean: 128, sigma: 60 },
        },
      });
    const damaged: Uint8Array[] = [];
    // Cut in the middle, which only opening shows, and cut inside the header.
    for (const format of ["png", "jpeg", "webp", "gif"] as const) {
      const whole = await noisy().toFormat(format).toBuffer();
      damaged.push(whole.subarray(0, whole.length / 2), whole.subarray(0, 40));
    }
    const told = (bytes: Uint8Array) =>
      preparePicture(bytes, treatLogo, { maxPending: 100 }).then(
        () => "treated",
        (error: Error) => `${error.name}: ${(error.cause as Error | undefined)?.message}`,
      );
    const alone: string[] = [];
    for (const bytes of damaged) alone.push(await told(bytes));
    for (let round = 0; round < 3; round += 1)
      expect(await Promise.all(damaged.map(told))).toEqual(alone);
  });

  test("who had already given up is not even looked at", async () => {
    const signal = AbortSignal.abort();
    await expect(preparePicture(new Uint8Array(), untouched, { signal })).rejects.toBe(
      signal.reason,
    );
  });

  test("one that fails does not hold the others", async () => {
    const sent = await small();
    const broken: Treatment = () => Promise.reject(new RangeError("Out of memory"));
    const [failed, fine] = await Promise.allSettled([
      preparePicture(sent, broken),
      preparePicture(sent, originalOf),
    ]);
    expect(failed).toMatchObject({ status: "rejected", reason: { name: "RangeError" } });
    expect(fine.status).toBe("fulfilled");
  });
});
