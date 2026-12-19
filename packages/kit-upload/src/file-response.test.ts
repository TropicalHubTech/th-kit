import { expect, test } from "bun:test";
import { detectContentType } from "./detect.ts";
import { fileResponse } from "./file-response.ts";
import { decodeMetadata, defineUploadPolicy, encodeMetadata } from "./protocol.ts";
import { cleanName } from "./uploads.ts";

const file = new Blob(["0123456789"]);
const open = (headers: Record<string, string> = {}, options = {}) =>
  fileResponse(new Request("http://localhost/f", { headers }), file, {
    contentType: "video/mp4",
    etag: "v1",
    ...options,
  });

test("a part is answered with what was asked, and nonsense with the whole file or a refusal", async () => {
  for (const [range, status, text, position] of [
    ["bytes=2-4", 206, "234", "bytes 2-4/10"],
    ["bytes=7-", 206, "789", "bytes 7-9/10"],
    ["bytes=-3", 206, "789", "bytes 7-9/10"],
    ["bytes=8-99", 206, "89", "bytes 8-9/10"],
    ["bytes=10-", 416, "", "bytes */10"],
    ["bytes=-0", 416, "", "bytes */10"],
    ["bytes=4-2", 200, "0123456789", null],
    ["bytes=0-1,4-5", 200, "0123456789", null],
    ["lines=1-2", 200, "0123456789", null],
  ] as const) {
    const response = open({ range });
    expect([range, response.status, await response.text()]).toEqual([range, status, text]);
    expect(response.headers.get("content-range")).toBe(position);
  }
  expect(open({ range: "bytes=0-1", "if-range": '"v0"' }).status).toBe(200);
  expect(open({ range: "bytes=0-1", "if-range": '"v1"' }).status).toBe(206);
  expect(open({ "if-none-match": 'W/"v1"' }).status).toBe(304);
  expect(open({ "if-none-match": '"v0"' }).status).toBe(200);
});

test("over the network the length is said and a part is a part", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: (request) =>
      fileResponse(request, Bun.file(import.meta.path), { contentType: "video/mp4" }),
  });
  try {
    const whole = await fetch(server.url);
    const size = Bun.file(import.meta.path).size;
    expect([whole.headers.get("content-length"), (await whole.arrayBuffer()).byteLength]).toEqual([
      String(size),
      size,
    ]);
    const part = await fetch(server.url, { headers: { range: "bytes=5-9" } });
    expect([part.status, (await part.text()).length, part.headers.get("content-range")]).toEqual([
      206,
      5,
      `bytes 5-9/${size}`,
    ]);
    const head = await fetch(server.url, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe(String(size));
  } finally {
    await server.stop(true);
  }
});

test("only what cannot run anything opens in the browser, and a name never leaves its header", () => {
  for (const contentType of [
    "text/html",
    "image/svg+xml",
    "text/plain",
    "application/xhtml+xml",
    "toString",
  ])
    expect(open({}, { contentType }).headers.get("content-disposition")).toBe("attachment");
  expect(open({}, { as: "download" }).headers.get("content-disposition")).toBe("attachment");
  const name = 'a"; filename=evil.html\r\nx: y é.mp4';
  const header = open({}, { name }).headers.get("content-disposition") ?? "";
  expect(header).toMatch(/^inline; filename\*=UTF-8''[\w%.-]+$/);
  expect(decodeURIComponent(header.split("''")[1] ?? "")).toBe(name);
  expect(cleanName("../../a\u202Egnp.exe\n")).toBe(".. .. a gnp.exe");
});

test("the type comes from the bytes; the name only chooses among harmless ones", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const zip = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]);
  expect(detectContentType(bytes("<html>"), "photo.png")).toBe("application/octet-stream");
  expect(detectContentType(bytes("<html>"), "page.html")).toBe("application/octet-stream");
  expect(detectContentType(bytes("a;b\n1;é"), "sheet.csv")).toBe("text/csv");
  expect(detectContentType(new Uint8Array([1, 0, 2]), "sheet.csv")).toBe(
    "application/octet-stream",
  );
  expect(detectContentType(zip, "report.DOCX")).toContain("wordprocessingml");
  expect(detectContentType(zip, "report.png")).toBe("application/zip");
  expect(detectContentType(zip, "x.constructor")).toBe("application/zip");
});

test("metadata goes and comes back whole, and what is malformed is refused", () => {
  const values = { name: "ação, 日本 🌴.pdf", empty: "", input: '{"a":[1]}' };
  expect({ ...decodeMetadata(encodeMetadata(values)) }).toEqual(values);
  for (const header of ["a b c", "a !!!", "a YQ==,a YQ==", ",", "a /w=="])
    expect(decodeMetadata(header)).toBeNull();
});

test("a wrong declaration says how to fix it", () => {
  expect(() => defineUploadPolicy({ kind: "Photo", maxBytes: 1 })).toThrow("a-z");
  expect(() => defineUploadPolicy({ kind: "photo", maxBytes: 0 })).toThrow("maxBytes");
  expect(() => defineUploadPolicy({ kind: "photo", maxBytes: 1, accept: [".png"] })).toThrow(
    "image/png",
  );
});
