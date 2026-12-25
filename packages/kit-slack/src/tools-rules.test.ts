// What a model is told by the tools: a window that does not pretend to be whole, and a reason for every failure that reveals nothing
// about somebody else's conversation.
import { describe, expect, test } from "bun:test";
import { runTool, type ToolDefinition } from "@tropicalhub/kit-tools";
import { createTestWorld, type TestWorld } from "./testing.ts";
import { createSlackReadTools, createSlackWriteTools } from "./tools.ts";

const tool = (tools: ToolDefinition[], name: string) => {
  const found = tools.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};
const alice = { principal: "owner-alice" };
const bob = { principal: "owner-bob" };

async function world(): Promise<TestWorld> {
  const created = await createTestWorld();
  await created.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
  await created.connect({ appId: "A1", userId: "UBOB", ownerId: "owner-bob" });
  return created;
}

describe("a window of recent messages", () => {
  test("it is complete when it reached the start, and says apart that thread replies were not read", async () => {
    const created = await world();
    created.fake.backdate({ channel: "CGEN1", user: "UBOB", text: "parent" });
    created.fake.backdate({ channel: "CGEN1", user: "UCAROL", text: "other" });
    const read = createSlackReadTools(created.slack);
    const result = await runTool(tool(read, "slack_read_recent"), { channel: "CGEN1" }, alice);
    expect(result).toMatchObject({
      ok: true,
      output: { complete: true, cuts: [], threadsRead: false },
    });
    // The threads of the window are not checked: that is no reason to call the window cut.
    const parent = created.fake.messagesOf("CGEN1")[0]?.ts as string;
    created.fake.backdate({ channel: "CGEN1", user: "UCAROL", text: "reply", threadTs: parent });
    expect(
      await runTool(tool(read, "slack_read_recent"), { channel: "CGEN1" }, alice),
    ).toMatchObject({ output: { complete: true, threadsRead: false } });
    await created.stop();
  });

  test("a window that is shorter than the history is incomplete, for that reason", async () => {
    const created = await world();
    for (let index = 0; index < 5; index++)
      created.fake.backdate({ channel: "CGEN1", user: "UBOB", text: `m${index}` });
    const result = await runTool(
      tool(createSlackReadTools(created.slack), "slack_read_recent"),
      { channel: "CGEN1", limit: 2 },
      alice,
    );
    expect(result).toMatchObject({
      ok: true,
      output: { complete: false, cuts: [{ reason: "page_cap" }], threadsRead: false },
    });
    await created.stop();
  });
});

describe("what a tool says when it fails", () => {
  const readsOf = (id: string) =>
    [
      ["slack_get_conversation", { channel: id }],
      ["slack_read_recent", { channel: id }],
      ["slack_read_thread", { channel: id, threadTs: "1700000000.000100" }],
      ["slack_read_around", { channel: id, ts: "1700000000.000100" }],
      ["slack_get_permalink", { channel: id, ts: "1700000000.000100" }],
    ] as const;

  test("another person's private channel, one that does not exist, a paused connection and one not heard all read the same", async () => {
    const created = await world();
    const read = createSlackReadTools(created.slack);
    const answers = async (context: { principal: string }, id: string) =>
      Promise.all(
        readsOf(id).map(([name, input]) =>
          runTool(tool(read, name), input, context).then((result) => JSON.stringify(result)),
        ),
      );
    // Bob is not in GPRIV1 (alice and carol are); GNOPE9 does not exist.
    const theirs = await answers(bob, "GPRIV1");
    const missing = await answers(bob, "GNOPE9");
    expect(theirs).toEqual(missing);
    expect(JSON.parse(theirs[0] as string)).toEqual({
      ok: true,
      output: { error: { reason: "not_readable", message: expect.any(String) } },
    });
    expect(theirs.join()).not.toMatch(/GPRIV1|secret|GNOPE9/);
    // Alice's own conversation, once she paused, or when she hears something else, says the same and nothing more.
    await created.slack.connections.setListening(
      (await created.slack.connections.listByOwner("owner-alice"))[0]!.id,
      "owner-alice",
      { kinds: ["public_channel"] },
    );
    expect(await answers(alice, "GPRIV1")).toEqual(theirs);
    await created.slack.connections.pause(
      (await created.slack.connections.listByOwner("owner-alice"))[0]!.id,
      "owner-alice",
    );
    expect(await answers(alice, "CGEN1")).toEqual(theirs);
    await created.stop();
  });

  test("a lack of the permission for that kind of conversation reads the same too, so the kind of a hidden conversation is not told", async () => {
    const created = await createTestWorld();
    await created.connect({
      appId: "A1",
      userId: "UBOB",
      ownerId: "owner-bob",
      capabilities: ["public_channels"],
    });
    const recent = tool(createSlackReadTools(created.slack), "slack_read_recent");
    const hidden = await runTool(recent, { channel: "GPRIV1" }, bob);
    const missing = await runTool(recent, { channel: "GNOPE9" }, bob);
    expect(hidden).toEqual(missing);
    await created.stop();
  });

  test("a wait, a token Slack refuses, an invalid id, Slack down and no connection each have their own reason", async () => {
    const created = await world();
    const recent = tool(createSlackReadTools(created.slack), "slack_read_recent");
    const reasonOf = async (input: object, context = alice) => {
      const result = await runTool(recent, input, context);
      return result.ok
        ? (result.output as { error?: { reason: string; retryAfterMs?: number } }).error
        : null;
    };
    // Two workspaces and none named, and an id that is not one.
    await created.connect({ appId: "A2", userId: "UALICE", ownerId: "owner-alice" });
    expect(await reasonOf({ channel: "CGEN1" })).toMatchObject({ reason: "invalid_input" });
    expect(
      await runTool(
        tool(createSlackWriteTools(created.slack), "slack_send_message"),
        { channel: "not an id", text: "x", workspace: "T1" },
        alice,
      ),
    ).toMatchObject({ output: { status: "failed", error: { reason: "invalid_input" } } });
    expect(await reasonOf({ channel: "CGEN1" }, { principal: "owner-nobody" })).toMatchObject({
      reason: "not_connected",
    });
    created.fake.failNext({ method: "conversations.info", status: 429, retryAfterSeconds: 3_600 });
    expect(await reasonOf({ channel: "CGEN1", workspace: "T1" })).toMatchObject({
      reason: "rate_limited",
      retryAfterMs: 3_600_000,
    });
    created.fake.advance(3_600_000);
    created.fake.failNext({ method: "conversations.info", status: 500, times: 10 });
    expect(await reasonOf({ channel: "CGEN1", workspace: "T1" })).toMatchObject({
      reason: "unavailable",
    });
    await created.stop();

    // A token Slack no longer accepts needs the person to connect again.
    const revoked = await world();
    revoked.fake.failNext({ method: "conversations.info", error: "token_revoked" });
    expect(
      await runTool(
        tool(createSlackReadTools(revoked.slack), "slack_read_recent"),
        { channel: "CGEN1" },
        alice,
      ),
    ).toMatchObject({ output: { error: { reason: "reconnect" } } });
    await revoked.stop();
  });

  test("a text Slack would refuse for its size is refused as too long, not as a bad id", async () => {
    const created = await world();
    const send = tool(createSlackWriteTools(created.slack), "slack_send_message");
    const result = await runTool(send, { channel: "CGEN1", text: "a".repeat(4_001) }, alice, {
      explain: true,
    });
    expect(result).toMatchObject({ ok: false, problems: ["$.text: too long"] });
    // Escaping makes it longer than what was typed.
    const escaped = await runTool(send, { channel: "CGEN1", text: "&".repeat(4_000) }, alice);
    expect(JSON.stringify(escaped)).toContain("the text is too long");
    await created.stop();
  });

  test("a write that fails says why instead of 'failed', and never repeats what Slack said", async () => {
    const created = await world();
    const send = tool(createSlackWriteTools(created.slack), "slack_send_message");
    const result = await runTool(send, { channel: "GPRIV1", text: "hello" }, bob);
    expect(result).toMatchObject({
      ok: true,
      output: { status: "failed", channel: null, ts: null, error: { reason: "not_readable" } },
    });
    expect(JSON.stringify(result)).not.toContain("GPRIV1");
    await created.stop();
  });
});
