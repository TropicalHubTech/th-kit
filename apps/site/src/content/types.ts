/** For someone who never programmed. No jargon, or the term is explained where it appears. */
export interface PlainLayer {
  /** A name anyone understands. */
  name: string;
  tagline: string;
  /** The problem and what the library does, two to four sentences. */
  summary: string;
  /** One everyday situation that shows it working. */
  scenario: string;
  withoutIt: string;
}

/** For developers. */
export interface TechnicalLayer {
  /** How it works and why it is built that way, two to four sentences. */
  howItWorks: string;
}

export interface Capability {
  title: string;
  /** One sentence a non-technical person follows. */
  description: string;
  technicalNote?: string;
}

/** What the site says about one package, written from its README and code. One entry per slug in every locale. */
export interface PackageContent {
  plain: PlainLayer;
  technical: TechnicalLayer;
  /** Three to five. */
  capabilities: readonly [Capability, Capability, Capability, Capability?, Capability?];
  /** When not to use it. Empty when the README does not say. */
  avoidWhen: readonly string[];
}

export interface Principle {
  title: string;
  description: string;
}

export interface KitContent {
  /** What th-kit is, for a manager. */
  plain: { tagline: string; summary: string };
  /** What th-kit is, for a developer. */
  technical: { summary: string };
  principles: readonly Principle[];
}

/** Interface strings. Every visible label of the site belongs here, never inline in a component. */
export interface UiStrings {
  siteTitle: string;
  packages: string;
  performance: string;
  /** The name of this language, written in it. A switcher shows the other locale's. */
  languageName: string;
  /** Label for material that exists only in English (README, code, changelog, benchmark notes). */
  inEnglish: string;
  units: { bytes: string; perSecond: string; millionPerSecond: string };
}
