// The browser is faked: it opens pictures and media of the types listed, and nothing else.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { resolveObjectURL } from "node:buffer";
import { type FilePreview, watchFilePreview } from "./preview.ts";
import { createUploadClient } from "./upload-client.ts";

const OPENS = new Set(["image/png", "video/mp4", "video/webm", "audio/mpeg"]);
const typeOf = (url: string) =>
  url.startsWith("data:")
    ? url.slice(5, url.indexOf(","))
    : (resolveObjectURL(url)?.type ?? "revoked");

class FakeImage {
  onload = () => {};
  onerror = () => {};
  set src(url: string) {
    const isSvg = typeOf(url) === "image/svg+xml" && url.includes(encodeURIComponent("<svg"));
    queueMicrotask(() => (isSvg || OPENS.has(typeOf(url)) ? this.onload() : this.onerror()));
  }
}
const fakeMedia = () => {
  let url = "";
  const media = {
    videoWidth: 0,
    preload: "",
    onloadedmetadata: null as (() => void) | null,
    onerror: null as (() => void) | null,
    set src(value: string) {
      url = value;
    },
    removeAttribute: () => void (url = ""),
    load() {
      if (url === "") return;
      const type = typeOf(url);
      media.videoWidth = type === "video/mp4" ? 640 : 0;
      queueMicrotask(() => (OPENS.has(type) ? media.onloadedmetadata?.() : media.onerror?.()));
    },
  };
  return media;
};

const page = globalThis as { Image?: unknown; document?: unknown };
const before = { Image: page.Image, document: page.document };
beforeAll(() => {
  page.Image = FakeImage;
  page.document = { createElement: fakeMedia };
});
afterAll(() => Object.assign(page, before));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MP4 = [0, 0, 0, 24, ..."ftypisom"].map((one) =>
  typeof one === "string" ? one.charCodeAt(0) : one,
);
const WEBM = [0x1a, 0x45, 0xdf, 0xa3, ..."webm"].map((one) =>
  typeof one === "string" ? one.charCodeAt(0) : one,
);
const HEIC = [0, 0, 0, 24, ..."ftypheic"].map((one) =>
  typeof one === "string" ? one.charCodeAt(0) : one,
);
const fileOf = (content: string | number[], name: string, type = "") =>
  new File([typeof content === "string" ? content : new Uint8Array(content)], name, { type });

/** Longer than an address nobody holds still lasts. */
const afterGrace = () => new Promise((resolve) => setTimeout(resolve, 1_100));

/** What is shown of a file, once it has been opened. `close` stops showing it. */
async function show(file: Blob) {
  let close = () => {};
  const preview = await new Promise<FilePreview>((resolve) => {
    close = watchFilePreview(file, (now) => {
      if (now.kind !== "reading") resolve(now);
    });
  });
  return { preview, close };
}

const shown = async (file: File) => {
  const { preview, close } = await show(file);
  const answer = [preview.kind, preview.url === null ? null : typeOf(preview.url)];
  close();
  return answer;
};

test("the bytes say the type of the address, and nothing that runs as a page gets one of the app", async () => {
  const page = "<!doctype html><script>alert(1)</script>";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
  expect(await shown(fileOf(page, "photo.png", "image/png"))).toEqual(["file", null]);
  expect(await shown(fileOf('<?xml version="1.0"?><html/>', "a.xhtml"))).toEqual(["file", null]);
  expect(await shown(fileOf(PNG, "page.html", "text/html"))).toEqual(["image", "image/png"]);
  expect(await shown(fileOf("%PDF-1.7", "a.html", "text/html"))).toEqual([
    "pdf",
    "application/pdf",
  ]);
  const drawing = await show(fileOf(svg, "a.svg", "image/svg+xml"));
  // A `data:` address has no origin, unlike an object URL.
  expect([drawing.preview.kind, drawing.preview.url?.slice(0, 19)]).toEqual([
    "image",
    "data:image/svg+xml,",
  ]);
  drawing.close();
  // A page with a drawing inside is not a drawing, whatever it calls itself.
  const disguised = await show(fileOf("<html><body>nothing", "a.svg", "image/svg+xml"));
  expect(disguised.preview).toEqual({ kind: "file", url: null });
  disguised.close();
});

test("what the browser cannot open is said, whatever its name, and keeps no address", async () => {
  const made: string[] = [];
  const create = URL.createObjectURL;
  URL.createObjectURL = (blob: Blob) => {
    made.push(create(blob));
    return made.at(-1) as string;
  };
  expect(await shown(fileOf(HEIC, "photo.jpg", "image/jpeg"))).toEqual(["file", null]);
  expect(made.map(typeOf)).toEqual(["revoked"]);
  URL.createObjectURL = create;
  expect(await shown(fileOf(MP4, "clip.mov"))).toEqual(["video", "video/mp4"]);
  expect(await shown(fileOf(WEBM, "voice.webm", "audio/webm"))).toEqual(["audio", "video/webm"]);
  // A picture track that cannot be drawn is not offered as a sound. With a sound track only, it is one, whatever its name says.
  const tracks = (codecs: string) => [...WEBM, ...new TextEncoder().encode(codecs)];
  expect(await shown(fileOf(tracks("V_VP9 A_OPUS"), "a.webm", "video/webm"))).toEqual([
    "file",
    null,
  ]);
  expect(await shown(fileOf(tracks("A_OPUS"), "b.webm", "video/webm"))).toEqual([
    "audio",
    "video/webm",
  ]);
});

test("one address for all who show a file, kept while any of them or the upload client holds it", async () => {
  const client = createUploadClient({ storage: null, transport: () => new Promise(() => {}) });
  const file = fileOf(PNG, "a.png", "image/png");
  const [id = ""] = client.add({ kind: "note", file });
  const first = await show(client.fileOf(id) as Blob);
  const url = first.preview.url as string;
  first.close();
  await afterGrace();
  // No screen shows it, and the upload is still there.
  const chip = await show(file);
  expect([chip.preview.url, typeOf(url)]).toEqual([url, "image/png"]);
  client.cancel(id);
  await afterGrace();
  // Gone from the list, and still on a screen.
  expect([client.fileOf(id), typeOf(url)]).toEqual([file, "image/png"]);
  chip.close();
  await afterGrace();
  expect([client.fileOf(id), typeOf(url)]).toEqual([null, "revoked"]);
  client.close();
});

test("a file that is not in this tab is answered as absent", () => {
  const client = createUploadClient({ storage: null });
  let preview: FilePreview | undefined;
  watchFilePreview(client.fileOf("sent-before-a-reload"), (now) => (preview = now))();
  expect(preview).toEqual({ kind: "absent", url: null });
  client.close();
});
