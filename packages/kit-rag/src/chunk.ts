export interface ChunkOptions {
  /** Most characters in one chunk. Default 1000. */
  maxChars?: number;
  /** Characters of the previous chunk repeated at the start of the next. Default 100; must be below maxChars. */
  overlapChars?: number;
}

export type RagMetadata = Record<string, string | number | boolean | null>;

export interface RagDocument {
  id: string;
  text: string;
  metadata?: RagMetadata;
}

export interface RagChunk {
  id: string;
  documentId: string;
  index: number;
  text: string;
  metadata?: RagMetadata;
}

const MAX_CHARS = 1000;
const OVERLAP_CHARS = 100;

export function checkChunkOptions(options: ChunkOptions = {}): Required<ChunkOptions> {
  const maxChars = options.maxChars ?? MAX_CHARS;
  const overlapChars = options.overlapChars ?? OVERLAP_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < 20)
    throw new TypeError("chunk: maxChars must be a whole number, 20 or more");
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars)
    throw new TypeError("chunk: overlapChars must be a whole number from 0 to maxChars - 1");
  return { maxChars, overlapChars };
}

const SEPARATORS = ["\n\n", "\n", ". ", "! ", "? ", "; ", " "];

/** Splits text on paragraph, line, sentence then word boundaries, keeping at most `maxChars` and an overlap. */
export function chunkText(text: string, options: ChunkOptions = {}): string[] {
  const { maxChars, overlapChars } = checkChunkOptions(options);
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (normalized === "") return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + maxChars);
    if (end < normalized.length) {
      const window = normalized.slice(start, end);
      const minimum = Math.max(1, Math.floor(maxChars / 2));
      let chosen = -1;
      for (const separator of SEPARATORS) {
        const at = window.lastIndexOf(separator);
        if (at >= minimum) {
          chosen = at + separator.length;
          break;
        }
      }
      if (chosen > 0) end = start + chosen;
    }
    const piece = normalized.slice(start, end).trim();
    if (piece !== "") chunks.push(piece);
    if (end >= normalized.length) break;
    let next = Math.max(start + 1, end - overlapChars);
    while (next < normalized.length && /\s/.test(normalized[next] ?? "")) next += 1;
    if (next <= start) next = end;
    start = next;
  }
  return chunks;
}

export function chunkDocument(document: RagDocument, options: ChunkOptions = {}): RagChunk[] {
  if (typeof document.id !== "string" || document.id.trim() === "")
    throw new TypeError("chunkDocument: document.id must not be empty");
  if (typeof document.text !== "string")
    throw new TypeError("chunkDocument: document.text must be a string");
  if (document.metadata !== undefined && document.metadata !== null) {
    if (typeof document.metadata !== "object" || Array.isArray(document.metadata))
      throw new TypeError("chunkDocument: document.metadata must be an object");
  }
  return chunkText(document.text, options).map((text, index) => ({
    id: `${document.id}#${index}`,
    documentId: document.id,
    index,
    text,
    ...(document.metadata ? { metadata: { ...document.metadata } } : {}),
  }));
}
