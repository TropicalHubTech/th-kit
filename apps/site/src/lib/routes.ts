import { KITS, type Language } from "../content/kits";

export interface Route {
  language: Language;
  /** The kit of a details address, or null on the list. */
  slug: string | null;
  isMissing: boolean;
}

export const LANGUAGES: readonly Language[] = ["en", "pt"];
export const HTML_LANG: Record<Language, string> = { en: "en", pt: "pt-BR" };

export function pathOf(language: Language, slug: string | null): string {
  const prefix = language === "pt" ? "/pt" : "";
  return slug ? `${prefix}/kits/${slug}` : prefix || "/";
}

export function parsePath(pathname: string): Route {
  const language: Language = pathname === "/pt" || pathname.startsWith("/pt/") ? "pt" : "en";
  const slug = /^(?:\/pt)?\/kits\/([^/]+)$/.exec(pathname)?.[1] ?? null;
  const isKit = slug !== null && KITS.some((kit) => kit.slug === slug);
  const isMissing = !isKit && pathname !== pathOf(language, null);
  return { language, slug: isKit ? slug : null, isMissing };
}
