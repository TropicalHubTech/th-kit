import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createMediaClient, MediaClientError } from "./client.ts";
import { MediaError } from "./errors.ts";
import { createFakeMediaProvider, type MediaProvider } from "./provider.ts";
import {
  MediaClientProvider,
  useMediaClient,
  useMediaImage,
  useMediaSpeech,
  useMediaTranscribe,
  type UseMediaImage,
  type UseMediaSpeech,
  type UseMediaTranscribe,
} from "./react.ts";
import { createMediaServer, type MediaServer } from "./server.ts";
import { createFakeMediaClient } from "./testing.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

function fixture(options: { media?: MediaProvider; maxBytes?: number } = {}) {
  const media = options.media ?? createFakeMediaProvider();
  const server: MediaServer = createMediaServer({
    media,
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    authenticate: (request) => request.headers.get("x-user") === "ana",
  });
  const fetchOf = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await server.fetch(new Request(String(input), init));
    return response ?? new Response(null, { status: 404 });
  }) as typeof fetch;
  const client = createMediaClient({
    url: "http://app.test/media",
    headers: { "x-user": "ana" },
    fetch: fetchOf,
  });
  return { media, server, fetchOf, client };
}

test("the media server generates, speaks and transcribes for an authenticated request", async () => {
  const { client, fetchOf } = fixture();
  const image = await client.generateImage({
    prompt: "A vintage poster",
    size: "1024x1536",
    quality: "low",
  });
  expect(image.contentType).toBe("image/svg+xml");
  expect(new TextDecoder().decode(image.bytes)).toContain("A vintage poster");

  const edited = await client.generateImage({
    prompt: "Make it blue",
    inputImage: {
      bytes: new TextEncoder().encode("png-bytes"),
      contentType: "image/png",
      name: "poster.png",
    },
  });
  expect(edited.contentType).toBe("image/svg+xml");

  const speech = await client.speech({ text: "Hello there", format: "wav", voice: "alloy" });
  expect(speech.contentType).toBe("audio/wav");
  expect(new TextDecoder().decode(speech.bytes)).toBe("fake audio: Hello there");

  const transcript = await client.transcribe({
    audio: speech.bytes,
    contentType: speech.contentType,
    language: "pt",
  });
  expect(transcript.text).toBe(`transcript of ${speech.bytes.byteLength} bytes`);

  const anonymous = createMediaClient({ url: "http://app.test/media", fetch: fetchOf });
  await expect(anonymous.speech({ text: "hi" })).rejects.toBeInstanceOf(MediaClientError);
  await expect(anonymous.speech({ text: "hi" })).rejects.toMatchObject({
    code: "unauthenticated",
    status: 401,
  });
  const wrongType = await fetchOf("http://app.test/media", {
    method: "POST",
    headers: { "x-user": "ana", "content-type": "text/plain" },
    body: "hi",
  });
  expect(wrongType.status).toBe(415);
  const wrongMethod = await fetchOf("http://app.test/media", {
    method: "GET",
    headers: { "x-user": "ana" },
  });
  expect(wrongMethod.status).toBe(405);
  expect(await fetchOf("http://app.test/other", { method: "POST" })).toBeInstanceOf(Response);
});

test("the media server refuses invalid input and maps provider failures", async () => {
  const provider = createFakeMediaProvider();
  const { fetchOf, client } = fixture({ media: provider, maxBytes: 128 });
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    fetchOf("http://app.test/media", {
      method: "POST",
      headers: { "x-user": "ana", "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  expect((await send("{")).status).toBe(400);
  expect((await send({ action: "unknown" })).status).toBe(422);
  expect((await send({ action: "image", prompt: 12 })).status).toBe(422);
  expect((await send({ action: "speech", text: "x".repeat(200) })).status).toBe(413);
  expect(
    (
      await send({
        action: "image",
        prompt: "edit",
        inputImage: { base64: "***", contentType: "image/png" },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await send({
        action: "image",
        prompt: "edit",
        inputImage: { base64: btoa("x"), contentType: "text/plain" },
      })
    ).status,
  ).toBe(422);
  expect((await send({ action: "transcribe", audioBase64: "" })).status).toBe(422);

  provider.failNext(new MediaError("timeout", "image took too long"));
  await expect(client.generateImage({ prompt: "slow" })).rejects.toMatchObject({
    code: "timeout",
    status: 504,
  });
  provider.failNext(new MediaError("auth", "refused"));
  await expect(client.speech({ text: "hi" })).rejects.toMatchObject({
    code: "auth",
    status: 401,
  });

  const imageOnly: MediaProvider = {
    async generateImage() {
      return {
        bytes: new TextEncoder().encode("img"),
        contentType: "image/png",
        model: "only-image",
      };
    },
  };
  const unauthenticated = createMediaClient({
    url: "http://app.test/media",
    headers: { "x-user": "ana" },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) =>
      (await createMediaServer({
        media: imageOnly,
        authenticate: () => true,
      }).fetch(new Request(String(input), init))) ??
      new Response(null, { status: 404 })) as typeof fetch,
  });
  await expect(unauthenticated.speech({ text: "hi" })).rejects.toMatchObject({
    code: "configuration",
    status: 500,
  });
});

test("useMediaImage, useMediaSpeech and useMediaTranscribe drive the fake client", async () => {
  const fake = createFakeMediaClient();
  let imageHook: UseMediaImage | null = null;
  let speechHook: UseMediaSpeech | null = null;
  let transcribeHook: UseMediaTranscribe | null = null;
  function Screen() {
    imageHook = useMediaImage();
    speechHook = useMediaSpeech();
    transcribeHook = useMediaTranscribe();
    expect(useMediaClient()).toBe(fake);
    return createElement(
      "p",
      null,
      [imageHook.image?.contentType, speechHook.speech?.model, transcribeHook.transcript?.text]
        .filter(Boolean)
        .join("|") || "empty",
    );
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MediaClientProvider, { client: fake }, createElement(Screen)));
  });
  expect(host.textContent).toBe("empty");
  await act(async () => {
    expect(await imageHook!.generate({ prompt: "poster" })).toMatchObject({
      contentType: "image/svg+xml",
    });
  });
  expect(imageHook!.isGenerating).toBe(false);
  expect(imageHook!.error).toBeNull();
  await act(async () => {
    expect(await speechHook!.speak({ text: "digest" })).toMatchObject({
      contentType: "audio/mpeg",
    });
  });
  expect(speechHook!.isSpeaking).toBe(false);
  await act(async () => {
    expect(
      await transcribeHook!.transcribe({
        audio: new TextEncoder().encode("audio"),
        contentType: "audio/mpeg",
      }),
    ).toMatchObject({ text: "transcript of 5 bytes" });
  });
  expect(transcribeHook!.isTranscribing).toBe(false);
  expect(fake.calls.map((call) => call.kind)).toEqual(["image", "speech", "transcribe"]);

  await act(async () => {
    fake.failNext(new MediaClientError("unavailable", "down", 503));
    expect(await imageHook!.generate({ prompt: "again" })).toBeNull();
  });
  expect(imageHook!.error).toEqual({ code: "unavailable", detail: "down" });
  await act(async () => {
    imageHook!.clear();
    speechHook!.clear();
    transcribeHook!.clear();
  });
  expect(imageHook!.image).toBeNull();
  expect(imageHook!.error).toBeNull();
  expect(speechHook!.speech).toBeNull();
  expect(transcribeHook!.transcript).toBeNull();

  await act(async () => {
    root.unmount();
  });
});

test("useMedia* refuses to run without a MediaClientProvider", async () => {
  let thrown: unknown = null;
  function Orphan() {
    try {
      useMediaImage();
    } catch (error) {
      thrown = error;
    }
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(Orphan));
  });
  expect(String(thrown)).toContain("MediaClientProvider");
  await act(async () => {
    root.unmount();
  });
});
