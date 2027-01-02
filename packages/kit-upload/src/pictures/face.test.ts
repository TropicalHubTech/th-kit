import { expect, spyOn, test } from "bun:test";

test("a cascade that could not be read is read again the next time", async () => {
  // A module of its own: another test may already have loaded the cascade.
  const own = "./face.ts?read-again";
  const { findFace } = (await import(own)) as typeof import("./face.ts");
  const read = spyOn(Bun, "file").mockImplementationOnce(
    () => ({ arrayBuffer: () => Promise.reject(new Error("too many open files")) }) as never,
  );
  const blank = new Uint8Array(64 * 64);
  try {
    await expect(findFace(blank, 64, 64)).rejects.toThrow("too many open files");
    await expect(findFace(blank, 64, 64)).resolves.toBeNull();
  } finally {
    read.mockRestore();
  }
});
