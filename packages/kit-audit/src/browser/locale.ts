import type { RequestLocale } from "../core/index.ts";
import { requestPtBR } from "../core/locale/pt-br.ts";

/** Sentences the browser adapter writes, one member per kind of line. The core has its own locale; this one covers browser facts. */
export type BrowserLocale = RequestLocale & {
  /** Line for a click; `label` is the accessible name, or the test id when there is no name. */
  clicked: (label: string, testId: string, disabled: boolean) => string;
  /** Line for an uncaught JavaScript error; `location` is a short `file:line` or empty. */
  jsError: (message: string, location: string) => string;
  /** Line for a promise rejected with no handler. */
  unhandledRejection: (message: string) => string;
  /** Text used when an error carries no message. */
  noMessage: string;
  /** Line written when the connection drops. */
  offline: string;
  /** Line written when the connection returns. */
  online: string;
  /** Line written when the tab goes to the background. */
  backgrounded: string;
  /** Line written when the tab returns to the foreground. */
  foregrounded: string;
  /** Line written when the page is closed or left. */
  leftScreen: string;
  /** Line for a navigation; `path` has no query or hash. */
  navigated: (path: string) => string;
  /** Line for a script, image or stylesheet that did not load (path only, never the query). */
  resourceFailed: (resource: "script" | "image" | "stylesheet", path: string) => string;
  /** Line for a task that blocked the main thread, with its duration in ms. */
  longTask: (ms: number) => string;
  /** Line written when a span starts. */
  spanStarted: (label: string) => string;
  /** Line written when a span ends, with its duration in ms. */
  spanFinished: (label: string, ms: number) => string;
  /** Line written when a span throws, with its duration and error message. */
  spanFailed: (label: string, ms: number, message: string) => string;
  /** Line for a component whose rendering threw. */
  componentFailed: (component: string, message: string) => string;
  /** Line for the "opened the screen" event; `subject` is a caller phrase such as "deal 123", may be empty. */
  sessionOpened: (info: {
    subject: string;
    screen: string;
    uiScale: number | undefined;
    userAgent: string;
  }) => string;
  /** Name used when the browser cannot be identified from the user agent. */
  unknownBrowser: string;
};

/** Default browser locale: Brazilian Portuguese. */
export const browserPtBR: BrowserLocale = {
  clicked: (label, testId, disabled) =>
    `clicou em "${label}"${testId ? ` [${testId}]` : ""}${disabled ? " (desabilitado)" : ""}`,
  jsError: (message, location) => `erro de JavaScript: ${message}${location}`,
  unhandledRejection: (message) => `promessa rejeitada sem tratamento: ${message}`,
  noMessage: "sem mensagem",
  offline: "sem conexão com a internet",
  online: "conexão voltou",
  backgrounded: "aba foi para segundo plano",
  foregrounded: "aba voltou ao primeiro plano",
  leftScreen: "saiu da tela",
  navigated: (path) => `navegou para ${path}`,
  resourceFailed: (resource, path) =>
    `falha ao carregar ${resource === "script" ? "script" : resource === "image" ? "imagem" : "folha de estilo"}: ${path}`,
  longTask: (ms) => `tarefa longa bloqueou a tela por ${ms} ms`,
  spanStarted: (label) => `início: ${label}`,
  spanFinished: (label, ms) => `fim: ${label} (${ms} ms)`,
  spanFailed: (label, ms, message) =>
    `falhou: ${label} (${ms} ms)${message ? ` · ${message}` : ""}`,
  componentFailed: (component, message) => `erro no componente ${component}: ${message}`,
  sessionOpened: ({ subject, screen, uiScale, userAgent }) =>
    [
      `abriu a tela${subject ? ` · ${subject}` : ""}`,
      screen ? `janela ${screen}` : "",
      uiScale && uiScale !== 1 ? `escala ${uiScale}` : "",
      userAgent,
    ]
      .filter(Boolean)
      .join(" · "),
  ...requestPtBR,
  unknownBrowser: "navegador",
};
