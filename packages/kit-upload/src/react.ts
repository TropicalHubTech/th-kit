"use client";
// Thin hooks over the client: the state lives in the client, React only subscribes.
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { filesFrom, hasFiles, type TransferLike } from "./drop.ts";
import { watchFilePreview } from "./preview.ts";
import { ABSENT, type FilePreview, previewOf } from "./preview-store.ts";
import type { ClientUpload, UploadClient } from "./upload-client.ts";

export type { FilePreview } from "./preview-store.ts";

const UploadContext = createContext<UploadClient | null>(null);

/** Keep the client outside of any screen: what is being sent goes on when the screen closes. */
export const UploadProvider = (props: {
  client: UploadClient;
  children?: ReactNode;
}): ReactElement => createElement(UploadContext.Provider, { value: props.client }, props.children);

const noProvider = (hook: string) =>
  new Error(`${hook}: no UploadProvider above. Wrap the tree: <UploadProvider client={client}>.`);

export function useUploadClient(): UploadClient {
  const client = useContext(UploadContext);
  if (!client) throw noProvider("useUploadClient");
  return client;
}

const NONE: readonly ClientUpload[] = [];
const readNone = () => NONE;

/** The uploads, live. Give a filter for the ones of one screen, kept with `useCallback`. */
export function useUploads(filter?: (upload: ClientUpload) => boolean): readonly ClientUpload[] {
  const client = useUploadClient();
  const all = useSyncExternalStore(client.subscribe, client.getSnapshot, readNone);
  return useMemo(() => (filter ? all.filter(filter) : all), [all, filter]);
}

const subscribeToNothing = () => () => {};
const readNoFile = () => null;
const readAbsent = () => ABSENT;

/**
 * What to show of a chosen file: give the id of an upload, or the file itself (kept in state, the same object between renders).
 * `absent` means this tab does not have it, as after a reload or on the server: show the preview of the server then.
 */
export function useFilePreview(source: string | Blob | null | undefined): FilePreview {
  const client = useContext(UploadContext);
  if (typeof source === "string" && !client) throw noProvider("useFilePreview");
  const file = useSyncExternalStore(
    client?.subscribe ?? subscribeToNothing,
    () => (typeof source === "string" ? (client?.fileOf(source) ?? null) : (source ?? null)),
    readNoFile,
  );
  const subscribe = useCallback((changed: () => void) => watchFilePreview(file, changed), [file]);
  return useSyncExternalStore(subscribe, () => previewOf(file), readAbsent);
}

interface DragLike {
  dataTransfer: TransferLike | null;
  preventDefault(): void;
}
export interface FileDropHandlers {
  onDragEnter(event: DragLike): void;
  onDragOver(event: DragLike): void;
  onDragLeave(event: DragLike): void;
  onDrop(event: DragLike): void;
}

/** Spread `handlers` on the area. `isOver` is steady while the pointer passes over what is inside it. */
export function useFileDrop(options: { onFiles: (files: File[]) => void; isDisabled?: boolean }): {
  isOver: boolean;
  handlers: FileDropHandlers;
} {
  const [isOver, setIsOver] = useState(false);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const handlers = useMemo<FileDropHandlers>(() => {
    // Each child the pointer enters counts one, and each it leaves takes one.
    let depth = 0;
    const takes = (event: DragLike) => !latest.current.isDisabled && hasFiles(event.dataTransfer);
    return {
      onDragEnter(event) {
        if (!takes(event)) return;
        event.preventDefault();
        depth += 1;
        setIsOver(true);
      },
      onDragOver(event) {
        if (takes(event)) event.preventDefault();
      },
      onDragLeave(event) {
        if (!takes(event)) return;
        depth = Math.max(0, depth - 1);
        if (depth === 0) setIsOver(false);
      },
      onDrop(event) {
        depth = 0;
        setIsOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        void filesFrom(event.dataTransfer).then((files) => {
          if (files.length > 0) latest.current.onFiles(files);
        });
      },
    };
  }, []);
  return { isOver: isOver && !options.isDisabled, handlers };
}

interface PasteLike {
  clipboardData: TransferLike | null;
  preventDefault(): void;
}

/** For `onPaste`: takes a picture or files from the clipboard, and leaves text alone. */
export function useFilePaste(options: {
  onFiles: (files: File[]) => void;
  isDisabled?: boolean;
}): (event: PasteLike) => void {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  return useMemo(
    () => (event: PasteLike) => {
      const { clipboardData } = event;
      if (latest.current.isDisabled || !hasFiles(clipboardData)) return;
      // Copied from a document or a sheet, it comes as text and also as a picture of it: the text wins.
      if (Array.from(clipboardData?.types ?? []).includes("text/plain")) return;
      event.preventDefault();
      void filesFrom(clipboardData).then((files) => {
        if (files.length > 0) latest.current.onFiles(files);
      });
    },
    [],
  );
}
