import type { Locale } from "../i18n/locales.ts";
import { kit as englishKit, ui as englishUi } from "./en/kit.ts";
import { packages as englishPackages } from "./en/packages.ts";
import { kit as portugueseKit, ui as portugueseUi } from "./pt-br/kit.ts";
import { packages as portuguesePackages } from "./pt-br/packages.ts";
import type { KitContent, PackageContent, UiStrings } from "./types.ts";

export type {
  Capability,
  KitContent,
  PackageContent,
  PlainLayer,
  Principle,
  TechnicalLayer,
  UiStrings,
} from "./types.ts";

export interface LocaleContent {
  kit: KitContent;
  packages: Readonly<Record<string, PackageContent>>;
}

export const content: Record<Locale, LocaleContent> = {
  "pt-BR": { kit: portugueseKit, packages: portuguesePackages },
  en: { kit: englishKit, packages: englishPackages },
};

export const ui: Record<Locale, UiStrings> = { "pt-BR": portugueseUi, en: englishUi };

/** The folder that holds each locale's content, for error messages. */
export const contentFolder: Record<Locale, string> = { "pt-BR": "pt-br", en: "en" };
