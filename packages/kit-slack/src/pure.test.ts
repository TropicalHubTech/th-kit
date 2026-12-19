// What needs no Slack: the text syntax, the request signature, the manifest and the declarations.
import { describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import { SlackDeclarationError } from "./errors.ts";
import { parseEvent } from "./events.ts";
import { defineListening, listenRefusal } from "./listening.ts";
import { createTransport } from "./transport.ts";
import { createAppManifest } from "./manifest.ts";
import { compareTs } from "./messages.ts";
import { scopesFor } from "./scopes.ts";
import {
  computeSlackSignature,
  urlVerificationChallenge,
  verifySlackRequest,
} from "./signature.ts";
import { escapeMrkdwn, parseSlackText, resolveSlackText } from "./text.ts";
import { createTestWorld } from "./testing.ts";
import { createSlackWriteTools } from "./tools.ts";

describe("text", () => {
  test("only the three control characters are escaped, ampersand first", () => {
    expect(escapeMrkdwn("a & <b> &amp;")).toBe("a &amp; &lt;b&gt; &amp;amp;");
  });

  test("received text is read as the documentation describes: channel, user, group, special, date and link", () => {
    const text =
      "hi <@U1|ann> in <#C1|general> <!subteam^S1|@team> <!here> <!date^1700000000^{date}|Nov 14> see <https://example.test/a?x=1&amp;y=2|the doc> &lt;ok&gt;";
    expect(parseSlackText(text).map((token) => token.type)).toEqual([
      "text",
      "user",
      "text",
      "channel",
      "text",
      "user_group",
      "text",
      "special",
      "text",
      "date",
      "text",
      "link",
      "text",
    ]);
    const resolved = resolveSlackText(text);
    expect(resolved.text).toBe(
      "hi @ann in #general @team @here Nov 14 see the doc (https://example.test/a?x=1&y=2) <ok>",
    );
    expect(resolved.userIds).toEqual(["U1"]);
    expect(resolved.channelIds).toEqual(["C1"]);
    expect(resolved.links).toEqual([{ url: "https://example.test/a?x=1&y=2", label: "the doc" }]);
    expect(resolveSlackText("<@U9> <#C9>", { user: () => "Zed", channel: () => "ops" }).text).toBe(
      "@Zed #ops",
    );
  });

  test("timestamps compare as numbers with their microseconds", () => {
    expect(compareTs("1700000000.000100", "1700000000.000099")).toBe(1);
    expect(compareTs("999.5", "1000.000000")).toBe(-1);
    expect(compareTs("1.1", "1.100000")).toBe(0);
  });
});

describe("request signature", () => {
  const secret = "test-signing-secret";
  const body = '{"type":"event_callback"}';
  const timestamp = "1700000000";
  const now = () => 1_700_000_100_000;
  const signature = computeSlackSignature({ body, timestamp }, secret);

  test("a request signed with the secret, a few minutes old, is valid", () => {
    expect(signature).toMatch(/^v0=[0-9a-f]{64}$/);
    expect(verifySlackRequest({ body, signature, timestamp }, secret, { now })).toEqual({
      valid: true,
    });
  });

  test("a changed body, a wrong secret, a missing header or an old timestamp is not", () => {
    expect(verifySlackRequest({ body: body + " ", signature, timestamp }, secret, { now })).toEqual(
      { valid: false, reason: "bad_signature" },
    );
    expect(verifySlackRequest({ body, signature, timestamp }, "other", { now })).toEqual({
      valid: false,
      reason: "bad_signature",
    });
    expect(verifySlackRequest({ body, signature: null, timestamp }, secret, { now })).toEqual({
      valid: false,
      reason: "missing_signature",
    });
    expect(verifySlackRequest({ body, signature, timestamp: null }, secret, { now })).toEqual({
      valid: false,
      reason: "missing_timestamp",
    });
    expect(
      verifySlackRequest({ body, signature, timestamp }, secret, {
        now: () => 1_700_000_000_000 + 6 * 60_000,
      }),
    ).toEqual({ valid: false, reason: "stale_timestamp" });
    expect(verifySlackRequest({ body, signature: "v0=short", timestamp }, secret, { now })).toEqual(
      { valid: false, reason: "bad_signature" },
    );
  });

  test("the URL verification challenge is read from its payload only", () => {
    expect(urlVerificationChallenge({ type: "url_verification", challenge: "abc" })).toBe("abc");
    expect(urlVerificationChallenge({ type: "event_callback", challenge: "abc" })).toBeNull();
    expect(urlVerificationChallenge(null)).toBeNull();
  });
});

describe("declarations", () => {
  test("the manifest asks for exactly the scopes and events of the capabilities", () => {
    const manifest = createAppManifest({
      name: "Listener",
      capabilities: ["public_channels", "direct_messages", "send"],
      redirectUrls: ["https://example.test/callback"],
      tokenRotation: true,
    });
    expect(manifest.oauth_config.scopes.user).toEqual(
      scopesFor(["public_channels", "direct_messages", "send"]),
    );
    expect(manifest.oauth_config.scopes).not.toHaveProperty("bot");
    expect(manifest).not.toHaveProperty("features");
    // The events of the capabilities, the ones that tell when access to a conversation changes, and the two lifecycle events:
    // always, even when no capability listens.
    expect(manifest.settings.event_subscriptions.user_events).toEqual(
      expect.arrayContaining([
        "message.channels",
        "message.im",
        "member_left_channel",
        "channel_id_changed",
        "tokens_revoked",
        "app_uninstalled",
      ]),
    );
    expect(
      createAppManifest({
        name: "Sender",
        capabilities: ["send"],
        redirectUrls: ["https://a.test/c"],
      }).settings.event_subscriptions.user_events,
    ).toEqual(["tokens_revoked", "app_uninstalled"]);
    expect(manifest.settings).toMatchObject({
      socket_mode_enabled: true,
      token_rotation_enabled: true,
      org_deploy_enabled: false,
    });
    expect(() =>
      createAppManifest({
        name: "x".repeat(36),
        capabilities: [],
        redirectUrls: ["https://a.test/c"],
      }),
    ).toThrow(SlackDeclarationError);
    expect(() =>
      createAppManifest({ name: "ok", capabilities: [], redirectUrls: ["http://a.test/c"] }),
    ).toThrow(SlackDeclarationError);
    expect(() =>
      createAppManifest({
        name: "ok",
        capabilities: [],
        redirectUrls: ["https://a.test/c"],
        socketMode: false,
      }),
    ).toThrow(SlackDeclarationError);
  });

  test("an empty channel list hears nothing, and cannot be declared", () => {
    expect(() => defineListening({ kinds: ["private_channel"], channels: [] })).toThrow(
      SlackDeclarationError,
    );
    const connection = {
      id: "A1:T1:UALICE",
      appId: "A1",
      teamId: "T1",
      slackUserId: "UALICE",
      ownerId: "o",
      status: "active" as const,
      scopes: ["groups:history"],
      listening: { kinds: ["private_channel" as const], channels: [] },
      createdAt: 0,
      version: 1,
    };
    expect(listenRefusal(connection, { id: "G1", kind: "private_channel" })).toBe(
      "channel_not_heard",
    );
  });

  test("a write answered with a body that says nothing may have been applied", async () => {
    const transport = createTransport({ fetch: async () => new Response("", { status: 200 }) });
    await expect(
      transport.call({
        method: "chat.postMessage",
        token: "t",
        access: "write",
        limiterKey: "k",
        params: {},
      }),
    ).rejects.toMatchObject({ kind: "unknown_outcome" });
    await expect(
      transport.call({
        method: "conversations.info",
        token: "t",
        access: "read",
        limiterKey: "k2",
        params: {},
      }),
    ).rejects.not.toMatchObject({ kind: "unknown_outcome" });
  });

  test("a failure of the network keeps its kind and nothing of the request", async () => {
    const transport = createTransport({
      fetch: async () => {
        throw new TypeError("connect failed https://slack.com/api/x?channel=GSECRET");
      },
      maxAttempts: 1,
    });
    const failure = await transport
      .call({
        method: "conversations.info",
        token: "t",
        access: "read",
        limiterKey: "k",
        params: {},
      })
      .catch((error: unknown) => error as Error);
    expect(JSON.stringify([String(failure), String(failure.cause)])).not.toContain("GSECRET");
  });

  test("a listening declaration refuses what it cannot mean", () => {
    expect(defineListening({ kinds: ["im", "im"], directPeers: ["UBOB"] })).toEqual({
      kinds: ["im"],
      directPeers: ["UBOB"],
    });
    expect(() => defineListening({ kinds: ["channel" as never] })).toThrow(SlackDeclarationError);
    expect(() => defineListening({ kinds: ["im"], directPeers: ["bob"] })).toThrow(
      SlackDeclarationError,
    );
  });
});

describe("events", () => {
  const base = {
    type: "event_callback",
    event_id: "Ev1",
    event_context: "ctx",
    is_ext_shared_channel: false,
  };
  test("an edit and a deletion are keyed by what changed, so a repeat has the same key", () => {
    const edit = parseEvent({
      ...base,
      event: {
        type: "message",
        subtype: "message_changed",
        channel: "C1",
        message: { ts: "1.000001", text: "b", edited: { ts: "2.000001" } },
      },
    });
    expect(edit).toMatchObject({
      type: "message",
      change: "edited",
      key: "edited:C1:1.000001:2.000001",
    });
    const gone = parseEvent({
      ...base,
      event: { type: "message", subtype: "message_deleted", channel: "C1", deleted_ts: "1.000001" },
    });
    expect(gone).toMatchObject({ change: "deleted", ts: "1.000001", key: "deleted:C1:1.000001" });
  });

  test("a join, an unknown payload and a message without a ts are ignored", () => {
    expect(
      parseEvent({
        ...base,
        event: { type: "message", subtype: "channel_join", channel: "C1", ts: "1.1" },
      }),
    ).toBeNull();
    expect(parseEvent({ type: "url_verification" })).toBeNull();
    expect(parseEvent({ ...base, event: { type: "message", channel: "C1" } })).toBeNull();
  });
});

describe("tools", () => {
  test("a write that may have happened comes back as unknown_outcome, so the model reads before sending again", async () => {
    const world = await createTestWorld();
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const tools = createSlackWriteTools(world.slack);
    const send = tools.find((tool) => tool.name === "slack_send_message");
    if (!send) throw new Error("tool missing");
    world.fake.failNext({ method: "chat.postMessage", network: true, applied: true });
    expect(
      await runTool(send, { channel: "CGEN1", text: "hello" }, { principal: "owner-alice" }),
    ).toEqual({
      ok: true,
      output: { status: "unknown_outcome", channel: null, ts: null },
    });
    const done = await runTool(
      send,
      { channel: "CGEN1", text: "again" },
      { principal: "owner-alice" },
    );
    expect(done).toMatchObject({ ok: true, output: { status: "done", channel: "CGEN1" } });
    expect(tools.map((tool) => tool.name)).toEqual([
      "slack_send_message",
      "slack_edit_message",
      "slack_delete_message",
      "slack_add_reaction",
    ]);
    await world.stop();
  });
});
