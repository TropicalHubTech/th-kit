"use client";
// Thin React/Next.js hooks over `createMediaClient`: image, speech and transcription calls with loading/error state.
// No visual component; the screen uses its own primitives and design tokens.
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import type { MediaClient } from "./client.ts";
import type { ImageResult, SpeechResult, TranscribeResult } from "./provider.ts";

export type { MediaClient };

const MediaContext = createContext<MediaClient | null>(null);

export function MediaClientProvider(props: {
  client: MediaClient;
  children?: ReactNode;
}): ReactElement {
  return createElement(MediaContext.Provider, { value: props.client }, props.children);
}

export function useMediaClient(): MediaClient {
  const client = useContext(MediaContext);
  if (client === null)
    throw new Error("useMedia* needs a <MediaClientProvider client={...}> above it");
  return client;
}

export interface MediaErrorState {
  code: string;
  detail?: string;
}

const errorOf = (error: unknown): MediaErrorState => {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = String((error as { code: unknown }).code);
    const message = error instanceof Error ? error.message : undefined;
    return { code, ...(message === undefined || message === code ? {} : { detail: message }) };
  }
  return { code: "unavailable", ...(error instanceof Error ? { detail: error.message } : {}) };
};

function useActiveCall(): { current: AbortController | null } {
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort(new DOMException("unmounted", "AbortError"));
    },
    [],
  );
  return active;
}

export interface UseMediaImage {
  image: ImageResult | null;
  isGenerating: boolean;
  error: MediaErrorState | null;
  generate(input: Parameters<MediaClient["generateImage"]>[0]): Promise<ImageResult | null>;
  clear(): void;
}

export function useMediaImage(): UseMediaImage {
  const client = useMediaClient();
  const [image, setImage] = useState<ImageResult | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<MediaErrorState | null>(null);
  const active = useActiveCall();
  return {
    image,
    isGenerating,
    error,
    async generate(input) {
      active.current?.abort(new DOMException("superseded", "AbortError"));
      const controller = new AbortController();
      active.current = controller;
      setIsGenerating(true);
      setError(null);
      try {
        const result = await client.generateImage(input, { signal: controller.signal });
        if (active.current === controller) setImage(result);
        return result;
      } catch (caught) {
        if (active.current === controller && !controller.signal.aborted) {
          setError(errorOf(caught));
        }
        return null;
      } finally {
        if (active.current === controller) {
          active.current = null;
          setIsGenerating(false);
        }
      }
    },
    clear() {
      active.current?.abort(new DOMException("cleared", "AbortError"));
      active.current = null;
      setImage(null);
      setError(null);
      setIsGenerating(false);
    },
  };
}

export interface UseMediaSpeech {
  speech: SpeechResult | null;
  isSpeaking: boolean;
  error: MediaErrorState | null;
  speak(input: Parameters<MediaClient["speech"]>[0]): Promise<SpeechResult | null>;
  clear(): void;
}

export function useMediaSpeech(): UseMediaSpeech {
  const client = useMediaClient();
  const [speech, setSpeech] = useState<SpeechResult | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [error, setError] = useState<MediaErrorState | null>(null);
  const active = useActiveCall();
  return {
    speech,
    isSpeaking,
    error,
    async speak(input) {
      active.current?.abort(new DOMException("superseded", "AbortError"));
      const controller = new AbortController();
      active.current = controller;
      setIsSpeaking(true);
      setError(null);
      try {
        const result = await client.speech(input, { signal: controller.signal });
        if (active.current === controller) setSpeech(result);
        return result;
      } catch (caught) {
        if (active.current === controller && !controller.signal.aborted) {
          setError(errorOf(caught));
        }
        return null;
      } finally {
        if (active.current === controller) {
          active.current = null;
          setIsSpeaking(false);
        }
      }
    },
    clear() {
      active.current?.abort(new DOMException("cleared", "AbortError"));
      active.current = null;
      setSpeech(null);
      setError(null);
      setIsSpeaking(false);
    },
  };
}

export interface UseMediaTranscribe {
  transcript: TranscribeResult | null;
  isTranscribing: boolean;
  error: MediaErrorState | null;
  transcribe(input: Parameters<MediaClient["transcribe"]>[0]): Promise<TranscribeResult | null>;
  clear(): void;
}

export function useMediaTranscribe(): UseMediaTranscribe {
  const client = useMediaClient();
  const [transcript, setTranscript] = useState<TranscribeResult | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<MediaErrorState | null>(null);
  const active = useActiveCall();
  return {
    transcript,
    isTranscribing,
    error,
    async transcribe(input) {
      active.current?.abort(new DOMException("superseded", "AbortError"));
      const controller = new AbortController();
      active.current = controller;
      setIsTranscribing(true);
      setError(null);
      try {
        const result = await client.transcribe(input, { signal: controller.signal });
        if (active.current === controller) setTranscript(result);
        return result;
      } catch (caught) {
        if (active.current === controller && !controller.signal.aborted) {
          setError(errorOf(caught));
        }
        return null;
      } finally {
        if (active.current === controller) {
          active.current = null;
          setIsTranscribing(false);
        }
      }
    },
    clear() {
      active.current?.abort(new DOMException("cleared", "AbortError"));
      active.current = null;
      setTranscript(null);
      setError(null);
      setIsTranscribing(false);
    },
  };
}
