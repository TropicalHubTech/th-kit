// The conformance suite of the operation contract: what every implementation (the client, the fake, a wrapper of yours) must
// keep. It creates its own records with unique values and archives them, so it may run against a shared backend.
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
