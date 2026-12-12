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
  units: { bytes: string; perSecond: string; millionPerSecond: string; gzip: string };
  /** Alternative text of the Tropical Hub logo. */
  logoAlt: string;
  /** Short phrase for the browser tab and search results of the home page. */
  homeTitle: string;
  skipToContent: string;
  navigation: {
    label: string;
    packages: string;
    agents: string;
    measured: string;
    repository: string;
    /** Invitation, in this language, to read the page in it. The other locale's language link uses it, marked with its lang. */
    switchLanguage: string;
    home: string;
  };
  copy: {
    idle: string;
    done: string;
    /** Shown when the browser refuses the clipboard; the text is selected instead. */
    failed: string;
    command: string;
    code: string;
  };
  home: {
    exploreCta: string;
    skillsCaption: string;
    mapTitle: string;
    mapIntro: string;
    /** The three depths of the map: foundations, built on them, built on those. */
    mapLayers: readonly [string, string, string];
    mapStandalone: string;
    aboutTitle: string;
    plainVoice: string;
    technicalVoice: string;
    packagesTitle: (count: number) => string;
    packagesIntro: string;
    principlesTitle: string;
    agentsTitle: string;
    agentsIntro: string;
    agentsSkills: string;
    llms: string;
    llmsFull: string;
    measuredTitle: string;
    measuredIntro: string;
    sizeOf: (size: string, budget: string) => string;
  };
  environment: {
    title: string;
    cpu: string;
    threadsTerm: string;
    memoryTerm: string;
    runtimeTerm: string;
    databaseTerm: string;
    methodTerm: string;
    threads: (count: number) => string;
    ram: (gigabytes: number) => string;
    repeats: (count: number) => string;
  };
  package: {
    back: string;
    summary: string;
    scenario: string;
    withoutIt: string;
    capabilities: string;
    technicalNote: string;
    howItWorks: string;
    avoidWhen: string;
    example: string;
    viewSource: string;
    performanceIntro: string;
    noPerformance: string;
    sizes: string;
    sizesIntro: string;
    /** For a bundle that is not an import (a command line tool or a table loaded on demand). */
    notAnImport: string;
    budget: (budget: string) => string;
    conformance: string;
    conformanceIntro: string;
    connections: string;
    uses: string;
    usedBy: string;
    standalone: string;
    changelog: (version: string) => string;
    readme: string;
    readmeOpen: string;
    spec: string;
    install: string;
    version: string;
    license: string;
    entryPoints: string;
    links: string;
    onThisPage: string;
    previous: string;
    next: string;
  };
  links: {
    npm: string;
    github: string;
    llms: string;
    skill: string;
    changelog: string;
  };
  footer: {
    madeBy: string;
    license: (license: string) => string;
    brand: string;
  };
}
