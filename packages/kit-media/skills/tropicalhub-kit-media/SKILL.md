---
name: tropicalhub-kit-media
description: Builds generative media with @tropicalhub/kit-media. Use when code imports "@tropicalhub/kit-media", or the user asks to generate or edit images, turn text into speech, transcribe audio, store generated media through kit-upload, or call media from a browser or React screen. Covers MediaProvider, createOpenAiMediaProvider, createFakeMediaProvider, generateImage, speech, transcribe, saveMedia, readMedia, MediaError, the web server/client route and React/Next.js hooks.
---

# @tropicalhub/kit-media

One contract for generated media: image generation/editing, text-to-speech and transcription. The provider is swappable (OpenAI-dialect or deterministic fake), failures are typed `MediaError`s, and `saveMedia`/`readMedia` work with any `kit-upload` `FileStore`.

## Use it

```ts
import { createOpenAiMediaProvider, saveMedia, type MediaFileStore } from "@tropicalhub/kit-media";

const media = createOpenAiMediaProvider({
  apiKey: process.env.OPENAI_API_KEY ?? "",
  defaultImageModel: "gpt-image-1",
  defaultSpeechModel: "tts-1",
  defaultTranscriptionModel: "whisper-1",
});

const image = await media.generateImage!({ prompt: "A poster of Lisbon", size: "1024x1024" });
await saveMedia(fileStore as MediaFileStore, "poster-1", image);
const speech = await media.speech!({ text: "Weekly digest", voice: "alloy", format: "mp3" });
const transcript = await media.transcribe!({
  audio: speech.bytes,
  contentType: speech.contentType,
});
```

- `generateImage({ prompt, model?, size?, quality?, inputImage?, mask? })`; passing `inputImage` edits instead of generating.
- `speech({ text, model?, voice?, format? })` (`mp3 | wav | opus`).
- `transcribe({ audio, contentType, name?, model?, language? })` returns `{ text, segments?, model }`.
- `createFakeMediaProvider()` for tests: deterministic SVG/audio bytes, scripted `transcriptions`, `calls`, `failNext`, `reset`.
- `saveMedia(store, fileId, { bytes, contentType })` / `readMedia(store, fileId)` for `kit-upload` file stores.

## Web surface

- Server route: `createMediaServer({ media, authenticate, path?, maxBytes?, onError? })` from `@tropicalhub/kit-media/server`. Mount in `Bun.serve` or a Next.js route handler; `authenticate` returns true to allow, false/null answers 401. JSON actions `image`, `speech`, `transcribe`; media returns as base64. The provider key stays on the server.
- Headless client: `createMediaClient({ url, headers?, fetch? })` from `@tropicalhub/kit-media/client` with `generateImage`, `speech`, `transcribe` (optional `{ signal }`); failures are `MediaClientError` with `code` and `status`.
- React/Next.js hooks from `@tropicalhub/kit-media/react`: `MediaClientProvider`, `useMediaClient`, `useMediaImage`, `useMediaSpeech`, `useMediaTranscribe`. Each hook gives the result, loading flag, `error`, an action and `clear()`; no visual component, so the screen uses its own primitives.
- UI tests: `createFakeMediaClient()` from `@tropicalhub/kit-media/testing` records calls and scripts errors without a server.

## Pitfalls

- Provider methods are optional: check `media.generateImage`/`speech`/`transcribe` exists on a custom provider.
- Empty prompt/text/audio and a missing model are refused before the network call (`invalid_input`/`configuration`).
- Store binary bytes in a file store, never in JSON or text columns; never log audio, transcripts or prompts with personal data.
- `MediaError` has `code` (`configuration`, `invalid_input`, `auth`, `timeout`, `unavailable`, `invalid_response`) and `status` when known.
- Fake media proves plumbing and storage, not generation quality.
- On the web route, keep `maxBytes` small, require authentication and never expose the provider key to the browser; base64 inflates payloads and large results belong in the file store.
