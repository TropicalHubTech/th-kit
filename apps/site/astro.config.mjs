import { defineConfig, fontProviders } from "astro/config";

const fontFile = (path) => `./node_modules/${path}`;

// SITE_URL is the public origin (used for absolute hreflang links) and BASE_PATH the sub-folder, such as "/th-kit" on
// GitHub Pages. Astro refuses "/" as `site`, so it stays unset until SITE_URL is given.
export default defineConfig({
  output: "static",
  ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
  base: process.env.BASE_PATH || "/",
  // Feature components style ui primitives through the `class` prop; the class strategy carries the scope with it.
  scopedStyleStrategy: "class",
  i18n: {
    defaultLocale: "pt-BR",
    locales: ["pt-BR", "en"],
    routing: { prefixDefaultLocale: false },
  },
  // Self-hosted files from @fontsource; Astro generates metric-matched fallbacks so the swap does not move the layout.
  fonts: [
    {
      name: "Montserrat",
      cssVariable: "--font-montserrat",
      provider: fontProviders.local(),
      fallbacks: ["sans-serif"],
      options: {
        variants: [
          {
            src: [
              fontFile("@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2"),
            ],
            weight: "100 900",
            style: "normal",
          },
        ],
      },
    },
    {
      name: "Open Sans",
      cssVariable: "--font-open-sans",
      provider: fontProviders.local(),
      fallbacks: ["sans-serif"],
      options: {
        variants: [
          {
            src: [
              fontFile("@fontsource-variable/open-sans/files/open-sans-latin-wght-normal.woff2"),
            ],
            weight: "300 800",
            style: "normal",
          },
        ],
      },
    },
    {
      name: "Arimo",
      cssVariable: "--font-arimo",
      provider: fontProviders.local(),
      fallbacks: ["sans-serif"],
      options: {
        variants: [
          {
            src: [fontFile("@fontsource/arimo/files/arimo-latin-400-italic.woff2")],
            weight: 400,
            style: "italic",
          },
        ],
      },
    },
    {
      name: "JetBrains Mono",
      cssVariable: "--font-jetbrains-mono",
      provider: fontProviders.local(),
      fallbacks: ["monospace"],
      options: {
        variants: [
          {
            src: [
              fontFile(
                "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
              ),
            ],
            weight: "100 800",
            style: "normal",
          },
        ],
      },
    },
  ],
});
