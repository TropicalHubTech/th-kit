export const locales = ["pt-BR", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "pt-BR";

export type Route = { page: "home" } | { page: "package"; slug: string };

export const otherLocale = (locale: Locale): Locale => (locale === "pt-BR" ? "en" : "pt-BR");

/** The `[...locale]` route param: the default locale has no prefix. */
export const localeParam = (locale: Locale): string | undefined =>
  locale === defaultLocale ? undefined : locale;

/** The URL of a page in a locale, under the site base. The language switcher is `routePath(otherLocale(locale), route)`. */
export function routePath(
  locale: Locale,
  route: Route,
  base: string = import.meta.env.BASE_URL ?? "/",
): string {
  const parts = [
    base.replace(/^\/|\/$/g, ""),
    localeParam(locale) ?? "",
    route.page === "package" ? `packages/${route.slug}` : "",
  ].filter((part) => part !== "");
  return parts.length === 0 ? "/" : `/${parts.join("/")}/`;
}

/** The `hreflang` links of a page: one per locale plus `x-default`. Absolute when the site origin is known. */
export function alternateLinks(
  route: Route,
  site?: URL,
  base?: string,
): { hreflang: Locale | "x-default"; href: string }[] {
  const href = (locale: Locale) => {
    const path = routePath(locale, route, base);
    return site ? new URL(path, site).href : path;
  };
  return [
    ...locales.map((locale) => ({ hreflang: locale, href: href(locale) })),
    { hreflang: "x-default" as const, href: href(defaultLocale) },
  ];
}
