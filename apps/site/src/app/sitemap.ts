import type { MetadataRoute } from "next";
import { KITS } from "../content/kits";
import { SITE_URL } from "../lib/metadata";
import { LANGUAGES, pathOf } from "../lib/routes";

export default function sitemap(): MetadataRoute.Sitemap {
  const absolute = (path: string) => new URL(path, SITE_URL).href;
  return [null, ...KITS.map((kit) => kit.slug)].flatMap((slug) =>
    LANGUAGES.map((language) => ({
      url: absolute(pathOf(language, slug)),
      alternates: {
        languages: {
          en: absolute(pathOf("en", slug)),
          "pt-BR": absolute(pathOf("pt", slug)),
        },
      },
    })),
  );
}
