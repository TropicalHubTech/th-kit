# @tropicalhub/kit-media

## 0.2.0

### Minor Changes

- 12a0aa8: Added `@tropicalhub/kit-media`: one `MediaProvider` contract for image generation/editing, text-to-speech and transcription, an OpenAI-dialect provider (images, speech, transcriptions with segments), a deterministic fake provider, typed `MediaError`s and `saveMedia`/`readMedia` helpers compatible with `kit-upload` file stores. The web surface ships with it: authenticated JSON routes (`createMediaServer`), a framework-free client (`createMediaClient`, `MediaClientError`), React/Next.js hooks (`MediaProvider`, `useMediaImage`, `useMediaSpeech`, `useMediaTranscribe`, `"use client"`) and `createFakeMediaClient` for UI tests.
