// Records real screens of a web app, one or several windows on one clock, plus every gesture made on them.
//
//   node record.mjs --scenario <file.mjs> --out <folder> [--mode stepped|live] [--fps 60] [--scale 3] [--crf 10] [--browser <path>]
//
// stepped (default): Chrome's clock only moves when a frame is asked for (virtual time and BeginFrame). No frame is ever dropped or
//   repeated by accident, whatever the machine is doing. Needs Linux and chrome-headless-shell. See `network-gate.mjs` for how the
//   speed of the network stays true.
// live: the CDP screencast in real time. Kept to compare, and for pages that cannot be stepped.
//
// A scenario is a module (see `scenario.example.mjs`) with `windows` and `run(film)`. The output is one `<window>.mp4` for each
// window and `timeline.json`: where the pointer was on every frame, each gesture, and the boxes the camera may aim at.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import { createRandom, reachMs, reachPath, typingDelays } from "./hand.mjs";
import { createFilmClock, holdForAnswers, openGate } from "./network-gate.mjs";

const { values: options } = parseArgs({
  options: {
    scenario: { type: "string" },
    out: { type: "string" },
    mode: { type: "string", default: "stepped" },
    fps: { type: "string", default: "60" },
    scale: { type: "string", default: "3" },
    crf: { type: "string", default: "10" },
    browser: { type: "string" },
  },
});
if (!options.scenario || !options.out) {
  console.error("usage: node record.mjs --scenario <file.mjs> --out <folder> [--mode stepped|live] [--fps 60] [--scale 3]");
  process.exit(1);
}
const fps = Number(options.fps);
const frameMs = 1000 / fps;
const isStepped = options.mode === "stepped";
const out = resolve(options.out);
await mkdir(out, { recursive: true });
const scenario = await import(pathToFileURL(resolve(options.scenario)).href);

const SHARED_FLAGS = [
  // The emulated scale of the page alone is not enough: the picture would still come at 1x, with no warning.
  `--force-device-scale-factor=${options.scale}`,
  "--font-render-hinting=none",
  "--disable-lcd-text",
  "--force-color-profile=srgb",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
];
// The page is painted whole before each frame is handed over, on the CPU: the software GPU leaves stale pixels between steps.
const STEPPED_FLAGS = [
  "--deterministic-mode",
  "--enable-begin-frame-control",
  "--disable-new-content-rendering-timeout",
  "--run-all-compositor-stages-before-draw",
  "--disable-threaded-animation",
  "--disable-threaded-scrolling",
  "--disable-checker-imaging",
  "--disable-image-animation-resync",
  "--enable-surface-synchronization",
  "--disable-gpu",
];
/** For a scene where time is seen passing: the clock the page reads runs ahead by `offset`, and its short waits are cut to match. */
const BENDABLE_CLOCK = () => {
  const bend = { offset: 0, rate: 1 };
  window.__bend = bend;
  const RealDate = Date;
  const now = () => RealDate.now() + bend.offset;
  window.Date = new Proxy(RealDate, {
    construct: (target, given, self) => Reflect.construct(target, given.length === 0 ? [now()] : given, self),
    apply: () => new RealDate(now()).toString(),
    get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
  });
  const wait = window.setTimeout.bind(window);
  // Only the ones of a second or less, as a clock that turns: whatever listens to the server keeps the real time.
  // The tick of a clock that was already waiting when the pace changes comes sooner too: it is counted down in small steps.
  const cancel = window.clearTimeout.bind(window);
  const ticking = new Map();
  window.setTimeout = (action, ms = 0, ...rest) => {
    if (!(ms > 200 && ms <= 1_010)) return wait(action, ms, ...rest);
    let left = ms;
    const step = () => {
      left -= 15 * bend.rate;
      if (left > 0) return ticking.set(id, wait(step, 15));
      ticking.delete(id);
      action(...rest);
    };
    const id = wait(step, 15);
    ticking.set(id, id);
    return id;
  };
  window.clearTimeout = (id) => {
    cancel(ticking.get(id) ?? id);
    ticking.delete(id);
  };
};
/** `laterSeconds` of the scenario: the page lives that much later from its first load, as a server and a database that were moved too. */
const LATER_CLOCK = (later) => {
  const RealDate = Date;
  const now = () => RealDate.now() + later;
  window.Date = new Proxy(RealDate, {
    construct: (target, given, self) => Reflect.construct(target, given.length === 0 ? [now()] : given, self),
    apply: () => new RealDate(now()).toString(),
    get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
  });
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const round = (value) => Math.round(value * 100) / 100;

/** Encodes the frames as they come: nothing raw is ever written to the disk. */
function openEncoder(file, format) {
  const encoder = spawn(
    "ffmpeg",
    [
      ...["-y", "-loglevel", "error", "-threads", "2", "-f", "image2pipe", "-framerate", String(fps), "-c:v", format, "-i", "-"],
      ...["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast"],
      // At 4x a frame is 22 MB: the usual queue of frames and threads would hold almost 4 GB for each window.
      ...["-threads", "3", "-rc-lookahead", "8"],
      // A key frame every quarter of a second: the composition seeks this file.
      ...["-crf", options.crf, "-g", String(Math.round(fps / 4)), "-bf", "0"],
      ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", file],
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  return {
    async write(frame) {
      if (!encoder.stdin.write(frame)) await once(encoder.stdin, "drain");
    },
    async close() {
      encoder.stdin.end();
      const [code] = await once(encoder, "close");
      if (code !== 0) throw new Error(`ffmpeg failed on ${file}`);
    },
  };
}

const clock = createFilmClock();

async function openWindow(name, setup) {
  const address = new URL(setup.url);
  const port = Number(address.port || (address.protocol === "https:" ? 443 : 80));
  // `app` ({ host, port, tls }) of the scenario: where the server really listens, when it is not at the address of the page.
  const { tls, ...target } = { host: "127.0.0.1", port, ...scenario.app };
  const gate = await openGate({ target, clock, tls });
  const browser = await chromium.launch({
    ...(options.browser && { executablePath: options.browser }),
    args: [
      ...SHARED_FLAGS,
      ...(isStepped ? STEPPED_FLAGS : []),
      // The page still sees its own address; only the bytes go through the gate.
      `--host-resolver-rules=MAP ${address.hostname}:${port} 127.0.0.1:${gate.port}`,
    ],
  });
  const context = await browser.newContext({
    baseURL: address.origin,
    ignoreHTTPSErrors: Boolean(tls),
    viewport: setup.viewport,
    deviceScaleFactor: Number(options.scale),
    locale: setup.locale ?? "pt-BR",
    timezoneId: setup.timezone ?? "America/Sao_Paulo",
    colorScheme: setup.colorScheme ?? "light",
  });
  await setup.signIn?.(context);
  if (scenario.laterSeconds) await context.addInitScript(LATER_CLOCK, scenario.laterSeconds * 1000);
  if (setup.hasBendableClock) await context.addInitScript(BENDABLE_CLOCK);
  await setup.prepare?.(context);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const self = {
    ...{ name, setup, page, cdp, gate, browser },
    pointer: { x: setup.pointer?.x ?? -40, y: setup.pointer?.y ?? setup.viewport.height + 40, isDown: false },
    samples: [],
    encoder: openEncoder(`${out}/${name}.mp4`, isStepped ? "png" : "mjpeg"),
    frame: null,
    /** The frames whose picture differs from the one before: a moving screen with holes here is losing frames. */
    drawn: [],
    ticks: 1_000,
    isPumping: isStepped,
  };
  // Until the film starts the page lives in real time, and somebody has to ask for its frames.
  if (isStepped) {
    await cdp.send("HeadlessExperimental.enable");
    self.pump = (async () => {
      while (self.isPumping) {
        self.ticks += 16;
        await cdp.send("HeadlessExperimental.beginFrame", { frameTimeTicks: self.ticks, interval: 16 }).catch(() => {});
        await pause(12);
      }
    })();
  }
  await page.goto(setup.url);
  await setup.ready?.(page);
  await page.evaluate(() => document.fonts.ready.then(() => null));
  return self;
}

const windows = Object.fromEntries(
  await Promise.all(
    Object.entries(scenario.windows).map(async ([name, setup]) => [name, await openWindow(name, setup)]),
  ),
);
const all = Object.values(windows);

// The clock stops here. From now on a page moves one frame at a time.
const began = Date.now();
// A page that shows a clock kept by the server: the film starts this much ahead, and `film.meet()` waits for the real time to catch up.
const aheadMs = (scenario.aheadSeconds ?? 0) * 1000;
if (isStepped)
  for (const self of all) {
    self.isPumping = false;
    await self.pump;
    const { virtualTimeTicksBase } = await self.cdp.send("Emulation.setVirtualTimePolicy", {
      policy: "pause",
      ...(aheadMs && { initialVirtualTime: (began + aheadMs) / 1000 }),
    });
    self.ticksBase = Math.max(virtualTimeTicksBase, self.ticks + frameMs);
  }
else
  for (const self of all) {
    self.stamps = [];
    self.cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      void self.cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      self.stamps.push({ at: metadata.timestamp * 1000, data });
    });
    const { width, height } = self.setup.viewport;
    const scale = Number(options.scale);
    await self.cdp.send("Page.startScreencast", {
      ...{ format: "jpeg", quality: 95, maxWidth: width * scale, maxHeight: height * scale },
    });
  }

let frameIndex = 0;
const filmMs = () => frameIndex * frameMs;
if (isStepped) clock.film = 0;

/** What the pointer looks like there: the composition draws the same one. */
const shapeUnder = ({ page, pointer }) =>
  page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return element ? getComputedStyle(element).cursor : "default";
  }, pointer);

async function stepWindow(self) {
  const { cdp, gate, encoder } = self;
  if (self.rate) {
    const expression = `__bend.rate = ${self.rate}; __bend.offset += ${frameMs * (self.rate - 1)}`;
    void cdp.send("Runtime.evaluate", { expression }).catch(() => {});
    if (self.rate === 1) self.rate = null;
  }
  if (gate.release(filmMs())) await pause(6);
  const isOver = new Promise((done) => cdp.once("Emulation.virtualTimeBudgetExpired", done));
  await cdp.send("Emulation.setVirtualTimePolicy", { policy: "advance", budget: frameMs });
  await isOver;
  const { screenshotData } = await cdp.send("HeadlessExperimental.beginFrame", {
    frameTimeTicks: self.ticksBase + (frameIndex + 1) * frameMs,
    interval: frameMs,
    screenshot: { format: "png", optimizeForSpeed: true },
  });
  // Nothing changed on the page: Chrome sends no picture, and the last one is still true.
  if (screenshotData) {
    const picture = Buffer.from(screenshotData, "base64");
    if (!self.frame?.equals(picture)) self.drawn.push(frameIndex);
    self.frame = picture;
  }
  if (self.frame) await encoder.write(self.frame);
}

const liveStart = performance.now();
async function step() {
  const startedAt = performance.now();
  for (const self of all) {
    const { x, y, isDown } = self.pointer;
    const { width, height } = self.setup.viewport;
    const isInside = x >= 0 && y >= 0 && x < width && y < height;
    self.samples.push([round(x), round(y), isDown ? 1 : 0, self.carried ? "files" : isInside && isStepped ? await shapeUnder(self) : "default"]);
  }
  if (isStepped) {
    await Promise.all(all.map(stepWindow));
    if (clock.lastBytesAt > startedAt) await holdForAnswers(clock);
  }
  frameIndex += 1;
  if (isStepped) clock.film = filmMs();
  // Never ahead of real time, so a slow answer is still slow.
  const rest = isStepped ? frameMs - (performance.now() - startedAt) : liveStart + frameIndex * frameMs - performance.now();
  if (rest > 0) await pause(rest);
}

// Several tracks (one hand in each window, say) share the frames: the film moves on when every one of them is waiting for it.
let running = 0;
let waiting = [];
const nextFrame = () => new Promise((done) => waiting.push(done));

const log = [];
const boxOf = async (self, target) => {
  const locator = typeof target === "string" ? self.page.locator(target) : target(self.page);
  // Waited for on the film's clock: a stopped page would never show what is still on its way.
  const limit = filmMs() + 3_000;
  while ((await locator.count()) === 0) {
    if (filmMs() > limit) throw new Error(`${self.name}: ${locator} is not on the page`);
    await nextFrame();
  }
  const box = await locator.first().evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
  return Object.fromEntries(Object.entries(box).map(([key, value]) => [key, round(value)]));
};

/** One hand on one window. A target is a selector or `(page) => locator`; `at` says where in it, from 0 to 1. */
function handOn(name) {
  const self = windows[name];
  const { pointer, cdp } = self;
  const random = createRandom(name.length * 97 + 7);
  const note = (kind, extra = {}) => log.push({ t: round(filmMs() / 1000), window: name, kind, ...extra });
  const mouse = (type, extra = {}) => {
    // Not awaited: Chrome only answers once the next frame is drawn.
    void cdp
      .send("Input.dispatchMouseEvent", { type, x: pointer.x, y: pointer.y, pointerType: "mouse", ...extra })
      .catch(() => {});
  };
  const hand = {
    async moveTo(target, { at = { x: 0.5, y: 0.5 }, ms, bend } = {}) {
      const isPoint = typeof target === "object";
      const box = isPoint ? { ...target, width: 0, height: 0 } : await boxOf(self, target);
      const goal = isPoint ? target : { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
      const distance = Math.hypot(goal.x - pointer.x, goal.y - pointer.y);
      const frames = Math.max(1, Math.round((ms ?? reachMs(distance, Math.min(box.width, box.height) || 40)) / frameMs));
      note("move", { box, to: { x: round(goal.x), y: round(goal.y) }, ms: round(frames * frameMs) });
      for (const point of reachPath({ ...pointer }, goal, frames, bend)) {
        Object.assign(pointer, point);
        mouse("mouseMoved", pointer.isDown ? { button: "left", buttons: 1 } : {});
        await nextFrame();
      }
    },
    /** Files from outside the browser, carried in and let go on a target. */
    async dropFiles(files, target, { at = { x: 0.5, y: 0.5 }, ms = 900, restMs = 350 } = {}) {
      const box = await boxOf(self, target);
      const goal = { x: box.x + box.width * at.x, y: box.y + box.height * at.y };
      const data = { items: [], files, dragOperationsMask: 1 };
      const drag = (type) => void cdp.send("Input.dispatchDragEvent", { type, x: pointer.x, y: pointer.y, data }).catch(() => {});
      const { width, height } = self.setup.viewport;
      let isIn = false;
      self.carried = files.length;
      const over = () => {
        if (pointer.x < 0 || pointer.y < 0 || pointer.x >= width || pointer.y >= height) return;
        drag(isIn ? "dragOver" : "dragEnter");
        isIn = true;
      };
      note("carry", { count: files.length, to: goal });
      for (const point of reachPath({ ...pointer }, goal, Math.round(ms / frameMs))) {
        Object.assign(pointer, point);
        over();
        await nextFrame();
      }
      for (let left = Math.round(restMs / frameMs); left > 0; left--) {
        over();
        await nextFrame();
      }
      drag("drop");
      self.carried = 0;
      note("drop", { x: round(pointer.x), y: round(pointer.y) });
      await nextFrame();
      mouse("mouseMoved");
    },
    /** How fast the clock of this page runs, from now on. Needs `hasBendableClock` in the window. */
    hurry(rate) {
      self.rate = rate;
    },
    async press() {
      note("down", { x: round(pointer.x), y: round(pointer.y) });
      pointer.isDown = true;
      mouse("mousePressed", { button: "left", buttons: 1, clickCount: 1 });
      await nextFrame();
    },
    async release() {
      note("up", { x: round(pointer.x), y: round(pointer.y) });
      pointer.isDown = false;
      mouse("mouseReleased", { button: "left", buttons: 0, clickCount: 1 });
      await nextFrame();
    },
    async click(target, { holdMs = 70, ...how } = {}) {
      if (target) await hand.moveTo(target, how);
      await hand.press();
      await film.wait(holdMs);
      await hand.release();
    },
    async drag(from, to, { ms = 800, at, toAt, gripMs = 110, restMs = 90 } = {}) {
      await hand.moveTo(from, { at });
      await hand.press();
      await film.wait(gripMs);
      await hand.moveTo(to, { at: toAt, ms, bend: 0.1 });
      await film.wait(restMs);
      await hand.release();
    },
    async type(text, { mean } = {}) {
      note("type", { text });
      const delays = typingDelays(text, random, mean);
      for (const [index, character] of [...text].entries()) {
        await film.wait(delays[index]);
        note("key", { character });
        void cdp.send("Input.insertText", { text: character }).catch(() => {});
      }
      await nextFrame();
    },
    /** One key, alone or with others held: `key("k", { with: ["Control"] })`. */
    async key(key, { with: held = [] } = {}) {
      note("key", { key, held });
      const named = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37 };
      const isLetter = !(key in named);
      const code = named[key] ?? key.toUpperCase().charCodeAt(0);
      const modifiers = held.reduce((sum, one) => sum + { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[one], 0);
      const text = key === "Enter" ? "\r" : isLetter && !held.includes("Control") ? key : null;
      const event = { key, code: isLetter ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers };
      void cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(text && { text }) }).catch(() => {});
      await nextFrame();
      void cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }).catch(() => {});
    },
    /** The wheel under the pointer: `distance` px in `ms`, soft at both ends. */
    async wheel(distance, { ms = 900 } = {}) {
      note("wheel", { distance });
      const frames = Math.round(ms / frameMs);
      let done = 0;
      for (let frame = 1; frame <= frames; frame++) {
        const share = frame / frames;
        const goal = distance * (share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2);
        mouse("mouseWheel", { deltaX: 0, deltaY: goal - done });
        done = goal;
        await nextFrame();
      }
    },
    /** Holds the film until the screen says so, and writes down when. The wait is on screen, at its real length. */
    async see(what, test, argument, { withinMs = 8_000 } = {}) {
      const limit = filmMs() + withinMs;
      while (!(await self.page.evaluate(test, argument))) {
        if (filmMs() > limit) throw new Error(`${name}: "${what}" did not show within ${withinMs} ms of film`);
        await nextFrame();
      }
      note("seen", { what });
    },
    place: () => ({ x: pointer.x, y: pointer.y }),
    /** What the page answers now, without a wait. */
    ask: (test, argument) => self.page.evaluate(test, argument),
    /** Writes down where something is now, for the camera to aim at. */
    async frame(what, target) {
      note("box", { what, box: await boxOf(self, target) });
    },
  };
  return hand;
}

const film = {
  hand: handOn,
  mark: (what) => log.push({ t: round(filmMs() / 1000), kind: "mark", what }),
  now: () => filmMs() / 1000,
  /** One frame. */
  tick: nextFrame,
  /** At least this long, to the nearest frame. */
  async wait(ms) {
    for (let left = Math.round(ms / frameMs); left > 0; left--) await nextFrame();
  },
  /** Up to an instant of the film, in seconds: how a gesture is put on a beat. */
  async until(seconds) {
    if (filmMs() / 1000 > seconds + 0.02) console.warn(`late: ${round(filmMs() / 1000)} s, wanted ${seconds} s`);
    while (filmMs() / 1000 < seconds - 0.001) await nextFrame();
  },
  /** Stands still until the clock of the page and the one of the server say the same. Only with `aheadSeconds`. */
  async meet({ earlyMs = 0 } = {}) {
    await nextFrame();
    const left = began + aheadMs + filmMs() - Date.now();
    if (left < 0) throw new Error(`aheadSeconds is ${Math.ceil(-left / 1000)} s short`);
    await pause(Math.max(0, left - earlyMs));
  },
  /** The clock the gates and any other door of the scenario share. `clock.film` is in ms. */
  clock,
  /** Runs several at once, on the same frames. */
  async together(...tracks) {
    running += tracks.length - 1;
    await Promise.all(
      tracks.map(async (track) => {
        await track();
        running -= 1;
      }),
    );
    running += 1;
  },
};

running = 1;
let isOver = false;
let failure = null;
const performed = scenario.run(film).then(
  () => (isOver = true),
  (error) => {
    failure = error;
    isOver = true;
  },
);
while (!isOver) {
  if (waiting.length < running || waiting.length === 0) {
    await new Promise(setImmediate);
    continue;
  }
  await step();
  const ready = waiting;
  waiting = [];
  for (const done of ready) done();
  // Lets every track reach its next wait before it is counted.
  await new Promise(setImmediate);
}
await performed;
const wallMs = Date.now() - began;

for (const self of all) {
  if (!isStepped) {
    await self.cdp.send("Page.stopScreencast").catch(() => {});
    // The screencast comes when it can: each frame of the film takes the last picture there was.
    const [first] = self.stamps;
    let index = 0;
    for (let frame = 0; frame < frameIndex; frame++) {
      const before = index;
      while (self.stamps[index + 1] && self.stamps[index + 1].at - first.at <= frame * frameMs) index += 1;
      if (index > before) self.drawn.push(frame);
      await self.encoder.write(Buffer.from(self.stamps[index].data, "base64"));
    }
  }
  await self.encoder.close();
  await self.browser.close();
  self.gate.close();
}

const report = {
  ...{ mode: options.mode, fps, frames: frameIndex, seconds: round(filmMs() / 1000), scale: Number(options.scale) },
  wallSeconds: round(wallMs / 1000),
  windows: Object.fromEntries(
    all.map(({ name, setup, samples, drawn, gate }) => [
      name,
      {
        ...setup.viewport,
        file: `${name}.mp4`,
        // What each push from the server really took, from the change that caused it.
        pushes: gate.delays.filter(({ isPush }) => isPush),
        drawn,
        pointer: samples,
      },
    ]),
  ),
  log,
};
await writeFile(`${out}/timeline.json`, JSON.stringify(report));
console.log(
  `${options.mode}: ${frameIndex} frames, ${report.seconds} s of film in ${report.wallSeconds} s (${Math.round(wallMs / frameIndex)} ms a frame)`,
);
if (failure) throw failure;
process.exit(0);
