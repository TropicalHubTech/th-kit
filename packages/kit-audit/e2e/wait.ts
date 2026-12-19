/** Waits until `read()` is above `minimum`: what a page sends while it closes arrives a moment later. */
export async function waitAbove(read: () => number, minimum: number, timeoutMs = 10_000) {
  const limit = Date.now() + timeoutMs;
  while (read() <= minimum) {
    if (Date.now() > limit) throw new Error(`still ${read()} after ${timeoutMs} ms`);
    await Bun.sleep(50);
  }
}
