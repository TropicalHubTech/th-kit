// What a real workspace showed about edits: `edited.ts` has whole seconds, so it can neither name nor order two edits of one second,
// and a parent is sent again, unchanged, when a reply under it is deleted. No edit is lost and none is told twice.
import { describe, expect, test } from "bun:test";
import { createTestWorld } from "./testing.ts";

interface Payload {
  event_id: string;
  event: {
    event_ts: string;
    message: { text: string; edited?: { ts: string }; files?: { id: string; mode: string }[] };
    previous_message?: unknown;
  };
}

async function edited() {
  const world = await createTestWorld();
  const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
  const session = await world.slack.session(alice.id, "owner-alice");
  const sent = await session.send({ channel: "CGEN1", text: "first" });
  const edit = async (text: string) => {
    await session.edit({ channel: "CGEN1", ts: sent.ts, text });
    await world.settle();
    return world.fake.emitted().at(-1)!.payload as unknown as Payload;
  };
  let followUps = 0;
  /** The event Slack would send next about the same message, later in the same second. */
  const next = async (from: Payload, change: (payload: Payload) => void) => {
    const payload = structuredClone(from);
    followUps += 1;
    payload.event_id = `${from.event_id}-${followUps}`;
    payload.event.event_ts = `${from.event.event_ts.split(".")[0]}.${999_000 + followUps}`;
    change(payload);
    await world.slack.listener.accept("A1", payload);
    await world.settle();
  };
  const edits = () => world.delivered.filter((item) => item.change === "edited");
  return { world, edit, next, edits };
}

describe("edits of one second", () => {
  test("each is delivered, with its own delivery id", async () => {
    const { world, edit, edits } = await edited();
    await edit("second");
    await edit("third");
    expect(edits().map((item) => item.message?.text)).toEqual(["second", "third"]);
    expect(new Set(edits().map((item) => item.message?.editedTs)).size).toBe(1);
    expect(new Set(edits().map((item) => item.deliveryId)).size).toBe(2);
    await world.stop();
  });

  test("a parent sent again with nothing changed is not an edit again", async () => {
    const { world, edit, next, edits } = await edited();
    const last = await edit("second");
    await next(last, (payload) => {
      payload.event.previous_message = payload.event.message;
    });
    expect(edits()).toHaveLength(1);
    await world.stop();
  });

  test("a file that stopped being available in an edited message is told", async () => {
    const { world, edit, next, edits } = await edited();
    const last = await edit("second");
    const withFile = (mode: string) => (payload: Payload) => {
      payload.event.previous_message = structuredClone(payload.event.message);
      payload.event.message.files = [{ id: "F1", mode }];
    };
    await next(last, withFile("hosted"));
    await next(last, (payload) => {
      payload.event.message.files = [{ id: "F1", mode: "tombstone" }];
      payload.event.previous_message = {
        ...payload.event.message,
        files: [{ id: "F1", mode: "hosted" }],
      };
    });
    expect(edits().at(-1)?.message?.files[0]?.isUnavailable).toBe(true);
    await world.stop();
  });

  test("an edit that follows a change without an edit mark in the same second is delivered", async () => {
    const { world, edit, next, edits } = await edited();
    const last = await edit("second");
    // What a link preview looks like: the message again, without `edited`.
    await next(last, (payload) => {
      delete payload.event.message.edited;
      payload.event.previous_message = payload.event.message;
    });
    await next(last, (payload) => {
      payload.event.message.text = "third";
    });
    expect(edits().at(-1)?.message?.text).toBe("third");
    await world.stop();
  });
});
