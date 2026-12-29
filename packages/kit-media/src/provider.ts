import { MediaError } from "./errors.ts";

export type ImageContentType = "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
export type AudioContentType = "audio/mpeg" | "audio/wav" | "audio/opus" | "audio/ogg";

export interface ImageRequest {
  prompt: string;
  /** Default `provider.defaultImageModel`. */
  model?: string;
  size?: "1024x1024" | "1024x1536" | "1536x1024";
  quality?: "low" | "medium" | "high";
  /** When present, edits this image instead of generating a new one. */
  inputImage?: { bytes: Uint8Array; contentType: ImageContentType; name?: string };
  /** Optional mask for an edit. */
  mask?: { bytes: Uint8Array; contentType: ImageContentType; name?: string };
}

export interface ImageResult {
  bytes: Uint8Array;
  contentType: ImageContentType;
  model: string;
}

export interface SpeechRequest {
  text: string;
  model?: string;
  voice?: string;
  format?: "mp3" | "wav" | "opus";
}

export interface SpeechResult {
  bytes: Uint8Array;
  contentType: AudioContentType;
  model: string;
}

export interface TranscribeRequest {
  audio: Uint8Array;
  contentType: string;
  name?: string;
  model?: string;
  language?: string;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface TranscribeResult {
  text: string;
  segments?: TranscriptSegment[];
  model: string;
}

/** One provider for image, speech and transcription; each capability is optional on a provider. */
export interface MediaProvider {
  readonly defaultImageModel?: string;
  readonly defaultSpeechModel?: string;
  readonly defaultTranscriptionModel?: string;
  generateImage?(request: ImageRequest, options?: { signal?: AbortSignal }): Promise<ImageResult>;
  speech?(request: SpeechRequest, options?: { signal?: AbortSignal }): Promise<SpeechResult>;
  transcribe?(
    request: TranscribeRequest,
    options?: { signal?: AbortSignal },
  ): Promise<TranscribeResult>;
}

export interface OpenAiMediaOptions {
  apiKey: string;
  /** Base URL ending before the resource, default `https://api.openai.com/v1`. */
  baseUrl?: string;
  defaultImageModel?: string;
  defaultSpeechModel?: string;
  defaultTranscriptionModel?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const DEFAULT_BASE = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT = 60_000;
const audioTypeOf = (format: string): AudioContentType =>
  format === "wav" ? "audio/wav" : format === "opus" ? "audio/opus" : "audio/mpeg";

const blobOf = (bytes: Uint8Array, type: string): Blob =>
  new Blob([new Uint8Array(bytes)], { type });

const decodeBase64 = (value: string): Uint8Array => {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch (error) {
    throw new MediaError("invalid_response", "image provider returned invalid base64", {
      cause: error,
    });
  }
};

const errorFor = async (response: Response, what: string): Promise<MediaError> => {
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 401 || response.status === 403)
    return new MediaError("auth", `${what}: provider refused credentials (${response.status})`, {
      status: response.status,
    });
  return new MediaError("unavailable", `${what}: provider answered ${response.status}`, {
    status: response.status,
  });
};

/** OpenAI-dialect images, speech and transcriptions over plain fetch (OpenAI or a gateway of that dialect). */
export function createOpenAiMediaProvider(options: OpenAiMediaOptions): MediaProvider {
  if (options.apiKey === "")
    throw new MediaError("configuration", "media provider: apiKey must not be empty");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new MediaError("configuration", "media provider: timeoutMs must be a positive number");
  const send = options.fetch ?? fetch;
  const base = (options.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, "");
  const request = async (
    path: string,
    init: RequestInit,
    what: string,
    signal?: AbortSignal,
  ): Promise<Response> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${options.apiKey}`);
      const response = await send(`${base}${path}`, {
        ...init,
        headers,
        signal: combined,
      });
      if (!response.ok) throw await errorFor(response, what);
      return response;
    } catch (error) {
      if (error instanceof MediaError) throw error;
      const timedOut = timeout.aborted && !signal?.aborted;
      throw new MediaError(
        timedOut ? "timeout" : "unavailable",
        `${what}: ${timedOut ? "timed out" : "could not be sent"}`,
        { cause: error },
      );
    }
  };
  const readImage = async (response: Response, model: string): Promise<ImageResult> => {
    let payload: { data?: { b64_json?: unknown; url?: unknown }[] };
    try {
      payload = (await response.json()) as typeof payload;
    } catch (error) {
      throw new MediaError("invalid_response", "image provider answered invalid JSON", {
        cause: error,
      });
    }
    const first = payload.data?.[0];
    if (typeof first?.b64_json === "string")
      return { bytes: decodeBase64(first.b64_json), contentType: "image/png", model };
    if (typeof first?.url === "string") {
      const imageResponse = await send(first.url);
      if (!imageResponse.ok) throw await errorFor(imageResponse, "image download");
      const bytes = new Uint8Array(await imageResponse.arrayBuffer());
      const type = imageResponse.headers.get("content-type");
      const contentType: ImageContentType =
        type === "image/jpeg" || type === "image/webp" || type === "image/svg+xml"
          ? type
          : "image/png";
      return { bytes, contentType, model };
    }
    throw new MediaError("invalid_response", "image provider returned no image");
  };

  return {
    ...(options.defaultImageModel ? { defaultImageModel: options.defaultImageModel } : {}),
    ...(options.defaultSpeechModel ? { defaultSpeechModel: options.defaultSpeechModel } : {}),
    ...(options.defaultTranscriptionModel
      ? { defaultTranscriptionModel: options.defaultTranscriptionModel }
      : {}),
    async generateImage(input, call = {}) {
      if (input.prompt.trim() === "")
        throw new MediaError("invalid_input", "image: prompt must not be empty");
      const model = input.model ?? options.defaultImageModel ?? "";
      if (model === "") throw new MediaError("configuration", "image: no model declared");
      if (input.inputImage) {
        const form = new FormData();
        form.set("model", model);
        form.set("prompt", input.prompt);
        if (input.size) form.set("size", input.size);
        if (input.quality) form.set("quality", input.quality);
        form.set(
          "image",
          blobOf(input.inputImage.bytes, input.inputImage.contentType),
          input.inputImage.name ?? "image",
        );
        if (input.mask)
          form.set(
            "mask",
            blobOf(input.mask.bytes, input.mask.contentType),
            input.mask.name ?? "mask",
          );
        const response = await request(
          "/images/edits",
          { method: "POST", body: form },
          "image edit",
          call.signal,
        );
        return readImage(response, model);
      }
      const response = await request(
        "/images/generations",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model,
            prompt: input.prompt,
            ...(input.size ? { size: input.size } : {}),
            ...(input.quality ? { quality: input.quality } : {}),
          }),
        },
        "image generation",
        call.signal,
      );
      return readImage(response, model);
    },
    async speech(input, call = {}) {
      if (input.text.trim() === "")
        throw new MediaError("invalid_input", "speech: text must not be empty");
      const model = input.model ?? options.defaultSpeechModel ?? "";
      if (model === "") throw new MediaError("configuration", "speech: no model declared");
      const format = input.format ?? "mp3";
      const response = await request(
        "/audio/speech",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model,
            input: input.text,
            voice: input.voice ?? "alloy",
            response_format: format,
          }),
        },
        "speech",
        call.signal,
      );
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        contentType: audioTypeOf(format),
        model,
      };
    },
    async transcribe(input, call = {}) {
      if (input.audio.byteLength === 0)
        throw new MediaError("invalid_input", "transcribe: audio must not be empty");
      const model = input.model ?? options.defaultTranscriptionModel ?? "";
      if (model === "") throw new MediaError("configuration", "transcribe: no model declared");
      const form = new FormData();
      form.set("model", model);
      form.set("file", blobOf(input.audio, input.contentType), input.name ?? "audio");
      form.set("response_format", "verbose_json");
      if (input.language) form.set("language", input.language);
      const response = await request(
        "/audio/transcriptions",
        { method: "POST", body: form },
        "transcription",
        call.signal,
      );
      let payload: { text?: unknown; segments?: unknown; model?: unknown };
      try {
        payload = (await response.json()) as typeof payload;
      } catch (error) {
        throw new MediaError("invalid_response", "transcription answered invalid JSON", {
          cause: error,
        });
      }
      if (typeof payload.text !== "string")
        throw new MediaError("invalid_response", "transcription answered without text");
      const segments = Array.isArray(payload.segments)
        ? payload.segments
            .map((entry) => entry as Record<string, unknown>)
            .filter((entry) => typeof entry.text === "string")
            .map((entry) => ({
              start: Number(entry.start ?? 0),
              end: Number(entry.end ?? 0),
              text: entry.text as string,
              ...(typeof entry.speaker === "string" ? { speaker: entry.speaker } : {}),
            }))
        : undefined;
      return {
        text: payload.text,
        ...(segments && segments.length > 0 ? { segments } : {}),
        model: typeof payload.model === "string" ? payload.model : model,
      };
    },
  };
}

const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export interface FakeMediaProvider extends MediaProvider {
  readonly calls: { kind: "image" | "speech" | "transcribe"; request: unknown }[];
  failNext(error: Error): void;
  reset(): void;
}

/** Deterministic in-process media provider for tests: SVG images, synthetic audio bytes and a fixed transcript script. */
export function createFakeMediaProvider(
  options: {
    imageModel?: string;
    speechModel?: string;
    transcriptionModel?: string;
    transcriptions?: readonly TranscribeResult[];
  } = {},
): FakeMediaProvider {
  const calls: { kind: "image" | "speech" | "transcribe"; request: unknown }[] = [];
  const failures: Error[] = [];
  const transcripts = [...(options.transcriptions ?? [])];
  const take = () => {
    const failure = failures.shift();
    if (failure) throw failure;
  };
  return {
    defaultImageModel: options.imageModel ?? "fake/image",
    defaultSpeechModel: options.speechModel ?? "fake/speech",
    defaultTranscriptionModel: options.transcriptionModel ?? "fake/transcription",
    calls,
    failNext(error) {
      failures.push(error);
    },
    reset() {
      calls.length = 0;
      failures.length = 0;
    },
    async generateImage(request) {
      calls.push({ kind: "image", request });
      take();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><text y="20">${escapeXml(request.prompt.slice(0, 80))}</text></svg>`;
      return {
        bytes: new TextEncoder().encode(svg),
        contentType: "image/svg+xml",
        model: request.model ?? options.imageModel ?? "fake/image",
      };
    },
    async speech(request) {
      calls.push({ kind: "speech", request });
      take();
      return {
        bytes: new TextEncoder().encode(`fake audio: ${request.text}`),
        contentType: audioTypeOf(request.format ?? "mp3"),
        model: request.model ?? options.speechModel ?? "fake/speech",
      };
    },
    async transcribe(request) {
      calls.push({ kind: "transcribe", request });
      take();
      const scripted = transcripts.shift();
      if (scripted) return scripted;
      return {
        text: `transcript of ${request.audio.byteLength} bytes`,
        model: request.model ?? options.transcriptionModel ?? "fake/transcription",
      };
    },
  };
}
