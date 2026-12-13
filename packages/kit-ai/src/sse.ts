import { AiProviderError } from "./types.ts";

// Server-sent events, as far as model APIs use them: named events with one or more `data:` lines, a blank line between them.

export interface ServerEvent {
  event: string | null;
  data: string;
}

export const isEventStream = (response: Response): boolean =>
  (response.headers.get("content-type") ?? "").includes("text/event-stream");

/**
 * The events of a body as they arrive, however the bytes are cut. A connection that drops or is aborted while reading is a
 * `timeout`: the model was already answering, so the call may have been charged.
 */
export async function* readServerSentEvents(
  body: ReadableStream<Uint8Array> | null,
): AsyncGenerator<ServerEvent> {
  if (!body) throw new AiProviderError("invalid_response", "no body to stream");
  const reader = body.getReader();
  // Keeps a character cut between two chunks until the rest of it arrives.
  const decoder = new TextDecoder();
  let pending = "";
  let event: string | null = null;
  let data: string[] = [];
  try {
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (error) {
        throw new AiProviderError("timeout", "the stream was cut", { cause: error });
      }
      pending += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      let start = 0;
      for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
        const line = pending.slice(start, pending[end - 1] === "\r" ? end - 1 : end);
        start = end + 1;
        if (line === "") {
          if (data.length > 0) yield { event, data: data.join("\n") };
          event = null;
          data = [];
          continue;
        }
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(colon + (line[colon + 1] === " " ? 2 : 1));
        if (field === "data") data.push(value);
        else if (field === "event") event = value;
      }
      pending = pending.slice(start);
      // An event the body ends in the middle of was not delivered: it is dropped.
      if (chunk.done) return;
    }
  } finally {
    // Whoever stops reading early (an error event, a `[DONE]`) lets the connection go.
    await reader.cancel().catch(() => undefined);
  }
}
