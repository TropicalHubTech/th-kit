import type { Metadata, Viewport } from "next";
import { COPY } from "../content/copy";
import { KITS, type Language } from "../content/kits";
import { LANGUAGES, pathOf } from "./routes";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
export const SITE_NAME = "THKit";

export const viewport: Viewport = { themeColor: "#10312B" };

export const titleOf = (language: Language, slug: string | null): string =>
  slug ? `${slug}, ${SITE_NAME}` : COPY[language].title;

function descriptionOf(language: Language, slug: string | null): string {
  const text = KITS.find((kit) => kit.slug === slug)?.text[language];
  return text ? `${text.line} ${text.about}` : COPY[language].lead;
}

/** The one Open Graph image of a language, made at build by the `social-card` route. */
const socialImageOf = (language: Language) => ({
  url: `/social-card/${language}`,
  width: 1200,
  height: 630,
  alt: COPY[language].title,
});

export function pageMetadata(language: Language, slug: string | null): Metadata {
  const title = titleOf(language, slug);
  const description = descriptionOf(language, slug);
  const alternates = Object.fromEntries(
    LANGUAGES.map((other) => [other === "pt" ? "pt-BR" : other, pathOf(other, slug)]),
  );
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: {
      canonical: pathOf(language, slug),
      languages: { ...alternates, "x-default": pathOf("en", slug) },
    },
    openGraph: {
      title,
      description,
      url: pathOf(language, slug),
      siteName: SITE_NAME,
      locale: language === "pt" ? "pt_BR" : "en_US",
      type: "website",
      images: [socialImageOf(language)],
    },
    twitter: { card: "summary_large_image", images: [socialImageOf(language)] },
  };
}

export const missingMetadata = (language: Language): Metadata => ({
  title: `404, ${SITE_NAME}`,
  description: COPY[language].missing,
  robots: { index: false },
});
