import type { Language } from "../../content/kits";

export const END_COPY = {
  en: {
    end: "Take only the piece you need.",
    seeOnGithub: "See it on GitHub",
    license: "MIT licensed. Made in Brazil by Tropical Hub.",
  },
  pt: {
    end: "Leve só o pedaço de que você precisa.",
    seeOnGithub: "Ver no GitHub",
    license: "Licença MIT. Feito no Brasil pela Tropical Hub.",
  },
} as const satisfies Record<Language, object>;
