// The files of a drop or a paste, folders included.

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  file?(found: (file: File) => void, failed: (error: unknown) => void): void;
  createReader?(): {
    readEntries(found: (entries: Entry[]) => void, failed: (error: unknown) => void): void;
  };
}
export interface TransferLike {
  files: ArrayLike<File>;
  items?: ArrayLike<{ kind: string; getAsFile(): File | null; webkitGetAsEntry?(): unknown }>;
  types?: readonly string[];
}

/** Whether what is being dragged has files: a piece of text or a link of the page does not light up the area. */
export const hasFiles = (transfer: TransferLike | null): boolean =>
  transfer !== null && Array.from(transfer.types ?? []).includes("Files");

async function walk(entry: Entry, limit: number, found: File[]): Promise<void> {
  if (found.length >= limit) return;
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file?.(resolve, () => resolve(null));
    });
    if (file) found.push(file);
    return;
  }
  const reader = entry.createReader?.();
  while (reader && found.length < limit) {
    // The browser answers a hundred at a time, and nothing when there are no more.
    const entries = await new Promise<Entry[]>((resolve) => {
      reader.readEntries(resolve, () => resolve([]));
    });
    if (entries.length === 0) return;
    for (const one of entries) await walk(one, limit, found);
  }
}

/** Call it in the event itself, before anything else is awaited: the browser empties the transfer right after. */
export async function filesFrom(
  transfer: TransferLike | null,
  options: { limit?: number } = {},
): Promise<File[]> {
  if (!transfer) return [];
  const limit = options.limit ?? 1_000;
  const items = Array.from(transfer.items ?? []).filter((item) => item.kind === "file");
  const taken = items.map((item) => ({
    entry: (item.webkitGetAsEntry?.() ?? null) as Entry | null,
    file: item.getAsFile(),
  }));
  if (taken.length === 0) return Array.from(transfer.files).slice(0, limit);
  const found: File[] = [];
  for (const { entry, file } of taken) {
    if (entry?.isDirectory) await walk(entry, limit, found);
    else if (file && found.length < limit) found.push(file);
  }
  return found;
}
