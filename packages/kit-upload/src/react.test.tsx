import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement, StrictMode, useCallback } from "react";
import { createRoot } from "react-dom/client";
import type { TransferLike } from "./drop.ts";
import {
  type FileDropHandlers,
  UploadProvider,
  useFileDrop,
  useFilePaste,
  useUploads,
} from "./react.ts";
import { type ClientUpload, createUploadClient } from "./upload-client.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const text = (name: string) => new File(["x"], name);
const dragOf = (transfer: Partial<TransferLike> | null) => {
  const event = {
    isTaken: false,
    dataTransfer: null as TransferLike | null,
    preventDefault: () => void (event.isTaken = true),
  };
  if (transfer) event.dataTransfer = { files: [], types: ["Files"], ...transfer };
  return event;
};

test("each screen sees its own uploads, and they go on when it closes", async () => {
  const client = createUploadClient({ storage: null, transport: () => new Promise(() => {}) });
  function Screen({ noteId }: { noteId: string }) {
    const isMine = useCallback(
      (upload: ClientUpload) => (upload.input as { noteId: string }).noteId === noteId,
      [noteId],
    );
    return createElement(
      "p",
      null,
      useUploads(isMine)
        .map((upload) => `${upload.name} ${upload.status}`)
        .join(", "),
    );
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = (noteId: string) =>
    act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(UploadProvider, { client }, createElement(Screen, { noteId })),
        ),
      ),
    );
  await show("1");
  await act(async () => {
    client.add([
      { kind: "note", file: text("a"), input: { noteId: "1" } },
      { kind: "note", file: text("b"), input: { noteId: "2" } },
    ]);
  });
  expect(host.textContent).toBe("a sending");
  await show("2");
  expect(host.textContent).toBe("b sending");
  act(() => root.unmount());
  expect(client.getSnapshot().map((upload) => upload.status)).toEqual(["sending", "sending"]);
  client.close();
});

test("the area stays lit over its children, takes folders, and leaves text alone", async () => {
  let files: string[] = [];
  let handlers = {} as FileDropHandlers;
  function Area() {
    const drop = useFileDrop({ onFiles: (found) => void (files = found.map((file) => file.name)) });
    handlers = drop.handlers;
    return createElement("p", null, drop.isOver ? "over" : "idle");
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(createElement(Area)));
  const states: (string | null)[] = [];
  const then = async (work: () => void) => {
    await act(async () => work());
    states.push(host.textContent);
  };
  await then(() => handlers.onDragEnter(dragOf({ types: ["text/plain"] })));
  await then(() => handlers.onDragEnter(dragOf({})));
  await then(() => handlers.onDragEnter(dragOf({})));
  await then(() => handlers.onDragLeave(dragOf({})));
  await then(() => handlers.onDragLeave(dragOf({})));
  expect(states).toEqual(["idle", "over", "over", "over", "idle"]);

  const entry = (name: string) => ({
    isFile: true,
    isDirectory: false,
    file: (found: (file: File) => void) => found(text(name)),
  });
  const batches = [[entry("b"), entry("c")], [entry("d")], []];
  const folder = {
    isFile: false,
    isDirectory: true,
    createReader: () => ({
      readEntries: (found: (entries: unknown[]) => void) => found(batches.shift() ?? []),
    }),
  };
  const item = (file: File | null, made: unknown) => ({
    kind: "file",
    getAsFile: () => file,
    webkitGetAsEntry: () => made,
  });
  const event = dragOf({ items: [item(text("a"), entry("a")), item(null, folder)] });
  await then(() => handlers.onDrop(event));
  expect([files, event.isTaken]).toEqual([["a", "b", "c", "d"], true]);
  act(() => root.unmount());
});

test("pasting takes a picture, and a piece of a document stays text", async () => {
  const pasted: string[] = [];
  let onPaste: ReturnType<typeof useFilePaste> = () => {};
  function Field() {
    onPaste = useFilePaste({
      onFiles: (found) => void pasted.push(...found.map((file) => file.name)),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Field)));
  const paste = async (types: string[]) => {
    const event = dragOf({ files: [text("shot.png")], types });
    await act(async () =>
      onPaste({ clipboardData: event.dataTransfer, preventDefault: event.preventDefault }),
    );
    return event.isTaken;
  };
  expect([
    await paste(["Files"]),
    await paste(["text/plain", "text/html", "Files"]),
    await paste(["text/plain"]),
  ]).toEqual([true, false, false]);
  expect(pasted).toEqual(["shot.png"]);
  act(() => root.unmount());
});
