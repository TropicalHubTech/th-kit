// The conformance suites of the operation contract: what every implementation (the client, the fake, a wrapper of yours) must
// keep. The CRM suite creates its own records and archives them, so it may run against a shared backend. The help desk read
// suite changes nothing and may run against a real account. The help desk write suite SENDS MESSAGES: fake accounts only.
import { describe, expect, test } from "bun:test";
import { HubspotError, type HubspotErrorKind } from "./errors.ts";
import type { Hubspot } from "./types.ts";

export interface HubspotConformanceSetup {
  /** A client for this test. Called once per test. */
  (): Promise<{ hubspot: Hubspot; cleanup?(): Promise<void> }>;
}

async function rejection(promise: Promise<unknown>): Promise<HubspotErrorKind | "resolved"> {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    if (!(error instanceof HubspotError)) throw error;
    return error.kind;
  }
}

export function runHubspotConformance(name: string, setup: HubspotConformanceSetup): void {
  describe(`hubspot conformance: ${name}`, () => {
    async function scenario(
      body: (hubspot: Hubspot, tag: string, email: (n: number) => string) => Promise<void>,
    ) {
      const made = await setup();
      const tag = `conformance${crypto.randomUUID().slice(0, 8)}`;
      try {
        await body(made.hubspot, tag, (n) => `${tag}.${n}@example.com`);
      } finally {
        await made.cleanup?.();
      }
    }

    test("create then get returns the requested properties, and null for one without value", async () => {
      await scenario(async (hubspot, tag, email) => {
        const created = await hubspot.create("contacts", {
          properties: { email: email(1), firstname: tag },
        });
        const read = await hubspot.get("contacts", created.id, {
          properties: ["firstname", "phone"],
        });
        expect(read.properties.firstname).toBe(tag);
        expect(read.properties.phone ?? null).toBeNull();
        await hubspot.archive("contacts", created.id);
      });
    });

    test("a missing or archived record is not_found, by id and by unique property", async () => {
      await scenario(async (hubspot, _tag, email) => {
        const created = await hubspot.create("contacts", { properties: { email: email(1) } });
        await hubspot.archive("contacts", created.id);
        expect(await rejection(hubspot.get("contacts", created.id))).toBe("not_found");
        expect(await rejection(hubspot.get("contacts", email(2), { idProperty: "email" }))).toBe(
          "not_found",
        );
        expect(await rejection(hubspot.update("contacts", created.id, { firstname: "x" }))).toBe(
          "not_found",
        );
      });
    });

    test("batchGet returns the records found and names the ids that are not", async () => {
      await scenario(async (hubspot, _tag, email) => {
        const created = await hubspot.create("contacts", { properties: { email: email(1) } });
        const result = await hubspot.batchGet("contacts", [email(1), email(2)], {
          idProperty: "email",
          properties: ["email"],
        });
        expect(result.records.map((record) => record.id)).toEqual([created.id]);
        expect(result.missing).toEqual([email(2)]);
        await hubspot.archive("contacts", created.id);
      });
    });

    test("upsert creates once and updates afterwards", async () => {
      await scenario(async (hubspot, _tag, email) => {
        const input = { idProperty: "email", id: email(1), properties: { firstname: "first" } };
        const first = await hubspot.upsert("contacts", input);
        const second = await hubspot.upsert("contacts", {
          ...input,
          properties: { firstname: "second" },
        });
        expect([first.created, second.created]).toEqual([true, false]);
        expect(second.id).toBe(first.id);
        const read = await hubspot.get("contacts", first.id, { properties: ["firstname"] });
        expect(read.properties.firstname).toBe("second");
        await hubspot.archive("contacts", first.id);
      });
    });

    test("a repeated unique value is refused as validation", async () => {
      await scenario(async (hubspot, _tag, email) => {
        const input = { properties: { email: email(1) } };
        const created = await hubspot.create("contacts", input);
        expect(await rejection(hubspot.create("contacts", input))).toBe("validation");
        await hubspot.archive("contacts", created.id);
      });
    });

    test("search pages through every match without repeating one", async () => {
      await scenario(async (hubspot, tag, email) => {
        const ids: string[] = [];
        for (let n = 0; n < 3; n++)
          ids.push(
            (await hubspot.create("contacts", { properties: { email: email(n), lastname: tag } }))
              .id,
          );
        const query = {
          filterGroups: [
            { filters: [{ propertyName: "lastname", operator: "EQ" as const, value: tag }] },
          ],
          limit: 2,
        };
        const page = await hubspot.search("contacts", query);
        expect(page.total).toBe(3);
        expect(page.records).toHaveLength(2);
        expect(page.nextAfter).not.toBeNull();
        const all: string[] = [];
        for await (const record of hubspot.searchAll("contacts", query)) all.push(record.id);
        expect(all.sort()).toEqual([...ids].sort());
        for (const id of ids) await hubspot.archive("contacts", id);
      });
    });

    test("associations are listed from both sides until removed", async () => {
      await scenario(async (hubspot, tag, email) => {
        const contact = await hubspot.create("contacts", { properties: { email: email(1) } });
        const company = await hubspot.create("companies", { properties: { name: tag } });
        const from = { type: "contacts", id: contact.id };
        const to = { type: "companies", id: company.id };
        await hubspot.associations.create(from, to);
        const listed = await hubspot.associations.list(from, "companies");
        expect(listed.map((association) => association.id)).toEqual([company.id]);
        const reverse = await hubspot.associations.list(to, "contacts");
        expect(reverse.map((association) => association.id)).toEqual([contact.id]);
        await hubspot.associations.remove(from, to);
        expect(await hubspot.associations.list(from, "companies")).toEqual([]);
        await hubspot.archive("contacts", contact.id);
        await hubspot.archive("companies", company.id);
      });
    });

    test("request reaches the same records and refuses a legacy path", async () => {
      await scenario(async (hubspot, _tag, email) => {
        const created = await hubspot.create("contacts", { properties: { email: email(1) } });
        const raw = await hubspot.request<{ id: string }>({
          method: "GET",
          path: `/crm/objects/2026-09/contacts/${created.id}`,
        });
        expect(raw.id).toBe(created.id);
        expect(
          await rejection(
            hubspot.request({ method: "GET", path: `/crm/v3/objects/contacts/${created.id}` }),
          ),
        ).toBe("unsupported");
        await hubspot.archive("contacts", created.id);
      });
    });
  });
}

export interface HubspotHelpDeskReadSetup {
  (): Promise<{
    hubspot: Hubspot;
    /** Threads changed since this instant are read; the account has at least one with a ticket among them. */
    since: string;
    cleanup?(): Promise<void>;
  }>;
}

/**
 * The reads of the help desk, pipelines, properties and owners. It changes nothing, so it may run against a real account,
 * which needs an inbox, a thread with a ticket and messages, a ticket pipeline and an owner with an e-mail. Its assertions
 * compare ids, types and counts only, so a failure does not print message text or addresses.
 */
export function runHubspotHelpDeskReadConformance(
  name: string,
  setup: HubspotHelpDeskReadSetup,
): void {
  describe(`hubspot help desk read conformance: ${name}`, () => {
    async function scenario(body: (hubspot: Hubspot, since: string) => Promise<void>) {
      const made = await setup();
      try {
        await body(made.hubspot, made.since);
      } finally {
        await made.cleanup?.();
      }
    }

    /** The first thread with a ticket changed since the given instant. */
    async function ticketThread(hubspot: Hubspot, since: string) {
      const page = await hubspot.conversations.threads.list({
        sort: "latestMessageTimestamp",
        latestMessageTimestampAfter: since,
        association: "TICKET",
        limit: 50,
      });
      const found = page.results.find((thread) => thread.threadAssociations?.associatedTicketId);
      if (!found) throw new Error("the account has no thread with a ticket since that instant");
      return { id: found.id, ticketId: found.threadAssociations!.associatedTicketId! };
    }

    test("the account names its portal, and lists inboxes and channel accounts that can be read one by one", async () => {
      await scenario(async (hubspot) => {
        expect(/^\d+$/.test((await hubspot.account.get()).portalId)).toBe(true);
        const inboxes = (await hubspot.conversations.inboxes.list()).results;
        expect(inboxes.length).toBeGreaterThan(0);
        expect((await hubspot.conversations.inboxes.get(inboxes[0]!.id)).id).toBe(inboxes[0]!.id);
        const accounts = (await hubspot.conversations.channelAccounts.list({ limit: 5 })).results;
        expect(accounts.length).toBeGreaterThan(0);
        const account = await hubspot.conversations.channelAccounts.get(accounts[0]!.id);
        expect(account.id).toBe(accounts[0]!.id);
        const channels = (await hubspot.conversations.channels.list()).results;
        expect(channels.length).toBeGreaterThan(0);
      });
    });

    test("a thread of a ticket is found by its ticket, and pages do not repeat", async () => {
      await scenario(async (hubspot, since) => {
        const thread = await ticketThread(hubspot, since);
        const read = await hubspot.conversations.threads.get(thread.id, { association: "TICKET" });
        expect(read.threadAssociations?.associatedTicketId).toBe(thread.ticketId);
        const ofTicket: string[] = [];
        for await (const entry of hubspot.conversations.threads.listAll({
          associatedTicketId: thread.ticketId,
        }))
          ofTicket.push(entry.id);
        expect(ofTicket).toContain(thread.id);
        const first = await hubspot.conversations.threads.list({ limit: 1 });
        if (first.nextAfter !== null) {
          const second = await hubspot.conversations.threads.list({
            limit: 1,
            after: first.nextAfter,
          });
          expect(second.results.map((entry) => entry.id)).not.toContain(first.results[0]!.id);
        }
      });
    });

    test("every entry of a thread has an id and a type, and a message can be read by id", async () => {
      await scenario(async (hubspot, since) => {
        const thread = await ticketThread(hubspot, since);
        const entries: { id: string; type: string; createdBy?: string }[] = [];
        for await (const entry of hubspot.conversations.messages.listAll(thread.id))
          entries.push(entry);
        expect(entries.length).toBeGreaterThan(0);
        expect(entries.every((entry) => entry.id !== "" && entry.type !== "UNKNOWN")).toBe(true);
        const message = entries.find((entry) => entry.type === "MESSAGE");
        if (!message) return;
        const read = await hubspot.conversations.messages.get(thread.id, message.id);
        expect([read.id, read.type]).toEqual([message.id, "MESSAGE"]);
        const content = await hubspot.conversations.messages.originalContent(thread.id, message.id);
        expect(typeof content).toBe("object");
      });
    });

    test("actors of a thread are read one by one and in batch", async () => {
      await scenario(async (hubspot, since) => {
        const thread = await ticketThread(hubspot, since);
        const { results } = await hubspot.conversations.messages.list(thread.id, { limit: 50 });
        const actorId = results.find((entry) => /^[AV]-/.test(entry.createdBy ?? ""))?.createdBy;
        if (!actorId) return;
        expect((await hubspot.conversations.actors.get(actorId)).id).toBe(actorId);
        const batch = await hubspot.conversations.actors.batchGet([actorId]);
        expect(batch.actors.map((actor) => actor.id)).toEqual([actorId]);
      });
    });

    test("ticket pipelines carry their stages and ticket properties are defined", async () => {
      await scenario(async (hubspot) => {
        const pipelines = await hubspot.pipelines.list("tickets");
        expect(pipelines.length).toBeGreaterThan(0);
        const pipeline = await hubspot.pipelines.get("tickets", pipelines[0]!.id);
        expect(pipeline.stages.map((stage) => stage.id).sort()).toEqual(
          pipelines[0]!.stages.map((stage) => stage.id).sort(),
        );
        expect(pipeline.stages.length).toBeGreaterThan(0);
        const properties = await hubspot.properties.list("tickets");
        expect(properties.some((property) => property.name === "subject")).toBe(true);
        expect((await hubspot.properties.get("tickets", "subject")).name).toBe("subject");
      });
    });

    test("owners are listed and found by their e-mail", async () => {
      await scenario(async (hubspot) => {
        const { results } = await hubspot.owners.list({ limit: 20 });
        const owner = results.find((entry) => entry.email);
        expect(owner !== undefined).toBe(true);
        const found = await hubspot.owners.list({ email: owner!.email! });
        expect(found.results.map((entry) => entry.id)).toContain(owner!.id);
      });
    });

    test("a ticket's associations agree when read with it, one by one and in batch", async () => {
      await scenario(async (hubspot, since) => {
        const { ticketId } = await ticketThread(hubspot, since);
        const ticket = await hubspot.get("tickets", ticketId, {
          properties: ["subject"],
          associations: ["companies", "contacts"],
        });
        const ticketRef = { type: "tickets", id: ticketId };
        for (const type of ["companies", "contacts"]) {
          const listed = (await hubspot.associations.list(ticketRef, type)).map((a) => a.id).sort();
          const batch = await hubspot.associations.batchList("tickets", type, [ticketId]);
          expect((batch.get(ticketId) ?? []).map((a) => a.id).sort()).toEqual(listed);
          expect([...(ticket.associations?.[type] ?? [])].sort()).toEqual(listed);
        }
        expect((await hubspot.associations.types("tickets", "companies")).length).toBeGreaterThan(
          0,
        );
      });
    });
  });
}

/** What the write suite needs in the fake account: a thread of a ticket and somebody to send as. */
export interface HelpDeskFixture {
  hubspot: Hubspot;
  threadId: string;
  channelId: string;
  channelAccountId: string;
  senderActorId: string;
  cleanup?(): Promise<void>;
}

/** The writes of the help desk. IT SENDS MESSAGES: give it fake accounts only, never an account that reaches anybody. */
export function runHubspotHelpDeskConformance(
  name: string,
  setup: () => Promise<HelpDeskFixture>,
): void {
  describe(`hubspot help desk conformance: ${name}`, () => {
    async function scenario(body: (fixture: HelpDeskFixture) => Promise<void>) {
      const made = await setup();
      try {
        await body(made);
      } finally {
        await made.cleanup?.();
      }
    }

    async function entriesOf(hubspot: Hubspot, threadId: string) {
      const found = [];
      for await (const entry of hubspot.conversations.messages.listAll(threadId)) found.push(entry);
      return found;
    }

    test("a sent message and a comment are read back apart", async () => {
      await scenario(async ({ hubspot, threadId, ...channel }) => {
        const sent = await hubspot.conversations.messages.send(threadId, {
          text: "conformance reply",
          senderActorId: channel.senderActorId,
          channelId: channel.channelId,
          channelAccountId: channel.channelAccountId,
          recipients: [
            {
              recipientField: "TO",
              deliveryIdentifiers: [{ type: "HS_EMAIL_ADDRESS", value: "visitor@example.com" }],
            },
          ],
        });
        const note = await hubspot.conversations.messages.comment(threadId, { text: "note" });
        const entries = await entriesOf(hubspot, threadId);
        const byId = new Map(entries.map((entry) => [entry.id, entry]));
        expect([byId.get(sent.id)?.type, byId.get(note.id)?.type]).toEqual(["MESSAGE", "COMMENT"]);
        expect(byId.get(sent.id)?.direction).toBe("OUTGOING");
        expect(byId.get(sent.id)?.recipients[0]?.deliveryIdentifier?.value).toBe(
          "visitor@example.com",
        );
      });
    });

    test("a thread is closed, assigned, archived and restored", async () => {
      await scenario(async ({ hubspot, threadId, senderActorId }) => {
        const { threads } = hubspot.conversations;
        expect((await threads.update(threadId, { status: "CLOSED" })).status).toBe("CLOSED");
        expect((await threads.assign(threadId, senderActorId)).assignedTo).toBe(senderActorId);
        await threads.unassign(threadId);
        expect((await threads.get(threadId)).assignedTo ?? null).toBeNull();
        await threads.archive(threadId);
        expect((await threads.list()).results.map((thread) => thread.id)).not.toContain(threadId);
        await threads.update(threadId, { archived: false });
        expect((await threads.list()).results.map((thread) => thread.id)).toContain(threadId);
      });
    });

    test("a ticket moves along the stages of a new pipeline", async () => {
      await scenario(async ({ hubspot }) => {
        const tag = `conformance${crypto.randomUUID().slice(0, 8)}`;
        const pipeline = await hubspot.pipelines.create("tickets", {
          label: tag,
          displayOrder: 1,
          stages: [{ label: "New", displayOrder: 0, metadata: { ticketState: "OPEN" } }],
        });
        const done = await hubspot.pipelines.stages.create("tickets", pipeline.id, {
          label: "Done",
          displayOrder: 1,
          metadata: { ticketState: "CLOSED" },
        });
        const renamed = await hubspot.pipelines.stages.update("tickets", pipeline.id, done.id, {
          label: "Closed",
          metadata: { ticketState: "CLOSED" },
        });
        expect(renamed.label).toBe("Closed");
        const ticket = await hubspot.create("tickets", {
          properties: {
            subject: tag,
            hs_pipeline: pipeline.id,
            hs_pipeline_stage: pipeline.stages[0]!.id,
          },
        });
        await hubspot.update("tickets", ticket.id, { hs_pipeline_stage: done.id });
        const read = await hubspot.get("tickets", ticket.id, {
          properties: ["hs_pipeline_stage"],
        });
        expect(read.properties.hs_pipeline_stage).toBe(done.id);
        await hubspot.archive("tickets", ticket.id);
      });
    });

    test("a property is created once, and a repeated name is refused", async () => {
      await scenario(async ({ hubspot }) => {
        const input = {
          name: `conformance_${crypto.randomUUID().slice(0, 8)}`,
          label: "Conformance",
          type: "string",
          fieldType: "text",
          groupName: "ticketinformation",
        } as const;
        await hubspot.properties.create("tickets", input);
        expect((await hubspot.properties.get("tickets", input.name)).label).toBe(input.label);
        expect(await rejection(hubspot.properties.create("tickets", input))).toBe("validation");
      });
    });

    test("a private file is uploaded, its content downloaded and read as a stream", async () => {
      await scenario(async ({ hubspot }) => {
        const content = new TextEncoder().encode("conformance content");
        const file = await hubspot.files.upload({
          content,
          fileName: "conformance.txt",
          folderPath: "/conformance",
          access: "PRIVATE",
        });
        expect((await hubspot.files.get(file.id)).extension).toBe("txt");
        const downloaded = await hubspot.files.download(file.id);
        expect(new TextDecoder().decode(downloaded.content)).toBe("conformance content");
        expect(await rejection(hubspot.files.download(file.id, { maxBytes: 3 }))).toBe(
          "validation",
        );
        const { url } = await hubspot.files.signedUrl(file.id);
        const streamed: Uint8Array[] = [];
        for await (const chunk of hubspot.files.readSigned(url)) streamed.push(chunk);
        expect(new TextDecoder().decode(Buffer.concat(streamed))).toBe("conformance content");
        const tooLarge = (async () => {
          for await (const _chunk of hubspot.files.readSigned(url, { maxBytes: 3 }));
        })();
        expect(await rejection(tooLarge)).toBe("validation");
      });
    });
  });
}
