"use client";
// The thin hook over the quick sign-in client.
import { useEffect, useSyncExternalStore } from "react";
import type {
  QuickSignInClient,
  QuickSignInPerson,
  QuickSignInSnapshot,
} from "./quick-sign-in-client.ts";

export interface QuickSignIn<
  Person extends QuickSignInPerson = QuickSignInPerson,
> extends QuickSignInSnapshot<Person> {
  search(query: string): void;
  enter(accountId: string): Promise<void>;
  /** Reads the list again, after `failed`. */
  reload(): Promise<void>;
}

/**
 * Who may be chosen, the search, what is loading, what went wrong and entering. Draw it with your own components. Keep `client` out
 * of the render (a module constant, or `useState(() => createQuickSignInClient(...))`).
 */
export function useQuickSignIn<Person extends QuickSignInPerson>(
  client: QuickSignInClient<Person>,
): QuickSignIn<Person> {
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    if (client.getSnapshot().status === "loading") void client.load();
  }, [client]);
  return { ...snapshot, search: client.search, enter: client.enter, reload: client.load };
}
