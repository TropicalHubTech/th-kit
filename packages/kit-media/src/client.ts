// Framework-free client for `createMediaServer`: base64 over JSON for image/speech/transcribe. Headers are injected (cookie
// or bearer token); the provider key never reaches the browser.
import type { ImageContentType, ImageResult, SpeechResult, TranscribeResult } from "./provider.ts";

export interface MediaClientOptions {
  /** The media endpoint, e.g. `/media` or `https://app.example.com/api/media`. */
  url: string;
  headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: typeof fetch;
}

export interface MediaClient {
  generateImage(
    input: {
      prompt: string;
      model?: string;
      size?: "1024x1024" | "1024x1536" | "1536x1024";
      quality?: "low" | "medium" | "high";
      inputImage?: { bytes: Uint8Array; contentType: ImageContentType; name?: string };
      mask?: { bytes: Uint8Array; contentType: ImageContentType; name?: string };
    },
    options?: { signal?: AbortSignal },
  ): Promise<ImageResult>;
  speech(
    input: {
      text: string;
      model?: string;
      voice?: string;
      format?: "mp3" | "wav" | "opus";
    },
    options?: { signal?: AbortSignal },
  ): Promise<SpeechResult>;
  transcribe(
    input: {
      audio: Uint8Array;
      contentType: string;
      name?: string;
      model?: string;
      language?: string;
    },
    options?: { signal?: AbortSignal },
  ): Promise<TranscribeResult>;
}

export class MediaClientError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = "MediaClientError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const fromBase64 = (value: string): Uint8Array => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

async function headersOf(headers: MediaClientOptions["headers"]): Promise<Record<string, string>> {
  const value = typeof headers === "function" ? await headers() : headers;
  if (value === undefined) return {};
  if (!isRecord(value)) throw new TypeError("media client: headers must be an object");
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string")
      throw new TypeError(`media client: header "${key}" must be a string`);
    result[key] = entry;
  }
  return result;
}

const partOf = (part: { bytes: Uint8Array; contentType: ImageContentType; name?: string }) => ({
  base64: toBase64(part.bytes),
  contentType: part.contentType,
  ...(part.name === undefined ? {} : { name: part.name }),
});

export function createMediaClient(options: MediaClientOptions): MediaClient {
  try {
    new URL(options.url, "http://localhost");
  } catch {
    throw new MediaClientError(
      "configuration",
      `media client: "${options.url}" is not a valid url`,
    );
  }
  const fetchImpl = options.fetch ?? fetch;
  const post = async (
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    const response = await fetchImpl(options.url, {
      method: "POST",
      headers: {
        ...(await headersOf(options.headers)),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // Keep the HTTP status in the error.
    }
    if (!response.ok) {
      const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
      throw new MediaClientError(
        typeof error.code === "string" ? error.code : "unavailable",
        typeof error.detail === "string"
          ? error.detail
          : `media request failed (${response.status})`,
        response.status,
      );
    }
    if (!isRecord(payload))
      throw new MediaClientError("invalid_response", "invalid media response");
    return payload;
  };
  const mediaOf = (payload: Record<string, unknown>) => {
    if (typeof payload.base64 !== "string")
      throw new MediaClientError("invalid_response", "media response has no base64 bytes");
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(payload.base64);
    } catch {
      throw new MediaClientError("invalid_response", "media response has invalid base64");
    }
    return {
      bytes,
      contentType: String(payload.contentType ?? "application/octet-stream"),
      model: String(payload.model ?? ""),
    };
  };
  return {
    async generateImage(input, call = {}) {
      const payload = await post(
        {
          action: "image",
          prompt: input.prompt,
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.size === undefined ? {} : { size: input.size }),
          ...(input.quality === undefined ? {} : { quality: input.quality }),
          ...(input.inputImage ? { inputImage: partOf(input.inputImage) } : {}),
          ...(input.mask ? { mask: partOf(input.mask) } : {}),
        },
        call.signal,
      );
      const media = mediaOf(payload);
      return {
        bytes: media.bytes,
        contentType: media.contentType as ImageContentType,
        model: media.model,
      };
    },
    async speech(input, call = {}) {
      const payload = await post(
        {
          action: "speech",
          text: input.text,
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.voice === undefined ? {} : { voice: input.voice }),
          ...(input.format === undefined ? {} : { format: input.format }),
        },
        call.signal,
      );
      const media = mediaOf(payload);
      return {
        bytes: media.bytes,
        contentType: media.contentType as SpeechResult["contentType"],
        model: media.model,
      };
    },
    async transcribe(input, call = {}) {
      const payload = await post(
        {
          action: "transcribe",
          audioBase64: toBase64(input.audio),
          contentType: input.contentType,
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.language === undefined ? {} : { language: input.language }),
        },
        call.signal,
      );
      if (typeof payload.text !== "string")
        throw new MediaClientError("invalid_response", "transcribe answered without text");
      return payload as unknown as TranscribeResult;
    },
  };
}
