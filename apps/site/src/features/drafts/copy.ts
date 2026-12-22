import type { Language } from "../../content/kits";

export const FORM_COPY = {
  en: {
    alt: "A text typed on the computer is kept. The tab closes and the text is there on the phone.",
    title: "Return request",
    lines: ["One mug came with a chip", "on the handle. Can you send", "another one?"],
    keptHere: "Kept in this browser",
    keptThere: "Kept in your account",
    resume: "Continue where you stopped",
    send: "Send",
  },
  pt: {
    alt: "Um texto digitado no computador fica guardado. A aba fecha e o texto está no celular.",
    title: "Pedido de troca",
    lines: ["Uma caneca veio lascada", "na alça. Vocês podem", "enviar outra?"],
    keptHere: "Guardado neste navegador",
    keptThere: "Guardado na sua conta",
    resume: "Continue de onde parou",
    send: "Enviar",
  },
} as const satisfies Record<Language, object>;
