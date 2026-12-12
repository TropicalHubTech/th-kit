import type { UiStrings } from "../../content/index.ts";
import type { KitPackage } from "../../data/types.ts";
import type { Locale } from "../../i18n/locales.ts";

export interface PageSection {
  id: string;
  title: string;
}

/** The sections a package page shows, in order. A section with nothing to show is left out of the page and the index. */
export function packageSections(
  pkg: KitPackage,
  locale: Locale,
  strings: UiStrings,
): PageSection[] {
  const { avoidWhen } = pkg.content[locale];
  const p = strings.package;
  return [
    { id: "summary", title: p.summary, show: true },
    { id: "scenario", title: p.scenario, show: true },
    { id: "capabilities", title: p.capabilities, show: true },
    { id: "how-it-works", title: p.howItWorks, show: true },
    { id: "avoid-when", title: p.avoidWhen, show: avoidWhen.length > 0 },
    { id: "example", title: p.example, show: true },
    { id: "performance", title: strings.performance, show: true },
    { id: "sizes", title: p.sizes, show: true },
    { id: "conformance", title: p.conformance, show: pkg.conformanceSuites.length > 0 },
    { id: "connections", title: p.connections, show: true },
    {
      id: "changelog",
      title: pkg.changelog ? p.changelog(pkg.changelog.version) : "",
      show: pkg.changelog !== null,
    },
    { id: "readme", title: p.readme, show: true },
  ]
    .filter((section) => section.show)
    .map(({ id, title }) => ({ id, title }));
}
