// Web routes for a MediaProvider: JSON actions `image`, `speech` and `transcribe`, returning base64 media or transcript
// JSON. Authenticate in the application; the provider key stays on the server.
import { MediaError, type MediaErrorCode } from "./errors.ts";
import type {
  ImageContentType,
  ImageRequest,
  ImageResult,
  MediaProvider,
  SpeechResult,
  TranscribeResult,
} from "./provider.ts";

export interface MediaServerOptions {
  media: MediaProvider;
  /** True allows the request; false/null answers 401. */
  authenticate: (request: Request) => boolean | null | Promise<boolean | null>;
  path?: string;
  maxBytes?: number;
  onError?: (error: unknown) => void;
}

export interface MediaServer {
  readonly path: string;
  /** Null when the address is not this endpoint. */
  fetch(request: Request): Promise<Response | null>;
}

const DEFAULT_PATH = "/media";
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const STATUS: Record<MediaErrorCode, number> = {
  configuration: 500,
  invalid_input: 422,
  auth: 401,
  timeout: 504,
  unavailable: 503,
  invalid_response: 502,
};
const IMAGE_TYPES: readonly ImageContentType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const base64ToBytes = (value: string, field: string): Uint8Array => {
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new MediaError("invalid_input", `${field} must be base64`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const imageOf = (
  value: Record<string, unknown>,
  field: string,
): { bytes: Uint8Array; contentType: ImageContentType; name?: string } => {
  if (typeof value.base64 !== "string" || value.base64 === "")
    throw new MediaError("invalid_input", `${field}.base64 must not be empty`);
  const contentType = String(value.contentType ?? "image/png") as ImageContentType;
  if (!IMAGE_TYPES.includes(contentType))
    throw new MediaError("invalid_input", `${field}.contentType is not an image type`);
  const bytes = base64ToBytes(value.base64, `${field}.base64`);
  if (bytes.byteLength === 0) throw new MediaError("invalid_input", `${field} is empty`);
  return {
    bytes,
    contentType,
    ...(typeof value.name === "string" ? { name: value.name } : {}),
  };
};

async function readText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export function createMediaServer(options: MediaServerOptions): MediaServer {
  const path = `/${(options.path ?? DEFAULT_PATH).replace(/^\/+|\/+$/g, "")}`;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 1)
    throw new TypeError("createMediaServer: maxBytes must be a whole number, 1 or more");
  const json = (body: unknown, status = 200): Response =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const refuse = (status: number, code: string, detail?: string): Response =>
    json({ error: { code, ...(detail === undefined ? {} : { detail }) } }, status);

  return {
    path,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== path) return null;
      if (request.method !== "POST")
        return new Response(null, { status: 405, headers: { allow: "POST" } });
      let allowed: boolean | null;
      try {
        allowed = await options.authenticate(request);
      } catch (error) {
        options.onError?.(error);
        return refuse(503, "unavailable");
      }
      if (!allowed) return refuse(401, "unauthenticated");
      if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
        return refuse(415, "invalid_input", "send application/json");
      const text = await readText(request, maxBytes);
      if (text === null) return refuse(413, "invalid_input", "body is too large");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return refuse(400, "invalid_input", "invalid JSON");
      }
      if (!isRecord(body)) return refuse(422, "invalid_input", "body must be a JSON object");
      try {
        if (body.action === "image") {
          if (!options.media.generateImage)
            throw new MediaError("configuration", "provider does not support images");
          if (typeof body.prompt !== "string")
            return refuse(422, "invalid_input", "prompt must be a string");
          const request: ImageRequest = {
            prompt: body.prompt,
            ...(typeof body.model === "string" ? { model: body.model } : {}),
            ...(typeof body.size === "string"
              ? { size: body.size as NonNullable<ImageRequest["size"]> }
              : {}),
            ...(typeof body.quality === "string"
              ? { quality: body.quality as NonNullable<ImageRequest["quality"]> }
              : {}),
            ...(isRecord(body.inputImage)
              ? { inputImage: imageOf(body.inputImage, "inputImage") }
              : {}),
            ...(isRecord(body.mask) ? { mask: imageOf(body.mask, "mask") } : {}),
          };
          const result: ImageResult = await options.media.generateImage(request);
          return json({
            base64: bytesToBase64(result.bytes),
            contentType: result.contentType,
            model: result.model,
          });
        }
        if (body.action === "speech") {
          if (!options.media.speech)
            throw new MediaError("configuration", "provider does not support speech");
          if (typeof body.text !== "string")
            return refuse(422, "invalid_input", "text must be a string");
          const result: SpeechResult = await options.media.speech({
            text: body.text,
            ...(typeof body.model === "string" ? { model: body.model } : {}),
            ...(typeof body.voice === "string" ? { voice: body.voice } : {}),
            ...(typeof body.format === "string"
              ? { format: body.format as "mp3" | "wav" | "opus" }
              : {}),
          });
          return json({
            base64: bytesToBase64(result.bytes),
            contentType: result.contentType,
            model: result.model,
          });
        }
        if (body.action === "transcribe") {
          if (!options.media.transcribe)
            throw new MediaError("configuration", "provider does not support transcription");
          if (typeof body.audioBase64 !== "string" || body.audioBase64 === "")
            return refuse(422, "invalid_input", "audioBase64 must not be empty");
          const audio = base64ToBytes(body.audioBase64, "audioBase64");
          const result: TranscribeResult = await options.media.transcribe({
            audio,
            contentType: typeof body.contentType === "string" ? body.contentType : "audio/mpeg",
            ...(typeof body.name === "string" ? { name: body.name } : {}),
            ...(typeof body.model === "string" ? { model: body.model } : {}),
            ...(typeof body.language === "string" ? { language: body.language } : {}),
          });
          return json(result);
        }
        return refuse(422, "invalid_input", 'action must be "image", "speech" or "transcribe"');
      } catch (error) {
        if (error instanceof MediaError)
          return refuse(STATUS[error.code], error.code, error.message);
        if (error instanceof TypeError) return refuse(422, "invalid_input", error.message);
        options.onError?.(error);
        return refuse(500, "unavailable");
      }
    },
  };
}
