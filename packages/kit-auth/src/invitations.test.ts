import { expect, test } from "bun:test";
import { AuthDeclarationError } from "./errors.ts";
import { defineInvitations, createMemoryInvitationStore } from "./invitations.ts";
import { runInvitationConformance } from "./invitations-testing.ts";

runInvitationConformance("memory", async () => ({ store: createMemoryInvitationStore() }));

test("a validity outside what makes sense fails at boot and says the fix", () => {
  const store = createMemoryInvitationStore();
  expect(() => defineInvitations({ store, validityMs: 0 })).toThrow(AuthDeclarationError);
  expect(() => defineInvitations({ store, validityMs: 1.5 })).toThrow(/validityMs/);
  expect(() => defineInvitations({ store, retainMs: -1 })).toThrow(/retainMs/);
});
