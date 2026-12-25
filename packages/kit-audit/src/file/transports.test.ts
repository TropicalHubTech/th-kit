import { describe, expect, it } from "bun:test";
import type { AuditBatch } from "../core/index.ts";
import { createNdjsonFileTransport, createStdoutTransport, type AuditFileSystem } from "./index.ts";

const batch = (id: string, text = "x"): AuditBatch => ({
  sessionId: id,
  sentAt: 1,
  openedAt: 1,
  userId: "1",
  version: "0",
  screen: "",
  events: [{ n: 1, at: 1, kind: "info", text }],
});

function memoryFs(failWrites = false) {
  const files = new Map<string, string>();
  const fs: AuditFileSystem = {
    appendFile: async (path, data) => {
      if (failWrites) throw new Error("disk full");
      files.set(path, (files.get(path) ?? "") + data);
    },
    mkdir: async () => undefined,
    rename: async (from, to) => {
      files.set(to, files.get(from) ?? "");
      files.delete(from);
    },
    rm: async (path) => void files.delete(path),
    size: async (path) => files.get(path)?.length ?? 0,
  };
  return { files, fs };
}

describe("createNdjsonFileTransport", () => {
  it("appends one JSON line per batch, in order, even when sent together", async () => {
    const { files, fs } = memoryFs();
    const transport = createNdjsonFileTransport({ path: "/log/a.ndjson", fs });
    const results = await Promise.all([transport.send(batch("s1")), transport.send(batch("s2"))]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    const lines = files.get("/log/a.ndjson")!.trim().split("\n");
    expect(lines.map((line) => JSON.parse(line).sessionId)).toEqual(["s1", "s2"]);
  });

  it("rotates by size and keeps only maxFiles rotated files", async () => {
    const { files, fs } = memoryFs();
    const line = `${JSON.stringify(batch("s1", "a"))}\n`.length;
    const transport = createNdjsonFileTransport({
      path: "/log/a.ndjson",
      maxBytes: line * 2,
      maxFiles: 2,
      fs,
    });
    for (let i = 1; i <= 7; i += 1) await transport.send(batch(`s${i}`, "a"));
    expect([...files.keys()].sort()).toEqual([
      "/log/a.ndjson",
      "/log/a.ndjson.1",
      "/log/a.ndjson.2",
    ]);
    expect(files.get("/log/a.ndjson")).toContain('"s7"');
    expect(files.get("/log/a.ndjson.1")).toContain('"s5"');
    expect(files.get("/log/a.ndjson.2")).toContain('"s3"');
  });

  it("counts bytes, not characters, so accented text does not pass the size", async () => {
    const { files, fs } = memoryFs();
    const line = `${JSON.stringify(batch("s1", "á".repeat(100)))}\n`;
    const transport = createNdjsonFileTransport({ path: "/log/a", maxBytes: 2 * line.length, fs });
    await transport.send(batch("s1", "á".repeat(100)));
    await transport.send(batch("s2", "á".repeat(100)));
    expect(files.has("/log/a.1")).toBe(true);
  });

  it("reports a retryable failure instead of throwing", async () => {
    const { fs } = memoryFs(true);
    const transport = createNdjsonFileTransport({ path: "/log/a", fs });
    expect(await transport.send(batch("s1"))).toEqual({
      ok: false,
      retry: true,
    });
  });
});

describe("createStdoutTransport", () => {
  it("writes one JSON line to the stream", async () => {
    const written: string[] = [];
    const transport = createStdoutTransport({
      stream: { write: (text) => written.push(text) },
    });
    expect(await transport.send(batch("s1"))).toEqual({ ok: true });
    expect(JSON.parse(written[0]!).sessionId).toBe("s1");
    expect(written[0]!.endsWith("\n")).toBe(true);
  });

  it("never throws when the stream fails", async () => {
    const transport = createStdoutTransport({
      stream: {
        write: () => {
          throw new Error("EPIPE");
        },
      },
    });
    expect(await transport.send(batch("s1"))).toEqual({
      ok: false,
      retry: true,
    });
  });
});
