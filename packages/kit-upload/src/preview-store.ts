// The one address each chosen file has in this tab, counted by who holds it: the upload client and the screens that show it.

export type FilePreview =
  /** The address opens in this browser: `image` in an `img`, `video`, `audio`, and `pdf` in a frame. */
  | { kind: "image" | "video" | "audio" | "pdf"; url: string }
  /** `reading`: still being opened. `file`: nothing here can show it. `absent`: not in this tab, so show the one of the server. */
  | { kind: "reading" | "file" | "absent"; url: null };

export const ABSENT: FilePreview = { kind: "absent", url: null };
const READING: FilePreview = { kind: "reading", url: null };

/**
 * How long an address nobody holds still lasts: an effect that runs again, or a screen that takes over from another, even in a later
 * render as in a transition, holds it again in that time.
 */
const GRACE_MS = 1_000;

export interface HeldFile {
  preview: FilePreview;
  /** The object URL, which has to be revoked. */
  address: string | null;
  isRead: boolean;
  isGone: boolean;
  holders: number;
  listeners: Set<(preview: FilePreview) => void>;
  whenGone: Set<() => void>;
}

const held = new WeakMap<Blob, HeldFile>();

export const previewOf = (file: Blob | null): FilePreview =>
  file ? (held.get(file)?.preview ?? READING) : ABSENT;

function letGo(file: Blob, entry: HeldFile): void {
  if (entry.holders > 0 || entry.isGone) return;
  entry.isGone = true;
  held.delete(file);
  if (entry.address) URL.revokeObjectURL(entry.address);
  for (const tell of entry.whenGone) tell();
}

export function holdFile(file: Blob) {
  const entry: HeldFile = held.get(file) ?? {
    preview: READING,
    address: null,
    isRead: false,
    isGone: false,
    holders: 0,
    listeners: new Set(),
    whenGone: new Set(),
  };
  held.set(file, entry);
  entry.holders += 1;
  let isHeld = true;
  return {
    entry,
    /** `whenGone` is called when nobody else holds the file either. */
    release(whenGone?: () => void): void {
      if (!isHeld) return;
      isHeld = false;
      if (whenGone) entry.whenGone.add(whenGone);
      entry.holders -= 1;
      if (entry.holders === 0) setTimeout(() => letGo(file, entry), GRACE_MS);
    },
  };
}
