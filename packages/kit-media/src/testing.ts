import type { MediaClient } from "./client.ts";
import type { ImageResult, SpeechResult, TranscribeResult } from "./provider.ts";
import { createFakeMediaProvider, type MediaProvider } from "./provider.ts";

export {
  createFakeMediaProvider,
  createOpenAiMediaProvider,
  type FakeMediaProvider,
  type MediaProvider,
  type OpenAiMediaOptions,
} from "./provider.ts";
export {
  saveMedia,
  readMedia,
  type MediaFileStore,
  type StoredMedia,
  type ReadMedia,
} from "./store.ts";

export interface FakeMediaClient extends MediaClient {
  readonly calls: { kind: "image" | "speech" | "transcribe"; input: unknown }[];
  failNext(error: Error): void;
  reset(): void;
}

/** Deterministic client for UI tests: answers from the fake provider and records every call. */
export function createFakeMediaClient(options: { provider?: MediaProvider } = {}): FakeMediaClient {
  const provider = options.provider ?? createFakeMediaProvider();
  const calls: { kind: "image" | "speech" | "transcribe"; input: unknown }[] = [];
  const failures: Error[] = [];
  const take = () => {
    const failure = failures.shift();
    if (failure) throw failure;
  };
  return {
    calls,
    failNext(error) {
      failures.push(error);
    },
    reset() {
      calls.length = 0;
      failures.length = 0;
    },
    async generateImage(input): Promise<ImageResult> {
      calls.push({ kind: "image", input: structuredClone(input) });
      take();
      if (!provider.generateImage)
        throw new Error("fake media client: provider has no generateImage");
      return provider.generateImage(input);
    },
    async speech(input): Promise<SpeechResult> {
      calls.push({ kind: "speech", input: structuredClone(input) });
      take();
      if (!provider.speech) throw new Error("fake media client: provider has no speech");
      return provider.speech(input);
    },
    async transcribe(input): Promise<TranscribeResult> {
      calls.push({ kind: "transcribe", input: structuredClone(input) });
      take();
      if (!provider.transcribe) throw new Error("fake media client: provider has no transcribe");
      return provider.transcribe(input);
    },
  };
}
