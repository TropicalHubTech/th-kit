// Everything a project plugs in to show an answer while it is written. The core only passes `onText` around; what reads a
// stream, a half written JSON or paces the writes lives here, so who does not stream does not carry it.
import type { StreamedOutput } from "./assistant.ts";
import { record, type GatewayStreamReader } from "./gateway.ts";
import { SHINGLE } from "./guard.ts";
import { readPartialAnswer } from "./partial.ts";
import { isEventStream, readServerSentEvents } from "./sse.ts";
import { AiProviderError } from "./types.ts";

export { createTextFeed, type TextFeed, type TextFeedOptions } from "./feed.ts";
export { readPartialAnswer, type PartialAnswer } from "./partial.ts";
export { isEventStream, readServerSentEvents, type ServerEvent } from "./sse.ts";

/** Plugged into the gateway (`createGatewayProvider({ readStream })`), which then asks for a stream when `onText` is passed. */
export const readGatewayStream: GatewayStreamReader = (response, onText) =>
  isEventStream(response) ? assembleStream(response, onText) : undefined;

/** The chunks of a streamed answer, put back into the shape of a plain one. */
async function assembleStream(
  response: Response,
  onText: ((text: string) => void) | undefined,
): Promise<unknown> {
  let content = "";
  let model: unknown;
  let usage: unknown;
  let isFinished = false;
  const tools: { id?: string; function: { name?: string; arguments: string } }[] = [];
  for await (const { data } of readServerSentEvents(response.body)) {
    if (data === "[DONE]") {
      isFinished = true;
      break;
    }
    let chunk: Record<string, unknown>;
    try {
      chunk = record(JSON.parse(data));
    } catch (error) {
      throw new AiProviderError("invalid_response", "gateway stream chunk", { cause: error });
    }
    // It had started answering: what it did may be billed.
    if (chunk.error) throw new AiProviderError("invalid_response", "gateway stream error");
    model ??= chunk.model;
    usage = chunk.usage ?? usage;
    const choice = record(Array.isArray(chunk.choices) ? chunk.choices[0] : undefined);
    if (typeof choice.finish_reason === "string") isFinished = true;
    const delta = record(choice.delta);
    if (typeof delta.content === "string" && delta.content !== "") {
      content += delta.content;
      onText?.(content);
    }
    for (const entry of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const piece = record(entry);
      const fn = record(piece.function);
      const slot = (tools[typeof piece.index === "number" ? piece.index : 0] ??= {
        function: { arguments: "" },
      });
      if (typeof piece.id === "string") slot.id = piece.id;
      if (typeof fn.name === "string") slot.function.name = fn.name;
      if (typeof fn.arguments === "string") slot.function.arguments += fn.arguments;
    }
  }
  if (!isFinished) throw new AiProviderError("invalid_response", "the stream ended early");
  return {
    model,
    usage,
    choices: [{ message: { content, tool_calls: tools.filter(Boolean) } }],
  };
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** The text without its last `count` words. */
function withoutLastWords(text: string, count: number): string {
  const words = [...text.matchAll(WORD)];
  const first = words[words.length - count];
  return first ? text.slice(0, first.index).trimEnd() : "";
}

/**
 * The declared field of an assistant's answer (`output.stream: streamedField("reply")`), shown as far as the assistant's leak
 * and link checks let it go. Its last words wait until the field closes, so those checks can act before they are seen.
 */
export function streamedField(field: string): StreamedOutput {
  return {
    field,
    open(isAllowed, onText) {
      let shown = "";
      let isStopped = false;
      const show = (text: string) => {
        if (text === shown) return;
        shown = text;
        onText(text);
      };
      const takeBack = () => show("");
      return {
        takeBack,
        /** The raw JSON of the current attempt so far; empty when a new attempt starts. */
        read(raw) {
          if (raw === "") {
            isStopped = false;
            return takeBack();
          }
          if (isStopped) return;
          const { text, isComplete } = readPartialAnswer(raw, field);
          if (text === undefined) return;
          if (!isAllowed(text)) {
            isStopped = true;
            return takeBack();
          }
          show(isComplete ? text : withoutLastWords(text, SHINGLE));
        },
      };
    },
  };
}
