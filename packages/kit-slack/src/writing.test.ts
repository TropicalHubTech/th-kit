// Sending, files and reading around: the rules a write must keep, and what a read says when it was cut.
import { describe, expect, test } from "bun:test";
import type { Caller } from "./caller.ts";
import { downloadFile, uploadFile } from "./files.ts";
import { emptyMarker, trackThread } from "./reading.ts";
import { mrkdwn, slackText } from "./text.ts";
import { createTestWorld } from "./testing.ts";
import type { SlackFileRef } from "./messages.ts";

async function alice() {
  const world = await createTestWorld();
  const connection = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
  const session = await world.slack.session(connection.id, "owner-alice");
  return { world, session, connection };
}
const callsTo = (world: Awaited<ReturnType<typeof alice>>["world"], method: string) =>
  world.fake.calls().filter((call) => call.method === method).length;

describe("sending", () => {
  test("a write whose answer is lost is never repeated", async () => {
    const { world, session } = await alice();
    world.fake.failNext({ method: "chat.postMessage", network: true, applied: true });
    await expect(session.send({ channel: "CGEN1", text: "once" })).rejects.toMatchObject({
      kind: "unknown_outcome",
    });
    expect(callsTo(world, "chat.postMessage")).toBe(1);
    expect(
      world.fake.messagesOf("CGEN1").filter((message) => message.text === "once"),
    ).toHaveLength(1);
    world.fake.failNext({ method: "chat.postMessage", status: 500 });
    await expect(session.send({ channel: "CGEN1", text: "twice" })).rejects.toMatchObject({
      kind: "unknown_outcome",
    });
    expect(callsTo(world, "chat.postMessage")).toBe(2);
    await world.stop();
  });

  test("a 429 is waited for and the same write is sent again", async () => {
    const { world, session } = await alice();
    const before = world.fake.now();
    world.fake.failNext({ method: "chat.postMessage", status: 429, retryAfterSeconds: 4 });
    await session.send({ channel: "CGEN1", text: "patient" });
    expect(callsTo(world, "chat.postMessage")).toBe(2);
    expect(world.fake.now() - before).toBeGreaterThanOrEqual(4_000);
    expect(
      world.fake.messagesOf("CGEN1").filter((message) => message.text === "patient"),
    ).toHaveLength(1);
    await world.stop();
  });

  test("a text Slack would cut, or an empty one, is refused before anything is sent", async () => {
    const { world, session } = await alice();
    await expect(
      session.send({ channel: "CGEN1", text: "x".repeat(40_001) }),
    ).rejects.toMatchObject({ kind: "validation" });
    await expect(session.send({ channel: "CGEN1", text: "   " })).rejects.toMatchObject({
      kind: "validation",
    });
    expect(callsTo(world, "chat.postMessage")).toBe(0);
    await world.stop();
  });

  test("what is written in a template is escaped, and a mention built with the helpers is not", async () => {
    const { world, session } = await alice();
    const hostile = "<!channel> <@UBOB|x> & more";
    await session.send({
      channel: "CGEN1",
      text: mrkdwn`hello ${hostile}, meet ${slackText.user("UBOB")}`,
    });
    const last = world.fake.messagesOf("CGEN1").at(-1);
    expect(last?.text).toBe("hello &lt;!channel&gt; &lt;@UBOB|x&gt; &amp; more, meet <@UBOB>");
    expect(() => slackText.user("bob; drop")).toThrow();
    expect(() => slackText.link("javascript:alert(1)")).toThrow();
    await world.stop();
  });

  test("a direct message is opened and sent in, and a thread reply goes to its thread", async () => {
    const { world, session } = await alice();
    const sent = await session.sendDirect({ userIds: ["UCAROL"], text: "hi carol" });
    expect(sent.channelId).toBe("DAC1");
    const parent = await session.send({ channel: "CGEN1", text: "parent" });
    const reply = await session.send({ channel: "CGEN1", text: "reply", threadTs: parent.ts });
    expect(
      world.fake.messagesOf("CGEN1").find((message) => message.ts === reply.ts)?.threadTs,
    ).toBe(parent.ts);
    await expect(session.sendDirect({ userIds: [], text: "nobody" })).rejects.toThrow();
    await world.stop();
  });

  test("the bot sends only when the app was installed with one", async () => {
    const { world, session } = await alice();
    await expect(
      session.send({ channel: "CGEN1", text: "as bot", as: "bot" }),
    ).rejects.toMatchObject({ kind: "unsupported" });
    await world.stop();
  });
});

describe("files", () => {
  test("a lost answer on the last step of an upload is unknown_outcome and the step is not repeated", async () => {
    const { world, session } = await alice();
    world.fake.failNext({ method: "files.completeUploadExternal", network: true });
    await expect(
      session.upload({ filename: "a.txt", bytes: new TextEncoder().encode("x"), channel: "CGEN1" }),
    ).rejects.toMatchObject({ kind: "unknown_outcome" });
    expect(callsTo(world, "files.completeUploadExternal")).toBe(1);
    await world.stop();
  });

  test("bytes that Slack did not take leave nothing shared and complete nothing", async () => {
    const { world, session } = await alice();
    const real = world.fake.fetch;
    const broken = {
      transport: {
        fetch: async (url: string, init: RequestInit) =>
          url.includes("/upload/") ? new Response("no", { status: 500 }) : real(url, init),
      },
    };
    const caller = {
      ...(session as unknown as { connection: unknown }),
      call: async () => ({}),
      ...broken,
    } as unknown as Caller;
    // A caller whose first step answers an upload address and whose byte step fails.
    const stub = {
      ...caller,
      call: async (method: string) =>
        method === "files.getUploadURLExternal"
          ? { ok: true, file_id: "F1", upload_url: "https://files.slack.com/upload/v1/x" }
          : { ok: true },
    } as unknown as Caller;
    await expect(
      uploadFile(stub, { filename: "a.txt", bytes: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ kind: "unavailable" });
    await expect(
      uploadFile(
        {
          ...stub,
          call: async () => ({ ok: true, file_id: "F1", upload_url: "https://evil.example/u" }),
        } as unknown as Caller,
        { filename: "a", bytes: new Uint8Array([1]) },
      ),
    ).rejects.toMatchObject({ kind: "unavailable" });
    await world.stop();
  });

  const file: SlackFileRef = {
    id: "F1",
    name: "doc.txt",
    mimeType: "text/plain",
    size: 5,
    isExternal: false,
    isUnavailable: false,
    urlPrivate: "https://files.slack.com/files-pri/F1/doc.txt",
    urlPrivateDownload: null,
    permalink: null,
  };
  const callerWith = (fetchStub: (url: string, init: RequestInit) => Promise<Response>) =>
    ({
      userToken: async () => "xoxp-secret",
      transport: { fetch: fetchStub },
    }) as unknown as Caller;

  test("the token goes to the first host only, a redirect is followed by hand, and to a foreign host it is refused", async () => {
    const seen: { url: string; authorization: string | null }[] = [];
    const caller = callerWith(async (url, init) => {
      seen.push({ url, authorization: new Headers(init.headers).get("authorization") });
      if (url === "https://files.slack.com/files-pri/F1/doc.txt")
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.slack-edge.com/x" },
        });
      return new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
    });
    const downloaded = await downloadFile(caller, file);
    expect(new TextDecoder().decode(downloaded.bytes)).toBe("hello");
    expect(seen).toEqual([
      { url: "https://files.slack.com/files-pri/F1/doc.txt", authorization: "Bearer xoxp-secret" },
      { url: "https://cdn.slack-edge.com/x", authorization: null },
    ]);
    const hostile = callerWith(
      async () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }),
    );
    await expect(downloadFile(hostile, file)).rejects.toMatchObject({ kind: "unsupported" });
    const downgrade = callerWith(
      async () =>
        new Response(null, { status: 302, headers: { location: "http://files.slack.com/x" } }),
    );
    await expect(downloadFile(downgrade, file)).rejects.toMatchObject({ kind: "unsupported" });
  });

  test("the size limit holds on the announced length, on the stream, and on the size Slack gave", async () => {
    const announced = callerWith(
      async () => new Response("x", { status: 200, headers: { "content-length": "999999" } }),
    );
    await expect(
      downloadFile(announced, { ...file, size: null }, { maxBytes: 100 }),
    ).rejects.toMatchObject({ isTooLarge: true });
    const streamed = callerWith(async () => new Response("y".repeat(500), { status: 200 }));
    await expect(
      downloadFile(streamed, { ...file, size: null }, { maxBytes: 100 }),
    ).rejects.toMatchObject({ isTooLarge: true });
    await expect(
      downloadFile(streamed, { ...file, size: 500 }, { maxBytes: 100 }),
    ).rejects.toMatchObject({ isTooLarge: true });
  });

  test("a remote file, a hidden file and a sign-in page are not handed over as files", async () => {
    const never = callerWith(async () => {
      throw new Error("must not be fetched");
    });
    await expect(downloadFile(never, { ...file, isExternal: true })).rejects.toMatchObject({
      kind: "unsupported",
    });
    await expect(downloadFile(never, { ...file, isUnavailable: true })).rejects.toMatchObject({
      kind: "not_found",
    });
    const login = callerWith(
      async () =>
        new Response("<html>sign in</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    );
    await expect(downloadFile(login, file)).rejects.toMatchObject({ kind: "forbidden" });
  });
});

describe("a read that says what it did not do", () => {
  test("a Retry-After longer than the caller waits is a cut with the time, and the marker stays", async () => {
    const { world, session } = await alice();
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "waiting" });
    world.fake.failNext({
      method: "conversations.history",
      status: 429,
      retryAfterSeconds: 3_600,
      times: 10,
    });
    const read = await session.read("CGEN1", { marker: emptyMarker() });
    expect(read.complete).toBe(false);
    expect(read.cuts).toEqual([{ reason: "rate_limited", retryAfterMs: 3_600_000 }]);
    expect(read.marker.readUntil).toBeNull();
    await world.stop();
  });

  test("more threads than the cap says how many were not checked", async () => {
    const { world, session } = await alice();
    const first = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "thread one" });
    const second = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "thread two" });
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "r1", threadTs: first });
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "r2", threadTs: second });
    const read = await session.read("CGEN1", { marker: emptyMarker(), maxThreads: 1 });
    expect(read.cuts).toEqual([{ reason: "thread_cap", detail: "1" }]);
    expect(read.threads).toEqual({ checked: 1, tracked: 2 });
    await world.stop();
  });

  test("a thread read says whether it came whole, and the context around a message is adjacent", async () => {
    const { world, session } = await alice();
    const parent = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "parent" });
    for (let index = 0; index < 5; index++)
      world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: `m${index}` });
    world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "reply", threadTs: parent });
    const thread = await session.thread("CGEN1", parent);
    expect(thread.messages.map((message) => message.text)).toEqual(["parent", "reply"]);
    expect(thread.complete).toBe(true);
    const messages = (await session.read("CGEN1")).messages;
    const middle = messages.find((message) => message.text === "m2");
    const around = await session.around("CGEN1", middle?.ts ?? "", { before: 1, after: 1 });
    expect(around.messages.map((message) => message.text)).toEqual(["m1", "m2", "m3"]);
    await world.stop();
  });

  test("a tracked thread whose replies Slack cannot give is reported, not forgotten", async () => {
    const { world, session } = await alice();
    const parent = world.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "parent" });
    world.fake.failNext({ method: "conversations.replies", status: 500, times: 10 });
    const read = await session.read("CGEN1", { marker: trackThread(emptyMarker(), parent) });
    expect(read.cuts.map((cut) => cut.reason)).toEqual(["unavailable"]);
    expect(read.marker.threads[parent]).toBe("0");
    await world.stop();
  });

  test("a channel's flags say external and whether it has guests, and the guest check admits when it cannot know", async () => {
    const world = await createTestWorld();
    world.fake.addUser({ id: "UGUEST", teamId: "T1", name: "guest", isGuest: true });
    world.fake.addConversation({
      id: "CWITHGUEST",
      teamId: "T1",
      kind: "public_channel",
      name: "x",
      members: ["UALICE", "UGUEST"],
    });
    world.fake.addConversation({
      id: "CEXT",
      teamId: "T1",
      kind: "public_channel",
      name: "ext",
      members: ["UALICE"],
      externalTeams: ["T2"],
    });
    const connection = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
    });
    const session = await world.slack.session(connection.id, "owner-alice");
    expect(await session.conversation("CWITHGUEST", { checkGuests: true })).toMatchObject({
      hasGuests: true,
      isExternal: false,
    });
    expect(await session.conversation("CGEN1", { checkGuests: true })).toMatchObject({
      hasGuests: false,
    });
    expect(await session.conversation("CEXT")).toMatchObject({
      isExternal: true,
      isShared: true,
      hasGuests: "unknown",
    });
    world.fake.failNext({ method: "users.info", status: 500, times: 100 });
    expect(await session.conversation("CGEN1", { checkGuests: true })).toMatchObject({
      hasGuests: "unknown",
    });
    await world.stop();
  });
});
