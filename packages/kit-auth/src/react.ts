"use client";
// Thin hooks over the client: the state lives in the client, React only subscribes.
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";
import type { AuthClient, AuthSnapshot } from "./auth-client.ts";

const AuthContext = createContext<AuthClient | null>(null);

/** Makes the client available and asks the server once who is signed in. */
export function AuthProvider(props: { client: AuthClient; children?: ReactNode }): ReactElement {
  const { client } = props;
  useEffect(() => {
    if (client.getSnapshot().state.status === "unknown") void client.load();
  }, [client]);
  return createElement(AuthContext.Provider, { value: client }, props.children);
}

export function useAuthClient(): AuthClient {
  const client = useContext(AuthContext);
  if (!client)
    throw new Error(
      "useAuthClient: no AuthProvider above. Wrap the tree: <AuthProvider client={client}>.",
    );
  return client;
}

/** The current state, pending action and latest refusal; the actions are on `useAuthClient()`. */
export function useAuth(): AuthSnapshot {
  const client = useAuthClient();
  return useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
}
