import { describe, expect, test } from "bun:test";
import {
  createFakeMediaProvider,
  createOpenAiMediaProvider,
  MediaError,
  readMedia,
  saveMedia,
  type MediaFileStore,
} from "./index.ts";

describe("fake media provider", () => {
  test("generates SVG, synthetic speech and deterministic transcriptions", async () => {
    const fake = createFakeMediaProvider({
      transcriptions: [
        {
          text: "hello world",
          model: "fake/transcription",
          segments: [{ start: 0, end: 1, text: "hello" }],
        },
      ],
    });
    const image = await fake.generateImage!({ prompt: "a cat" });
    expect(image.contentType).toBe("image/svg+xml");
    expect(new TextDecoder().decode(image.bytes)).toContain("a cat");
    const speech = await fake.speech!({ text: "hello", format: "wav" });
    expect(speech.contentType).toBe("audio/wav");
    expect(new TextDecoder().decode(speech.bytes)).toContain("hello");
    const transcript = await fake.transcribe!({
      audio: new Uint8Array([1, 2, 3]),
      contentType: "audio/mpeg",
    });
    expect(transcript).toEqual({
      text: "hello world",
      model: "fake/transcription",
      segments: [{ start: 0, end: 1, text: "hello" }],
    });
    const fallback = await fake.transcribe!({
      audio: new Uint8Array([1, 2]),
      contentType: "audio/mpeg",
    });
    expect(fallback.text).toBe("transcript of 2 bytes");
    expect(fake.calls.map((call) => call.kind)).toEqual([
      "image",
      "speech",
      "transcribe",
      "transcribe",
    ]);
    fake.failNext(new Error("down"));
    await expect(fake.generateImage!({ prompt: "x" })).rejects.toThrow("down");
  });

  test("media helpers save and read in any FileStore-shaped store", async () => {
    const files = new Map<string, { bytes: Uint8Array; type: string }>();
    const store: MediaFileStore = {
      async put(fileId, bytes, contentType) {
        files.set(fileId, { bytes: new Uint8Array(bytes), type: contentType ?? "" });
      },
      async read(fileId) {
        const found = files.get(fileId);
        return found ? new Blob([new Uint8Array(found.bytes)], { type: found.type }) : null;
      },
    };
    const media = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" };
    expect(await saveMedia(store, "img-1", media)).toEqual({
      fileId: "img-1",
      bytes: 3,
      contentType: "image/png",
    });
    expect(await readMedia(store, "img-1")).toMatchObject({
      fileId: "img-1",
      bytes: 3,
      contentType: "image/png",
      data: new Uint8Array([1, 2, 3]),
    });
    expect(await readMedia(store, "missing")).toBeNull();
    await expect(saveMedia(store, "", media)).rejects.toThrow("fileId");
  });
});

describe("OpenAI-dialect media provider", () => {
  test("sends image, speech and transcription requests and parses their answers", async () => {
    const seen: {
      url: string;
      method?: string | undefined;
      auth?: string | null | undefined;
      body?: unknown;
    }[] = [];
    const provider = createOpenAiMediaProvider({
      apiKey: "secret",
      baseUrl: "https://gateway.test/v1/",
      defaultImageModel: "img-1",
      defaultSpeechModel: "speech-1",
      defaultTranscriptionModel: "whisper-1",
      fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
        const text = String(url);
        if (text.endsWith("/images/generations")) {
          seen.push({
            url: text,
            method: init?.method,
            auth: new Headers(init?.headers).get("authorization"),
            body: JSON.parse(String(init?.body)),
          });
          return Response.json({ model: "img-1", data: [{ b64_json: btoa("png-bytes") }] });
        }
        if (text.endsWith("/images/edits")) {
          seen.push({
            url: text,
            method: init?.method,
            auth: new Headers(init?.headers).get("authorization"),
          });
          return Response.json({ data: [{ b64_json: btoa("edited") }] });
        }
        if (text.endsWith("/audio/speech")) {
          seen.push({ url: text, body: JSON.parse(String(init?.body)) });
          return new Response(new Uint8Array([9, 8, 7]), {
            headers: { "content-type": "audio/wav" },
          });
        }
        if (text.endsWith("/audio/transcriptions")) {
          seen.push({ url: text, method: init?.method });
          return Response.json({
            text: "hello",
            model: "whisper-1",
            segments: [{ start: 0, end: 1.2, text: "hello", speaker: "A" }],
          });
        }
        return new Response("no", { status: 404 });
      }) as typeof fetch,
    });
    const generated = await provider.generateImage!({
      prompt: "a cat",
      size: "1024x1024",
      quality: "high",
    });
    expect(generated).toEqual({
      bytes: new TextEncoder().encode("png-bytes"),
      contentType: "image/png",
      model: "img-1",
    });
    expect(seen[0]).toMatchObject({
      url: "https://gateway.test/v1/images/generations",
      auth: "Bearer secret",
      body: { model: "img-1", prompt: "a cat", size: "1024x1024", quality: "high" },
    });
    const edited = await provider.generateImage!({
      prompt: "make it blue",
      inputImage: { bytes: new Uint8Array([1]), contentType: "image/png" },
    });
    expect(edited.bytes).toEqual(new TextEncoder().encode("edited"));

    const speech = await provider.speech!({ text: "hi", format: "wav" });
    expect(speech.contentType).toBe("audio/wav");
    expect(new Uint8Array(speech.bytes)).toEqual(new Uint8Array([9, 8, 7]));

    const transcript = await provider.transcribe!({
      audio: new Uint8Array([1, 2]),
      contentType: "audio/mpeg",
      language: "pt",
    });
    expect(transcript).toEqual({
      text: "hello",
      model: "whisper-1",
      segments: [{ start: 0, end: 1.2, text: "hello", speaker: "A" }],
    });

    const unauthorized = createOpenAiMediaProvider({
      apiKey: "k",
      defaultImageModel: "m",
      fetch: (async () => new Response("no", { status: 401 })) as unknown as typeof fetch,
    });
    await expect(unauthorized.generateImage!({ prompt: "x" })).rejects.toMatchObject({
      code: "auth",
    });
    await expect(provider.generateImage!({ prompt: " " })).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(() => createOpenAiMediaProvider({ apiKey: "", defaultImageModel: "m" })).toThrow(
      MediaError,
    );
  });
});
