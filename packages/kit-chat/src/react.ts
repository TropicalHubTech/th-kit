"use client";
// Thin React hooks over the headless controller: the state and every rule live in `createChatController`. No visual component:
// how a message, a tool run and an approval look stays in the application.
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import type { ChatClientResult } from "./client.ts";
import type { ChatController, ChatControllerState } from "./controller.ts";

export type { ChatController, ChatControllerState };

const ChatContext = createContext<ChatController | null>(null);

export function ChatProvider(props: {
  controller: ChatController;
  children?: ReactNode;
}): ReactElement {
  return createElement(ChatContext.Provider, { value: props.controller }, props.children);
}

export function useChatController(): ChatController {
  const controller = useContext(ChatContext);
  if (controller === null)
    throw new Error("useChat needs a <ChatProvider controller={...}> above it");
  return controller;
}

export interface UseChatResult {
  state: ChatControllerState;
  send: (
    text: string,
    options?: { conversationId?: string; reference?: string; signal?: AbortSignal },
  ) => Promise<ChatClientResult>;
  decide: (
    decisions: Parameters<ChatController["decide"]>[0],
    options?: { signal?: AbortSignal },
  ) => Promise<ChatClientResult>;
  cancel: () => void;
  open: (conversationId: string, options?: { signal?: AbortSignal }) => Promise<void>;
  reset: () => void;
}

export function useChat(): UseChatResult {
  const controller = useChatController();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  return {
    state,
    send: controller.send,
    decide: controller.decide,
    cancel: controller.cancel,
    open: controller.open,
    reset: controller.reset,
  };
}

/** Opens a conversation (or clears the state for a new one) and returns the same chat actions. */
export function useChatConversation(conversationId: string | null): UseChatResult {
  const controller = useChatController();
  const chat = useChat();
  useEffect(() => {
    if (conversationId === null) {
      if (controller.getState().conversation !== null) controller.reset();
      return;
    }
    if (controller.getState().conversation?.id !== conversationId)
      void controller.open(conversationId);
  }, [controller, conversationId]);
  return chat;
}
