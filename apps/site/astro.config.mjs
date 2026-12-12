import { defineConfig } from "astro/config";

// SITE_URL is the public origin (used for absolute hreflang links) and BASE_PATH the sub-folder, such as "/th-kit" on
// GitHub Pages. Astro refuses "/" as `site`, so it stays unset until SITE_URL is given.
export default defineConfig({
  output: "static",
  ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
  base: process.env.BASE_PATH || "/",
  i18n: {
    defaultLocale: "pt-BR",
    locales: ["pt-BR", "en"],
    routing: { prefixDefaultLocale: false },
  },
});
