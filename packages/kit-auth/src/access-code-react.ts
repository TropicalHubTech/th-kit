"use client";
// The thin hook over the access code client.
import { useSyncExternalStore } from "react";
import type { AccessCodeClient, AccessCodeSnapshot } from "./access-code-client.ts";

export interface AccessCodeForm extends AccessCodeSnapshot {
  submit(code: string): Promise<boolean>;
  clearError(): void;
}

/**
 * What is being sent, the wait, what went wrong and sending. Draw it with your own components. Keep `client` out of the render (a
 * module constant, or `useState(() => createAccessCodeClient())`).
 */
export function useAccessCode(client: AccessCodeClient): AccessCodeForm {
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  return { ...snapshot, submit: client.submit, clearError: client.clearError };
}
