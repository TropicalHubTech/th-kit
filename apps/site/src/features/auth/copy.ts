import type { Language } from "../../content/kits";

export const DOORS_COPY = {
  en: {
    alt: "The same code is sent from two windows at the same moment. Only one gets in.",
    code: "Your code",
    wait: "Sign in",
    sending: "Checking",
    signedIn: "Signed in",
    refused: "This code no longer works",
  },
  pt: {
    alt: "O mesmo código é enviado de duas janelas no mesmo instante. Só uma entra.",
    code: "Seu código",
    wait: "Entrar",
    sending: "Conferindo",
    signedIn: "Entrou",
    refused: "Este código não vale mais",
  },
} as const satisfies Record<Language, object>;
