// What a chosen file can be shown as, before or after it is sent. An object URL has the origin of the application, so one is only made
// for what cannot run as a page, with the type its bytes say and never the one its name suggests.
import { DETECT_BYTES, detectContentType } from "./detect.ts";
import { ABSENT, type FilePreview, type HeldFile, holdFile } from "./preview-store.ts";

export type { FilePreview } from "./preview-store.ts";

const NOTHING: FilePreview = { kind: "file", url: null };
/** An SVG is written whole into its address: a larger one is not worth the memory. */
const MAX_SVG_BYTES = 5 * 1024 * 1024;

const opensAsPicture = (url: string) =>
  new Promise<boolean>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = url;
  });

/** What there is to see or hear once the browser has opened it. Null when it cannot. */
const opensAsMedia = (url: string, tag: "video" | "audio", declared: string) =>
  new Promise<"video" | "audio" | null>((resolve) => {
    const media = document.createElement(tag);
    const answer = (kind: "video" | "audio" | null) => {
      media.onloadedmetadata = null;
      media.onerror = null;
      // Lets go of the decoder.
      media.removeAttribute("src");
      media.load();
      resolve(kind);
    };
    media.onloadedmetadata = () => {
      if (tag === "audio") return answer("audio");
      if ((media as HTMLVideoElement).videoWidth > 0) return answer("video");
      // Sound only in a container of video, as a voice recording. A video whose picture cannot be drawn is not one of these.
      answer(declared.startsWith("audio/") ? "audio" : null);
    };
    media.onerror = () => answer(null);
    media.preload = "metadata";
    media.src = url;
    media.load();
  });

/**
 * A WebM names the codec of each of its tracks near the start (`A_` sound, `V_` picture). A browser that knows it by its name alone
 * calls a recording of sound only a video.
 */
function isSoundOnly(head: Uint8Array): boolean {
  const text = new TextDecoder().decode(head);
  return text.includes("A_") && !text.includes("V_");
}

/** A drawing can carry scripts: a `data:` address has no origin, so even opened by itself it cannot act as the application. */
async function readDrawing(file: Blob): Promise<FilePreview> {
  if (file.size > MAX_SVG_BYTES) return NOTHING;
  const url = `data:image/svg+xml,${encodeURIComponent(await file.text())}`;
  return (await opensAsPicture(url)) ? { kind: "image", url } : NOTHING;
}

async function read(file: Blob, entry: HeldFile): Promise<FilePreview> {
  const head = new Uint8Array(await file.slice(0, DETECT_BYTES).arrayBuffer());
  const type = detectContentType(head);
  const family = type.split("/")[0];
  const isPdf = type === "application/pdf";
  if (!isPdf && family !== "image" && family !== "video" && family !== "audio") {
    const isDrawing =
      file.type === "image/svg+xml" || new TextDecoder().decode(head).includes("<svg");
    return isDrawing ? readDrawing(file) : NOTHING;
  }
  // Some phones have no viewer: a frame there stays blank.
  if (isPdf && globalThis.navigator?.pdfViewerEnabled === false) return NOTHING;
  if (entry.isGone) return NOTHING;
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  entry.address = url;
  const kind = isPdf
    ? "pdf"
    : family === "image"
      ? (await opensAsPicture(url))
        ? "image"
        : null
      : await opensAsMedia(
          url,
          family as "video" | "audio",
          type === "video/webm" && isSoundOnly(head) ? "audio/webm" : file.type,
        );
  return kind ? { kind, url } : NOTHING;
}

/**
 * Says what a chosen file can be shown as, and its address: `show` is called at once and again when the file has been opened. Call
 * what it answers when the screen is done with the file; the address is revoked once no screen and no upload client holds it. For an
 * upload, give `client.fileOf(id)`.
 */
export function watchFilePreview(
  file: Blob | null | undefined,
  show: (preview: FilePreview) => void,
): () => void {
  if (!file) {
    show(ABSENT);
    return () => {};
  }
  const { entry, release } = holdFile(file);
  const listener = (preview: FilePreview) => show(preview);
  entry.listeners.add(listener);
  show(entry.preview);
  if (!entry.isRead) {
    entry.isRead = true;
    void read(file, entry)
      .catch(() => NOTHING)
      .then((preview) => {
        // Not shown: the address made to try it is of no use.
        if (preview === NOTHING && entry.address) {
          URL.revokeObjectURL(entry.address);
          entry.address = null;
        }
        entry.preview = preview;
        for (const tell of entry.listeners) tell(preview);
      });
  }
  return () => {
    entry.listeners.delete(listener);
    release();
  };
}
