<div align="center">

# 🎨 @tropicalhub/kit-media

**Generative media behind one contract: image generation and editing, speech and transcription, with an OpenAI-dialect provider, a deterministic fake and storage helpers for `kit-upload`.**

</div>

---

## ✨ Why

- 🖼️ **Image generation and editing.** `generateImage({ prompt, size?, quality?, inputImage?, mask? })` returns bytes plus content type; edits go through the multipart endpoint when `inputImage` is present.
- 🔊 **Speech and transcription.** `speech({ text, voice?, format? })` and `transcribe({ audio, contentType, language? })` with optional timestamped segments.
- 🔌 **Provider is swappable.** `createOpenAiMediaProvider({ apiKey, baseUrl?, defaultImageModel?, defaultSpeechModel?, defaultTranscriptionModel?, timeoutMs?, fetch? })`; `createFakeMediaProvider()` is deterministic for tests (records `calls`, `failNext`).
- 💾 **Fits `kit-upload`.** `saveMedia(store, fileId, media)` and `readMedia(store, fileId)` take any object with `put(fileId, bytes, contentType?)` and `read(fileId)`: `createMemoryFileStore()`, S3, folder or Postgres stores from `@tropicalhub/kit-upload`.
- 🌐 **Web surface included.** `createMediaServer` exposes authenticated JSON actions, `createMediaClient` calls them from the browser and `@tropicalhub/kit-media/react` gives thin React/Next.js hooks. The provider key stays on the server.
- 🧯 **Typed failures.** `MediaError` with `configuration`, `invalid_input`, `auth`, `timeout`, `unavailable`, `invalid_response` and HTTP `status` when known.

## 📦 Install

```bash
bun add @tropicalhub/kit-media
```

## 🚀 Quick start

```ts
import {
  createFakeMediaProvider,
  readMedia,
  saveMedia,
  type MediaProvider,
} from "@tropicalhub/kit-media";

const media: MediaProvider = createFakeMediaProvider(); // production: createOpenAiMediaProvider({ apiKey, defaultImageModel: "..." })

const image = await media.generateImage!({
  prompt: "A vintage travel poster of Lisbon",
  size: "1024x1024",
});
await saveMedia(fileStore, "poster-1", image); // any kit-upload FileStore
const stored = await readMedia(fileStore, "poster-1");

const speech = await media.speech!({ text: "Welcome to your weekly digest.", format: "mp3" });
const transcript = await media.transcribe!({
  audio: speech.bytes,
  contentType: speech.contentType,
});
```

## Web surface (server, client and React)

```ts
// server: Bun.serve or a Next.js route handler
import { createOpenAiMediaProvider } from "@tropicalhub/kit-media";
import { createMediaServer } from "@tropicalhub/kit-media/server";

const media = createMediaServer({
  media: createOpenAiMediaProvider({ apiKey, defaultImageModel: "gpt-image-1" }),
  authenticate: (request) => Boolean(await sessionOf(request)),
});
// Bun.serve: const response = await media.fetch(request);
```

```ts
// client: framework-free
import { createMediaClient } from "@tropicalhub/kit-media/client";

const client = createMediaClient({ url: "/media", headers: () => ({ "x-request-id": id }) });
const image = await client.generateImage({ prompt: "A vintage poster", size: "1024x1536" });
const speech = await client.speech({ text: "Weekly digest", format: "mp3" });
const transcript = await client.transcribe({
  audio: speech.bytes,
  contentType: speech.contentType,
});
```

```tsx
// React/Next.js ("use client" entry): hooks only, no visual component
import { MediaClientProvider, useMediaImage } from "@tropicalhub/kit-media/react";

function PosterButton() {
  const { image, isGenerating, error, generate } = useMediaImage();
  return <button onClick={() => generate({ prompt: "A vintage poster" })}>Generate</button>;
}
// <MediaClientProvider client={client}><PosterButton /></MediaClientProvider>
```

`createMediaServer({ media, authenticate, path?, maxBytes?, onError? })` answers `POST /media` (path configurable) with JSON actions `image`, `speech` and `transcribe`, returns `null` for other paths, requires `authenticate` to return true (`401` otherwise), enforces a JSON content type (`415`), a body limit (`413`, 16 MiB default) and maps `MediaError` to HTTP status (`configuration` 500, `invalid_input` 422, `auth` 401, `timeout` 504, `unavailable` 503, `invalid_response` 502). Media crosses the wire as base64; the provider API key never reaches the browser.

`createMediaClient({ url, headers?, fetch? })` implements `generateImage`, `speech` and `transcribe` (optional `signal` per call) and throws `MediaClientError` with `code` and HTTP `status`. The React entry exports `MediaClientProvider`, `useMediaClient`, `useMediaImage`, `useMediaSpeech` and `useMediaTranscribe`; each hook exposes the result, a loading flag, `error` (`{ code, detail? }`), an action returning the result or `null` and `clear()`, aborting superseded calls. `createFakeMediaClient()` in `@tropicalhub/kit-media/testing` records calls and scripts failures for UI tests.

## Provider contract

```ts
interface MediaProvider {
  defaultImageModel?: string;
  defaultSpeechModel?: string;
  defaultTranscriptionModel?: string;
  generateImage?(request: ImageRequest, options?: { signal?: AbortSignal }): Promise<ImageResult>;
  speech?(request: SpeechRequest, options?: { signal?: AbortSignal }): Promise<SpeechResult>;
  transcribe?(
    request: TranscribeRequest,
    options?: { signal?: AbortSignal },
  ): Promise<TranscribeResult>;
}
```

Each capability is optional on a provider; callers check the method exists or pass a provider that implements it. `ImageRequest` has `prompt`, optional `model`, `size` (`1024x1024 | 1024x1536 | 1536x1024`), `quality` (`low | medium | high`), `inputImage` and `mask`; `SpeechRequest` has `text`, `model?`, `voice?`, `format?` (`mp3 | wav | opus`); `TranscribeRequest` has `audio` bytes, `contentType`, `name?`, `model?`, `language?`. `TranscribeResult` has `text`, optional `segments` (`{ start, end, text, speaker? }`) and `model`.

`createOpenAiMediaProvider` calls `/images/generations`, `/images/edits`, `/audio/speech` and `/audio/transcriptions` on `baseUrl` (default `https://api.openai.com/v1`) with a bearer token and a timeout (60 s default, abortable through `signal`). It accepts base64 or URL image answers; transcription asks for `verbose_json` and keeps the segments.

## 🧪 Testing

- `createFakeMediaProvider({ transcriptions? })`: SVG image for a prompt, synthetic audio bytes (`fake audio: <text>`), scripted transcriptions queue; `calls` and `failNext(error)`/`reset()`.
- `createFakeMediaClient({ provider? })` in `@tropicalhub/kit-media/testing`: deterministic `MediaClient` backed by the fake provider; records `calls`, `failNext(error)` and `reset()`.
- Wait for requests in `web.test.tsx` style by wrapping the `createMediaServer` `fetch` in a fake `fetch`; hooks run under happy-dom with `MediaClientProvider`.
- In tests, pass a map-backed `{ put, read }` store or `createMemoryFileStore()` from `@tropicalhub/kit-upload` to `saveMedia`/`readMedia`.

## 🧩 Pitfalls

1. **Generated bytes can be large.** Store them in `kit-upload`'s file store; do not put binary blobs in JSON responses or database text columns.
2. **Image answers may be URLs or base64.** The provider follows both; a URL is fetched with the supplied `fetch` and its type must be image.
3. **Provider methods are optional.** Check `media.generateImage`/`speech`/`transcribe` before calling on a custom provider; a missing method is a configuration issue.
4. **Never log audio, transcripts or prompts that hold personal data.** `MediaError` keeps status and cause, not the request body.
5. **Fake media is not real media.** SVG/synthetic bytes prove plumbing and storage, not generation quality.
6. **Base64 on the web route costs a third more bytes.** Raise `maxBytes` only as needed, keep the endpoint behind authentication, and store large results in `kit-upload` instead of returning them on every screen.

## 📄 License

MIT © Tropical Hub
