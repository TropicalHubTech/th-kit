// A TCP door between a recorded browser and its server.
//
// While a film is captured frame by frame, one second on screen takes several real seconds. A server that answers in 40 ms would
// look instant. The gate measures how long each answer really took and hands it to the browser that much later on the film's clock,
// so a live update is as fast in the film as it was in reality, never faster.
import { createConnection, createServer } from "node:net";
import { createServer as createTlsServer } from "node:tls";

/** Past this, a message pushed by the server was not caused by the last change: it is handed over as it comes. */
const LONGEST_CAUSE_MS = 2_000;
/** How long the film stands still for an answer, and how quiet the line must be to say it is all there. */
const LONGEST_HOLD_MS = 600;
const QUIET_MS = 40;
const WRITE = /^(POST|PUT|PATCH|DELETE) /;
/** A message over a socket ("is typing") is a change too, but never steals the push of a request made just before it. */
const REQUEST_LEAD_MS = 300;
/** The first byte of a WebSocket frame says what it carries: text or binary here, never a ping. */
const isMessage = (chunk) => [1, 2].includes(chunk[0] & 0x0f);

/**
 * One clock for every window of the film. `film` is null until recording starts: until then the gates let everything through.
 * `write` is the last thing sent that changed something, in any window: what the server pushes next came from it.
 */
export function createFilmClock() {
  return { film: null, write: null, open: new Set(), lastBytesAt: 0 };
}

/**
 * Stands still until what was asked is answered. The film's clock does not move, so this costs only our time; and with the browsers
 * idle, the time the server took is its own and not the one of a machine busy drawing.
 */
export async function holdForAnswers(clock) {
  const startedAt = performance.now();
  while (performance.now() - startedAt < LONGEST_HOLD_MS) {
    const isQuiet = performance.now() - clock.lastBytesAt > QUIET_MS;
    if (isQuiet && clock.open.size === 0) return;
    await new Promise((done) => setTimeout(done, 2));
  }
}

/** `tls` ({ key, cert }) is for an app that only lives at an https address: the door speaks it, the server behind does not need to. */
export async function openGate({ target, clock, tls }) {
  const lines = new Set();
  const delays = [];
  const answer = (browser) => {
    const upstream = createConnection(target);
    const line = { queue: [], browser, isSocket: false, sent: null, lastDue: 0 };
    lines.add(line);
    browser.setNoDelay(true);
    upstream.setNoDelay(true);
    browser.on("data", (chunk) => {
      const text = chunk.toString("latin1");
      if (!line.sent && /\r\nupgrade: *websocket/i.test(text)) line.isSocket = true;
      const sent = { wall: performance.now(), film: clock.film };
      line.sent = sent;
      clock.lastBytesAt = sent.wall;
      if (!line.isSocket) clock.open.add(line);
      const isLate = !clock.write || sent.wall - clock.write.wall > REQUEST_LEAD_MS;
      if (line.isSocket ? isMessage(chunk) && isLate : WRITE.test(text)) clock.write = sent;
      upstream.write(chunk);
    });
    upstream.on("data", (chunk) => {
      const now = performance.now();
      clock.lastBytesAt = now;
      clock.open.delete(line);
      if (clock.film === null) return void browser.write(chunk);
      // An answer belongs to its request; a push over a socket belongs to the change that made it, in whatever window it was.
      const cause = line.isSocket ? clock.write : line.sent;
      const took = cause && cause.film !== null ? now - cause.wall : Number.POSITIVE_INFINITY;
      const isKnown = took <= LONGEST_CAUSE_MS;
      const due = Math.max(isKnown ? cause.film + took : clock.film, line.lastDue);
      if (isKnown) delays.push({ took: Math.round(took * 10) / 10, due: Math.round(due), isPush: line.isSocket });
      line.lastDue = due;
      line.queue.push({ due, chunk });
    });
    const close = () => {
      lines.delete(line);
      clock.open.delete(line);
      browser.destroy();
      upstream.destroy();
    };
    for (const end of [browser, upstream]) end.on("close", close).on("error", close);
  };
  const server = tls ? createTlsServer(tls, answer).on("tlsClientError", () => {}) : createServer(answer);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    delays,
    /** Hands over what is due by this moment of the film. Says whether anything went. */
    release(film) {
      let hasReleased = false;
      for (const { queue, browser } of lines)
        while (queue.length > 0 && queue[0].due <= film) {
          browser.write(queue.shift().chunk);
          hasReleased = true;
        }
      return hasReleased;
    },
    close() {
      for (const { browser } of lines) browser.destroy();
      server.close();
    },
  };
}
