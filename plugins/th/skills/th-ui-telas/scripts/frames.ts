#!/usr/bin/env bun
// Films a web animation frame by frame in headless Chrome and points at what deserves a human look.
// Usage: bun frames.ts <url> [--selector=<css>]... [--step=100] [--width=1440] [--height=900]
//   [--duration=<ms>] [--reduced-motion] [--mode=auto|seek|virtual] [--name-from=<css>] [--out=<dir>]

import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { inflateSync } from "node:zlib";

const CALL_TIMEOUT_MS = 30_000;
const DEFAULT_VIRTUAL_MS = 10_000;
const FROZEN_MS = 2_000;
const MAX_LOOP_MS = 60_000;
const MAX_FRAMES = 900;
const PIXEL_NOISE = 4;
// Rounding in SVG and subpixel positions can repaint a few edge pixels of an unchanged picture.
const SAME_PICTURE_MAGNITUDE = 0.5;
// Beyond this step the change between two frames says nothing about how smooth the motion is.
const COARSEST_STEP_FOR_CUTS_MS = 250;
const WATCH_MS = 1_500;
const SHEET_SIZE = 1_600;
const LABEL_HEIGHT = 36;
const CELL_GAP = 4;

type Mode = "auto" | "seek" | "virtual";

interface Options {
  url: string;
  selectors: string[];
  nameFrom: string | null;
  step: number;
  width: number;
  height: number;
  duration: number | null;
  reducedMotion: boolean;
  mode: Mode;
  out: string;
}

interface Target {
  selector: string | null;
  index: number;
  label: string;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  fitsViewport: boolean;
}

interface Raster {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

interface Difference {
  changed: number;
  magnitude: number;
  atEdge: boolean;
}

interface Part {
  id: number;
  name: string;
  rect: [number, number, number, number];
  visible: boolean;
  outside: boolean;
}

interface Frame {
  time: number;
  file: string;
  raster: Raster;
  parts: Part[];
}

type FlagType =
  | "frozen"
  | "no-motion"
  | "jump"
  | "seam"
  | "edge"
  | "outside-box"
  | "loop-mismatch"
  | "moves-under-reduced-motion"
  | "note";

interface Flag {
  type: FlagType;
  detail: string;
  frames: number[];
}

interface Capture {
  name: string;
  selector: string | null;
  index: number;
  mode: "seek" | "virtual" | "still";
  startMs: number;
  loopMs: number | null;
  frameCount: number;
  box: { width: number; height: number };
  folder: string;
  sheets: string[];
  flags: Flag[];
}

interface Timing {
  delay: number;
  duration: number;
  iterations: number;
  endDelay: number;
  alternate: boolean;
  offset: number;
}

interface TimelinePlan {
  start: number;
  length: number;
  loop: number | null;
  seamless: boolean;
  notes: string[];
}

// Chrome DevTools protocol

type EventListener = (method: string, params: any, sessionId: string | undefined) => void;

class Connection {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private listeners = new Set<EventListener>();

  private constructor(private socket: WebSocket) {
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id === undefined) {
        for (const listener of this.listeners) listener(message.method, message.params, message.sessionId);
        return;
      }
      const call = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message));
      else call?.resolve(message.result);
    };
  }

  static async open(endpoint: string): Promise<Connection> {
    const socket = new WebSocket(endpoint);
    await new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error(`Cannot reach Chrome at ${endpoint}`));
    });
    return new Connection(socket);
  }

  send<Result = any>(method: string, params: object = {}, sessionId?: string): Promise<Result> {
    const id = this.nextId++;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`${method} did not answer in ${CALL_TIMEOUT_MS} ms`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          done(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          fail(new Error(`${method}: ${error.message}`));
        },
      });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  subscribe(listener: EventListener): void {
    this.listeners.add(listener);
  }

  waitFor(method: string, sessionId: string): Promise<void> {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        fail(new Error(`${method} did not arrive in ${CALL_TIMEOUT_MS} ms`));
      }, CALL_TIMEOUT_MS);
      const listener: EventListener = (name, _params, session) => {
        if (name !== method || session !== sessionId) return;
        clearTimeout(timer);
        this.listeners.delete(listener);
        done();
      };
      this.listeners.add(listener);
    });
  }

  close(): void {
    this.socket.close();
  }
}

async function launchChrome(): Promise<{ endpoint: string; stop: () => Promise<void> }> {
  const binary =
    process.env["CHROME_PATH"] ??
    ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
      .map((name) => Bun.which(name))
      .find((path) => path !== null);
  if (!binary) throw new Error("Chrome not found. Install it or set CHROME_PATH.");

  const profile = mkdtempSync(join(tmpdir(), "frames-chrome-"));
  const browser = Bun.spawn(
    [
      binary,
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--mute-audio",
      "--force-device-scale-factor=1",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "about:blank",
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const stop = async () => {
    browser.kill();
    await browser.exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };

  const reader = browser.stderr.getReader();
  const decoder = new TextDecoder();
  let log = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    log += decoder.decode(value);
    const endpoint = /DevTools listening on (ws:\/\/\S+)/.exec(log)?.[1];
    if (endpoint) {
      // Chrome blocks when its stderr pipe fills up, so keep draining it.
      void (async () => {
        while (!(await reader.read()).done);
      })();
      return { endpoint, stop };
    }
  }
  await stop();
  throw new Error(`Chrome did not start:\n${log}`);
}

class Tab {
  private constructor(
    private connection: Connection,
    private targetId: string,
    private sessionId: string,
  ) {}

  static async open(
    connection: Connection,
    viewport: { width: number; height: number },
    consoleErrors: Set<string>,
  ): Promise<Tab> {
    const { targetId } = await connection.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await connection.send("Target.attachToTarget", { targetId, flatten: true });
    const tab = new Tab(connection, targetId, sessionId);
    connection.subscribe((method, params, session) => {
      if (session !== sessionId) return;
      if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails;
        consoleErrors.add(details.exception?.description ?? details.text);
      }
      if (method === "Runtime.consoleAPICalled" && params.type === "error") {
        consoleErrors.add(params.args.map((arg: any) => arg.value ?? arg.description ?? "").join(" "));
      }
      if (method === "Log.entryAdded" && params.entry.level === "error") {
        consoleErrors.add([params.entry.text, params.entry.url].filter(Boolean).join(" "));
      }
    });
    await tab.send("Page.enable");
    await tab.send("Runtime.enable");
    await tab.send("Log.enable");
    await tab.resize(viewport.width, viewport.height);
    return tab;
  }

  send<Result = any>(method: string, params: object = {}): Promise<Result> {
    return this.connection.send<Result>(method, params, this.sessionId);
  }

  resize(width: number, height: number): Promise<unknown> {
    return this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
  }

  async evaluate<Args extends unknown[], Result>(
    pageFunction: (...args: Args) => Result,
    ...args: Args
  ): Promise<Awaited<Result>> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", {
      expression: `(${pageFunction.toString()})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(`In page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    }
    return result.value;
  }

  async navigate(url: string): Promise<void> {
    const loaded = this.connection.waitFor("Page.loadEventFired", this.sessionId);
    const { errorText } = await this.send("Page.navigate", { url });
    if (errorText) throw new Error(`Cannot open ${url}: ${errorText}`);
    await loaded;
  }

  async load(url: string): Promise<void> {
    await this.navigate(url);
    await this.evaluate(async () => {
      await document.fonts.ready;
    });
    await Bun.sleep(400);
  }

  // Loads with the clock stopped, so that timers and frame callbacks start from the same instant every time.
  async loadWithVirtualTime(url: string): Promise<void> {
    // Frame callbacks become timers on a 60 fps grid, because rendered frames do not follow the virtual clock.
    // The grid is shifted by half a frame so that no callback lands on the edge between two captured steps.
    await this.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.requestAnimationFrame = (callback) => {
          const frame = 1000 / 60;
          const now = performance.now();
          const next = (Math.floor((now - frame / 2) / frame + 0.1) + 1.5) * frame;
          return setTimeout(() => callback(performance.now()), Math.round(next - now));
        };
        window.cancelAnimationFrame = (handle) => clearTimeout(handle);`,
    });
    await this.send("Emulation.setVirtualTimePolicy", { policy: "pause" });
    const loaded = this.connection.waitFor("Page.loadEventFired", this.sessionId);
    const { errorText } = await this.send("Page.navigate", { url });
    if (errorText) throw new Error(`Cannot open ${url}: ${errorText}`);
    await Promise.all([loaded, this.advance(500)]);
  }

  async advance(milliseconds: number): Promise<void> {
    const expired = this.connection.waitFor("Emulation.virtualTimeBudgetExpired", this.sessionId);
    await this.send("Emulation.setVirtualTimePolicy", {
      policy: "pauseIfNetworkFetchesPending",
      budget: milliseconds,
    });
    await expired;
  }

  async screenshot(box: Box): Promise<Buffer> {
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
      captureBeyondViewport: !box.fitsViewport,
    });
    return Buffer.from(data, "base64");
  }

  async close(): Promise<void> {
    await this.connection.send("Target.closeTarget", { targetId: this.targetId });
  }
}

// Functions below that run inside the page are serialised, so they cannot use anything from this file.

function listTargets(selectors: string[], nameFrom: string | null) {
  const matches = selectors.flatMap((selector) => [...document.querySelectorAll(selector)]);
  return selectors.flatMap((selector) =>
    [...document.querySelectorAll(selector)].map((element, index) => {
      let label = "";
      const others = matches.filter((other) => !element.contains(other));
      let node: Element | null = nameFrom ? element : null;
      // Climb only while the ancestor still belongs to this object alone.
      while (node && !others.some((other) => node!.contains(other))) {
        const found: Element | null = node.matches(nameFrom!) ? node : node.querySelector(nameFrom!);
        label = found?.textContent?.trim() ?? "";
        if (label) break;
        node = node.parentElement;
      }
      label ||= element.id || element.getAttribute("data-testid") || element.getAttribute("aria-label") || "";
      return { selector, index, label };
    }),
  );
}

function locate(selector: string | null, index: number) {
  const element = selector ? document.querySelectorAll(selector)[index] : null;
  if (selector && !element) throw new Error(`"${selector}" number ${index + 1} is not on the page`);
  element?.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const rect = element
    ? element.getBoundingClientRect()
    : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const x = Math.floor(rect.left + scrollX);
  const y = Math.floor(rect.top + scrollY);
  return {
    x,
    y,
    width: Math.ceil(rect.right + scrollX) - x,
    height: Math.ceil(rect.bottom + scrollY) - y,
    fitsViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
  };
}

// Stops every animation of the page and describes the ones inside the target.
async function freeze(selector: string | null, index: number) {
  const root = selector ? document.querySelectorAll(selector)[index]! : document.documentElement;
  const endsAt = (animation: Animation) => Number(animation.effect?.getComputedTiming().endTime ?? 0);
  const entering = document
    .getAnimations()
    .filter((animation) => animation.playState === "running" && Number.isFinite(endsAt(animation)));
  await Promise.race([
    Promise.allSettled(entering.map((animation) => animation.finished)),
    new Promise((done) => setTimeout(done, 3000)),
  ]);

  const all = root.getAnimations({ subtree: true });
  const animations = all.filter((animation) => animation.timeline instanceof DocumentTimeline);
  const finished = new Set(animations.filter((animation) => animation.playState === "finished"));
  for (const animation of document.getAnimations()) {
    if (animation.playState !== "finished") animation.pause();
  }
  const svgs = [...document.querySelectorAll("svg")];
  for (const svg of svgs) svg.pauseAnimations();
  // A pause only takes effect on a later frame; a picture taken before that can still move.
  await Promise.all(document.getAnimations().map((animation) => animation.ready));
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

  const now = Number(document.timeline.currentTime);
  const births = animations.map((animation) =>
    finished.has(animation) ? null : now - Number(animation.currentTime ?? 0),
  );
  const earliest = Math.min(...births.filter((birth) => birth !== null));
  const offsets = births.map((birth) => (birth === null || birth - earliest < 100 ? 0 : birth - earliest));

  const timings = animations.map((animation, position) => {
    const timing = animation.effect!.getComputedTiming();
    return {
      delay: Number(timing.delay ?? 0),
      duration: Number(timing.duration ?? 0),
      iterations: timing.iterations === Infinity ? -1 : Number(timing.iterations ?? 1),
      endDelay: Number(timing.endDelay ?? 0),
      alternate: String(timing.direction).startsWith("alternate"),
      offset: offsets[position]!,
    };
  });

  const clock = (value: string | null) => {
    const match = /^\s*([\d.]+)\s*(h|min|s|ms)?\s*$/.exec(value ?? "");
    if (!match) return 0;
    return Number(match[1]) * { h: 3_600_000, min: 60_000, s: 1000, ms: 1 }[(match[2] ?? "s") as "s"];
  };
  const smil = [...root.querySelectorAll("animate, animateTransform, animateMotion, set")].filter(
    (node) => clock(node.getAttribute("dur")) > 0,
  );
  for (const node of smil) {
    const endless =
      node.getAttribute("repeatCount") === "indefinite" || node.getAttribute("repeatDur") === "indefinite";
    timings.push({
      delay: clock(node.getAttribute("begin")),
      duration: clock(node.getAttribute("dur")),
      iterations: endless ? -1 : Number(node.getAttribute("repeatCount") ?? 1),
      endDelay: 0,
      alternate: false,
      offset: 0,
    });
  }

  const store = window as unknown as { framesStore: unknown };
  store.framesStore = { animations: animations.map((animation, position) => [animation, offsets[position]]), svgs };
  return { timings, scrollDriven: all.length - animations.length };
}

async function seek(time: number) {
  const { animations, svgs } = (window as unknown as {
    framesStore: { animations: [Animation, number][]; svgs: SVGSVGElement[] };
  }).framesStore;
  for (const [animation, offset] of animations) animation.currentTime = time - offset;
  for (const svg of svgs) svg.setCurrentTime(time / 1000);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
}

// With the clock virtual, CSS and SVG animations still follow rendered frames, so they are driven here.
function driveVirtual() {
  const store = window as unknown as { framesClock?: { start: number; births: WeakMap<Animation, number> } };
  const now = performance.now();
  store.framesClock ??= { start: now, births: new WeakMap() };
  const { start, births } = store.framesClock;
  for (const animation of document.getAnimations()) {
    if (!(animation.timeline instanceof DocumentTimeline)) continue;
    if (!births.has(animation)) {
      births.set(animation, now);
      animation.pause();
    }
    // Rounded, so that two instants one loop apart render the very same picture.
    const elapsed = Math.round(now - births.get(animation)!);
    const end = Number(animation.effect?.getComputedTiming().endTime ?? Infinity);
    if (elapsed < end) animation.currentTime = elapsed;
    else if (animation.playState !== "finished") animation.finish();
  }
  for (const svg of document.querySelectorAll("svg")) {
    svg.pauseAnimations();
    svg.setCurrentTime(Math.round(now - start) / 1000);
  }
}

function watchForChanges(selector: string | null, index: number, milliseconds: number) {
  const root = selector ? document.querySelectorAll(selector)[index]! : document.body;
  return new Promise<number>((done) => {
    let changes = 0;
    const observer = new MutationObserver((records) => (changes += records.length));
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["style", "class", "d", "transform", "cx", "cy", "x", "y", "width", "height", "points"],
    });
    setTimeout(() => {
      observer.disconnect();
      done(changes);
    }, milliseconds);
  });
}

function measureParts(selector: string | null, index: number) {
  const root = selector ? document.querySelectorAll(selector)[index]! : document.body;
  const store = window as unknown as { framesIds?: WeakMap<Element, number>; framesNextId?: number };
  store.framesIds ??= new WeakMap();
  const bounds = selector
    ? root.getBoundingClientRect()
    : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  return [...root.querySelectorAll("*")].slice(0, 3000).map((element) => {
    if (!store.framesIds!.has(element)) {
      store.framesNextId = (store.framesNextId ?? 0) + 1;
      store.framesIds!.set(element, store.framesNextId);
    }
    const rect = element.getBoundingClientRect();
    const shown = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    let opacity = 1;
    for (let node: Element | null = element; node && node !== root; node = node.parentElement) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      // What an inner container cuts off is never painted; a cut by the box itself is still reported.
      if (node === element || style.overflow === "visible") continue;
      const clip = node.getBoundingClientRect();
      shown.left = Math.max(shown.left, clip.left);
      shown.top = Math.max(shown.top, clip.top);
      shown.right = Math.min(shown.right, clip.right);
      shown.bottom = Math.min(shown.bottom, clip.bottom);
    }
    const visible =
      shown.right - shown.left >= 1 &&
      shown.bottom - shown.top >= 1 &&
      opacity > 0.05 &&
      getComputedStyle(element).visibility === "visible";
    const outside =
      shown.left < bounds.left - 1 ||
      shown.top < bounds.top - 1 ||
      shown.right > bounds.right + 1 ||
      shown.bottom > bounds.bottom + 1;
    const name = [element.tagName.toLowerCase(), ...[...element.classList].slice(0, 2)].join(".");
    return {
      id: store.framesIds!.get(element)!,
      name,
      rect: [rect.left, rect.top, rect.width, rect.height].map(Math.round) as [number, number, number, number],
      visible,
      outside,
    };
  });
}

function countRunning(selector: string | null, index: number) {
  const root = selector ? document.querySelectorAll(selector)[index]! : document.documentElement;
  return root.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length;
}

// Pixels

function decodePng(png: Buffer): Raster {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const colorType = png[25];
  if (png[24] !== 8 || png[28] !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error("Unexpected PNG format from Chrome");
  }
  const channels = colorType === 6 ? 4 : 3;
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    if (png.toString("ascii", offset + 4, offset + 8) === "IDAT") {
      chunks.push(png.subarray(offset + 8, offset + 8 + length));
    }
    offset += 12 + length;
  }
  const filtered = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const data = new Uint8Array(stride * height);
  for (let row = 0; row < height; row++) {
    const filter = filtered[row * (stride + 1)]!;
    for (let column = 0; column < stride; column++) {
      const position = row * stride + column;
      const left = column >= channels ? data[position - channels]! : 0;
      const up = row > 0 ? data[position - stride]! : 0;
      const upLeft = row > 0 && column >= channels ? data[position - stride - channels]! : 0;
      let prediction = 0;
      if (filter === 1) prediction = left;
      else if (filter === 2) prediction = up;
      else if (filter === 3) prediction = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const toLeft = Math.abs(estimate - left);
        const toUp = Math.abs(estimate - up);
        const toUpLeft = Math.abs(estimate - upLeft);
        prediction = toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
      }
      data[position] = (filtered[position + row + 1]! + prediction) & 255;
    }
  }
  return { width, height, channels, data };
}

function compare(before: Raster, after: Raster): Difference {
  const pixels = after.width * after.height;
  if (before.width !== after.width || before.height !== after.height) {
    return { changed: pixels, magnitude: pixels, atEdge: true };
  }
  let changed = 0;
  let magnitude = 0;
  let atEdge = false;
  for (let pixel = 0; pixel < pixels; pixel++) {
    const position = pixel * after.channels;
    const delta = Math.max(
      Math.abs(after.data[position]! - before.data[position]!),
      Math.abs(after.data[position + 1]! - before.data[position + 1]!),
      Math.abs(after.data[position + 2]! - before.data[position + 2]!),
    );
    if (delta <= PIXEL_NOISE) continue;
    changed++;
    magnitude += delta / 255;
    const column = pixel % after.width;
    const row = (pixel - column) / after.width;
    if (column < 2 || row < 2 || column >= after.width - 2 || row >= after.height - 2) atEdge = true;
  }
  return { changed, magnitude, atEdge };
}

// Analysis

const isSame = (change: Difference) => change.magnitude < SAME_PICTURE_MAGNITUDE;

function median(values: number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function analyzeMotion(frames: Frame[], step: number, seamless: boolean): Flag[] {
  const count = frames.length;
  // steps[k] is the change that arrives at frame k; steps[0] is the wrap from the last frame to the first.
  const steps: (Difference | null)[] = frames.map((frame, index) => {
    if (index > 0) return compare(frames[index - 1]!.raster, frame.raster);
    return seamless && count > 2 ? compare(frames[count - 1]!.raster, frame.raster) : null;
  });
  const moving = steps.filter((change) => change !== null && !isSame(change)) as Difference[];
  if (moving.length === 0) {
    return [{ type: "no-motion", detail: "Nothing changes during the whole capture", frames: [] }];
  }

  const flags: Flag[] = [];
  const typical = median(moving.map((change) => change.magnitude));
  const floor = Math.max(20, frames[0]!.raster.width * frames[0]!.raster.height * 0.0008);
  const sizeAt = (index: number) =>
    (seamless ? steps[(index + count) % count] : index > 0 ? steps[index] : null)?.magnitude ?? 0;

  const jumps: number[] = [];
  const judgesCuts = step <= COARSEST_STEP_FOR_CUTS_MS;
  if (!judgesCuts) {
    flags.push({ type: "note", detail: `Jumps and seams are not judged with steps of ${step} ms`, frames: [] });
  }
  steps.forEach((change, index) => {
    if (!judgesCuts || !change || change.magnitude <= floor) return;
    const around = Math.max(sizeAt(index - 1), sizeAt(index + 1));
    if (change.magnitude <= around * 2.5 || (change.magnitude <= typical * 3 && around > 0)) return;
    if (index > 0) jumps.push(index);
    else {
      flags.push({
        type: "seam",
        detail: "The loop restarts with a visible cut between the last frame and the first",
        frames: [count - 1, 0],
      });
    }
  });
  if (jumps.length > 0) {
    flags.push({
      type: "jump",
      detail: "These frames differ from the previous one far more than the steps around them",
      frames: jumps,
    });
  }

  const still = (index: number) => Boolean(steps[index] && isSame(steps[index]!));
  const firstMoving = steps.findIndex((change) => change !== null && !isSame(change));
  let runStart = -1;
  const order = seamless
    ? Array.from({ length: count + 1 }, (_, offset) => (firstMoving + offset) % count)
    : [...Array.from({ length: count - 1 }, (_, offset) => offset + 1), 0];
  let runLength = 0;
  for (const index of order) {
    if (still(index)) {
      if (runLength === 0) runStart = (index - 1 + count) % count;
      runLength++;
      continue;
    }
    if (runLength * step >= FROZEN_MS) {
      const end = (runStart + runLength) % count;
      flags.push({
        type: "frozen",
        detail: `Identical from frame ${runStart} to frame ${end} (${(runLength * step) / 1000} s)`,
        frames: [runStart, end],
      });
    }
    runLength = 0;
  }
  if (runLength * step >= FROZEN_MS) {
    flags.push({
      type: "frozen",
      detail: `Identical from frame ${runStart} to the end (${(runLength * step) / 1000} s)`,
      frames: [runStart, count - 1],
    });
  }

  const touching = steps.flatMap((change, index) => (change?.atEdge ? [index] : []));
  if (touching.length > 0) {
    flags.push({ type: "edge", detail: "Something changes on the border of the box", frames: touching });
  }
  return flags;
}

function analyzeBounds(frames: Frame[]): Flag[] {
  const seen = new Map<number, { name: string; rects: Set<string>; outside: number[] }>();
  frames.forEach((frame, index) => {
    for (const part of frame.parts) {
      const entry = seen.get(part.id) ?? { name: part.name, rects: new Set<string>(), outside: [] };
      entry.rects.add(part.rect.join(","));
      if (part.visible && part.outside) entry.outside.push(index);
      seen.set(part.id, entry);
    }
  });
  const byName = new Map<string, Set<number>>();
  for (const { name, rects, outside } of seen.values()) {
    if (rects.size < 2 || outside.length === 0) continue;
    const indexes = byName.get(name) ?? new Set<number>();
    for (const index of outside) indexes.add(index);
    byName.set(name, indexes);
  }
  return [...byName].map(([name, indexes]) => ({
    type: "outside-box",
    detail: `Moving element ${name} goes beyond the box`,
    frames: [...indexes].sort((first, second) => first - second),
  }));
}

function planTimeline(timings: Timing[], duration: number | null): TimelinePlan {
  const endOf = (timing: Timing) =>
    timing.offset + timing.delay + timing.duration * Math.max(timing.iterations, 0) + timing.endDelay;
  const endless = timings.filter((timing) => timing.iterations === -1 && timing.duration > 0);
  const notes: string[] = [];
  if (endless.length === 0) {
    const length = duration ?? Math.max(0, ...timings.map(endOf));
    return { start: 0, length, loop: null, seamless: false, notes };
  }
  const periods = endless.map((timing) => Math.round(timing.duration * (timing.alternate ? 2 : 1)));
  const greatestDivisor = (first: number, second: number): number =>
    second === 0 ? first : greatestDivisor(second, first % second);
  let loop = periods.reduce((total, period) => (total / greatestDivisor(total, period)) * period);
  let shared = true;
  if (loop > MAX_LOOP_MS) {
    loop = Math.max(...periods);
    shared = false;
    notes.push(`The animations never line up within ${MAX_LOOP_MS / 1000} s; only the longest period was captured`);
  }
  const start = Math.max(
    0,
    ...timings.map((timing) => (timing.iterations === -1 ? timing.offset + timing.delay : endOf(timing))),
  );
  if (start > 0) notes.push(`Capture starts ${start} ms in, after delays and one-off animations`);
  const length = duration ?? loop;
  return { start, length, loop, seamless: shared && length % loop === 0, notes };
}

function findPeriod(frames: Frame[], step: number): number | null {
  const same = (first: number, second: number) => isSame(compare(frames[first]!.raster, frames[second]!.raster));
  for (let period = Math.max(2, Math.ceil(500 / step)); period <= frames.length - 5; period++) {
    const moves = Array.from({ length: period }, (_, index) => index + 1).some((index) => !same(0, index));
    if (moves && frames.slice(period).every((_, index) => same(index, index + period))) return period;
  }
  return null;
}

// Capture

const frameFile = (index: number) => `frame-${String(index).padStart(3, "0")}.png`;

async function shoot(tab: Tab, box: Box, folder: string, index: number, time: number): Promise<Frame> {
  const png = await tab.screenshot(box);
  const file = join(folder, frameFile(index));
  await Bun.write(file, png);
  return { time, file, raster: decodePng(png), parts: [] };
}

function prepareFolder(folder: string): void {
  mkdirSync(folder, { recursive: true });
  for (const file of readdirSync(folder)) {
    if (/^(frame|sheet)-\d+\.png$/.test(file)) unlinkSync(join(folder, file));
  }
}

async function captureSeek(tab: Tab, target: Target, box: Box, plan: TimelinePlan, step: number, folder: string) {
  const times: number[] = [];
  for (let time = 0; plan.seamless ? time < plan.length : time <= plan.length; time += step) times.push(time);
  if (!plan.seamless && times.at(-1)! < plan.length) times.push(plan.length);
  if (times.length > MAX_FRAMES) throw new Error(`${times.length} frames: raise --step or lower --duration`);

  const frames: Frame[] = [];
  for (const [index, time] of times.entries()) {
    await tab.evaluate(seek, plan.start + time);
    const frame = await shoot(tab, box, folder, index, time);
    frame.parts = await tab.evaluate(measureParts, target.selector, target.index);
    frames.push(frame);
  }
  const flags: Flag[] = [];
  if (plan.seamless) {
    await tab.evaluate(seek, plan.start + plan.length);
    const repeated = compare(frames[0]!.raster, decodePng(await tab.screenshot(box)));
    if (!isSame(repeated)) {
      flags.push({
        type: "loop-mismatch",
        detail: "One loop later the picture differs from the first frame: the computed loop length is wrong",
        frames: [0],
      });
    }
  }
  return { frames, flags };
}

async function captureVirtual(tab: Tab, target: Target, options: Options, folder: string) {
  await tab.loadWithVirtualTime(options.url);
  await tab.evaluate(locate, target.selector, target.index);
  await tab.advance(200);
  // A screenshot renders a frame, which lets visibility observers react to the scroll.
  await tab.send("Page.captureScreenshot", { format: "png" });
  await tab.advance(200);
  const box = await tab.evaluate(locate, target.selector, target.index);

  const length = options.duration ?? DEFAULT_VIRTUAL_MS;
  const count = Math.floor(length / options.step) + (options.duration ? 0 : 1);
  if (count > MAX_FRAMES) throw new Error(`${count} frames: raise --step or lower --duration`);
  const frames: Frame[] = [];
  for (let index = 0; index < count; index++) {
    if (index > 0) await tab.advance(options.step);
    await tab.evaluate(driveVirtual);
    const frame = await shoot(tab, box, folder, index, index * options.step);
    frame.parts = await tab.evaluate(measureParts, target.selector, target.index);
    frames.push(frame);
  }

  const notes: string[] = [];
  let loop: number | null = options.duration;
  if (options.duration) {
    notes.push("The seam check assumes --duration is one loop");
  } else {
    const period = findPeriod(frames, options.step);
    if (period) {
      for (const extra of frames.splice(period)) unlinkSync(extra.file);
      loop = period * options.step;
    } else {
      notes.push(`No repetition found in ${length / 1000} s; pass --duration to choose the length`);
    }
  }
  return { frames, box, loop, notes };
}

async function captureTarget(
  connection: Connection,
  options: Options,
  target: Target,
  name: string,
  consoleErrors: Set<string>,
): Promise<{ capture: Capture; frames: Frame[] }> {
  const folder = join(options.out, name);
  prepareFolder(folder);
  let tab = await Tab.open(connection, options, consoleErrors);
  try {
    if (options.reducedMotion) {
      await tab.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    }
    let box: Box | null = null;
    let mode: Capture["mode"] = "virtual";
    let plan: TimelinePlan | null = null;
    let frames: Frame[] = [];
    const flags: Flag[] = [];
    const note = (detail: string) => flags.push({ type: "note", detail, frames: [] });

    if (options.reducedMotion || options.mode !== "virtual") {
      await tab.load(options.url);
      await tab.evaluate(locate, target.selector, target.index);
      await Bun.sleep(300);
      box = await tab.evaluate(locate, target.selector, target.index);
      if (box.width < 1 || box.height < 1) throw new Error(`${name}: the element has no size`);
    }

    if (options.reducedMotion) {
      mode = "still";
      const first = await shoot(tab, box!, folder, 0, 0);
      const running = await tab.evaluate(countRunning, target.selector, target.index);
      await Bun.sleep(WATCH_MS);
      const later = compare(first.raster, decodePng(await tab.screenshot(box!)));
      if (running > 0 || later.changed > 0) {
        flags.push({
          type: "moves-under-reduced-motion",
          detail: `${running} animations running, ${later.changed} pixels changed in ${WATCH_MS} ms`,
          frames: [0],
        });
      }
      frames = [first];
    } else if (options.mode !== "virtual") {
      const { timings, scrollDriven } = await tab.evaluate(freeze, target.selector, target.index);
      if (scrollDriven > 0) note(`${scrollDriven} scroll-driven animations were not moved`);
      let needsClock = false;
      if (options.mode === "auto") {
        const before = decodePng(await tab.screenshot(box!));
        const mutations = await tab.evaluate(watchForChanges, target.selector, target.index, WATCH_MS);
        const moved = compare(before, decodePng(await tab.screenshot(box!))).changed > 0;
        needsClock = timings.length === 0 || moved || mutations > 0;
      }
      if (!needsClock) {
        mode = "seek";
        plan = planTimeline(timings, options.duration);
        const captured = await captureSeek(tab, target, box!, plan, options.step, folder);
        frames = captured.frames;
        flags.push(...captured.flags);
        plan.notes.forEach(note);
      }
    }

    let loop = plan?.loop ?? null;
    let seamless = plan?.seamless ?? false;
    if (mode === "virtual") {
      await tab.close();
      tab = await Tab.open(connection, options, consoleErrors);
      const captured = await captureVirtual(tab, target, options, folder);
      frames = captured.frames;
      box = captured.box;
      loop = captured.loop;
      seamless = loop !== null;
      captured.notes.forEach(note);
    }

    if (mode !== "still") flags.push(...analyzeMotion(frames, options.step, seamless), ...analyzeBounds(frames));

    return {
      frames,
      capture: {
        name,
        selector: target.selector,
        index: target.index,
        mode,
        startMs: plan?.start ?? 0,
        loopMs: loop,
        frameCount: frames.length,
        box: { width: box!.width, height: box!.height },
        folder,
        sheets: [],
        flags,
      },
    };
  } finally {
    await tab.close();
  }
}

// Contact sheets

interface Cell {
  file: string;
  label: string;
  marked: boolean;
}

async function buildSheets(tab: Tab, cells: Cell[], folder: string, prefix: string): Promise<string[]> {
  const first = decodePng(Buffer.from(await Bun.file(cells[0]!.file).arrayBuffer()));
  // Large captures get wider cells, so that their details survive the reduction.
  const wanted = Math.min(Math.max(first.width / 2, 300), 520);
  const columns = Math.min(6, Math.max(2, Math.round(SHEET_SIZE / wanted)));
  const cellWidth = Math.floor((SHEET_SIZE - CELL_GAP * (columns + 1)) / columns);
  const imageHeight = Math.min(
    Math.ceil((cellWidth * first.height) / first.width),
    SHEET_SIZE - LABEL_HEIGHT - CELL_GAP * 2,
  );
  const rowHeight = imageHeight + LABEL_HEIGHT + CELL_GAP;
  const rows = Math.max(1, Math.floor((SHEET_SIZE - CELL_GAP) / rowHeight));

  const sheets: string[] = [];
  for (let offset = 0; offset < cells.length; offset += columns * rows) {
    const page = cells.slice(offset, offset + columns * rows);
    const height = Math.ceil(page.length / columns) * rowHeight + CELL_GAP;
    const html = `<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; padding: ${CELL_GAP}px; display: grid; gap: ${CELL_GAP}px;
        grid-template-columns: repeat(${columns}, ${cellWidth}px); background: #555; }
      figure { margin: 0; background: #fff; }
      figcaption { height: ${LABEL_HEIGHT}px; font: bold 24px/${LABEL_HEIGHT}px monospace; text-align: center;
        background: #111; color: #fff; white-space: nowrap; overflow: hidden; }
      figure.marked figcaption { background: #b00020; }
      img { display: block; width: ${cellWidth}px; height: ${imageHeight}px; object-fit: contain; }
    </style>${page
      .map(
        (cell) =>
          `<figure class="${cell.marked ? "marked" : ""}"><figcaption>${Bun.escapeHTML(cell.label)}</figcaption>` +
          `<img src="${pathToFileURL(cell.file).href}"></figure>`,
      )
      .join("")}`;
    const source = join(folder, ".sheet.html");
    await Bun.write(source, html);
    await tab.resize(SHEET_SIZE, height);
    await tab.navigate(pathToFileURL(source).href);
    await tab.evaluate(async () => {
      await Promise.all([...document.images].map((image) => image.decode()));
    });
    const file = join(folder, `${prefix}-${String(sheets.length + 1).padStart(2, "0")}.png`);
    await Bun.write(
      file,
      await tab.screenshot({ x: 0, y: 0, width: SHEET_SIZE, height, fitsViewport: true }),
    );
    unlinkSync(source);
    sheets.push(file);
  }
  return sheets;
}

// Command line

function parseOptions(argv: string[]): Options {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      selector: { type: "string", multiple: true },
      "name-from": { type: "string" },
      step: { type: "string", default: "100" },
      width: { type: "string", default: "1440" },
      height: { type: "string", default: "900" },
      duration: { type: "string" },
      "reduced-motion": { type: "boolean", default: false },
      mode: { type: "string", default: "auto" },
      out: { type: "string" },
    },
  });
  const positive = (flag: string, value: string) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) throw new Error(`--${flag} must be a positive number`);
    return number;
  };
  const url = positionals[0];
  if (!url) throw new Error("Usage: bun frames.ts <url> [--selector=<css>]... (see the header of the script)");
  if (!["auto", "seek", "virtual"].includes(values.mode)) throw new Error("--mode must be auto, seek or virtual");
  return {
    url,
    selectors: values.selector ?? [],
    nameFrom: values["name-from"] ?? null,
    step: positive("step", values.step),
    width: positive("width", values.width),
    height: positive("height", values.height),
    duration: values.duration ? positive("duration", values.duration) : null,
    reducedMotion: values["reduced-motion"],
    mode: values.mode as Mode,
    out: resolve(values.out ?? `frames-${Date.now()}`),
  };
}

function folderNames(targets: Target[]): string[] {
  const taken = new Set<string>();
  return targets.map((target) => {
    const repeated = targets.filter((other) => other.selector === target.selector).length > 1;
    const base = target.label || `${target.selector ?? "viewport"}${repeated ? `-${target.index + 1}` : ""}`;
    const slug =
      base
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60) || "target";
    let name = slug;
    for (let suffix = 2; taken.has(name); suffix++) name = `${slug}-${suffix}`;
    taken.add(name);
    return name;
  });
}

async function main(): Promise<void> {
  const options = parseOptions(Bun.argv.slice(2));
  mkdirSync(options.out, { recursive: true });
  const chrome = await launchChrome();
  const interrupt = () => void chrome.stop().then(() => process.exit(130));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const connection = await Connection.open(chrome.endpoint);
    const consoleErrors = new Set<string>();

    let targets: Target[] = [{ selector: null, index: 0, label: "viewport" }];
    if (options.selectors.length > 0) {
      const scout = await Tab.open(connection, options, consoleErrors);
      await scout.load(options.url);
      targets = await scout.evaluate(listTargets, options.selectors, options.nameFrom);
      for (const selector of options.selectors) {
        if (!targets.some((target) => target.selector === selector)) console.warn(`No element matches ${selector}`);
      }
      await scout.close();
      if (targets.length === 0) throw new Error("Nothing to capture");
    }

    const names = folderNames(targets);
    const captures: Capture[] = [];
    const stills: Cell[] = [];
    const sheetTab = await Tab.open(connection, options, new Set());
    for (const [position, target] of targets.entries()) {
      const { capture, frames } = await captureTarget(
        connection,
        options,
        target,
        names[position]!,
        consoleErrors,
      );
      if (capture.mode === "still") {
        stills.push({ file: frames[0]!.file, label: capture.name, marked: capture.flags.length > 0 });
      } else {
        const marked = new Set(
          capture.flags
            .filter((flag) => ["jump", "seam", "outside-box", "edge"].includes(flag.type))
            .flatMap((flag) => flag.frames),
        );
        const cells = frames.map((frame, index) => ({
          file: frame.file,
          label: `#${index} ${(frame.time / 1000).toFixed(2)}s`,
          marked: marked.has(index),
        }));
        capture.sheets = await buildSheets(sheetTab, cells, capture.folder, "sheet");
      }
      captures.push(capture);
      const loop = capture.loopMs === null ? "no loop" : `loop ${capture.loopMs} ms`;
      console.log(
        `${capture.name}: ${capture.mode}, ${capture.box.width}x${capture.box.height}, ` +
          `${loop}, ${capture.frameCount} frames`,
      );
      for (const sheet of capture.sheets) console.log(`  ${sheet}`);
      for (const flag of capture.flags) {
        const shown = flag.frames.slice(0, 12).join(", ") + (flag.frames.length > 12 ? ", ..." : "");
        console.log(`  [${flag.type}] ${flag.detail}${shown ? ` (frames ${shown})` : ""}`);
      }
    }

    const overview = stills.length > 0 ? await buildSheets(sheetTab, stills, options.out, "overview") : [];
    for (const sheet of overview) console.log(`Stills: ${sheet}`);
    for (const error of consoleErrors) console.log(`[console-error] ${error.split("\n")[0]}`);

    const report = join(options.out, "report.json");
    await Bun.write(
      report,
      JSON.stringify(
        {
          url: options.url,
          viewport: { width: options.width, height: options.height },
          reducedMotion: options.reducedMotion,
          stepMs: options.step,
          consoleErrors: [...consoleErrors],
          overview,
          targets: captures,
        },
        null,
        2,
      ),
    );
    console.log(`Report: ${report}`);
    connection.close();
  } finally {
    await chrome.stop();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
