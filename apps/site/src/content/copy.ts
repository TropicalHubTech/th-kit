import { KITS, type Language } from "./kits";

/** The words of the site around the kits. Kit texts live in `kits.ts`. */
export const COPY = {
  en: {
    title: "THKit: the hard parts of your app, already built",
    headline: ["The hard parts", "of your app,", "already built."],
    lead: `Login, background jobs, live screens, drafts, uploads, AI: ${KITS.length} open-source packages for Bun and TypeScript. Install only the ones you need.`,
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Select and copy",
    ask: "What do you need to do?",
    end: "Take only the piece you need.",
    seeOnGithub: "See it on GitHub",
    license: "MIT licensed. Made in Brazil by Tropical Hub.",
    back: "All kits",
    care: "What it takes care of",
    install: "Install",
    sample: "In code",
    next: "Next kit",
    homeLabel: "THKit, start of the page",
    languageLabel: "Language",
    missing: "This page does not exist.",
  },
  pt: {
    title: "THKit: o difícil do seu app, já pronto",
    headline: ["O difícil", "do seu app,", "já pronto."],
    lead: `Login, tarefas em segundo plano, telas ao vivo, rascunhos, arquivos, IA: ${KITS.length} pacotes de código aberto para Bun e TypeScript. Instale só os que precisar.`,
    copy: "Copiar",
    copied: "Copiado",
    copyFailed: "Selecione e copie",
    ask: "O que você precisa fazer?",
    end: "Leve só o pedaço de que você precisa.",
    seeOnGithub: "Ver no GitHub",
    license: "Licença MIT. Feito no Brasil pela Tropical Hub.",
    back: "Todos os kits",
    care: "Do que ele cuida",
    install: "Instalar",
    sample: "No código",
    next: "Próximo kit",
    homeLabel: "THKit, início da página",
    languageLabel: "Idioma",
    missing: "Esta página não existe.",
  },
} as const satisfies Record<Language, object>;

export const REPOSITORY_URL = "https://github.com/TropicalHubTech/th-kit";
