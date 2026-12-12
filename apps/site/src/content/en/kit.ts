import type { KitContent, UiStrings } from "../types.ts";

export const kit: KitContent = {
  plain: {
    tagline: "Declare a feature. The kit delivers the rest.",
    summary:
      "th-kit is a set of libraries, which are ready-made pieces of program you use inside your own. It covers what most systems end up needing: signing in, sending e-mail, running work in the background, updating the screen by itself and using AI with a spending limit. Your team describes what is particular to its feature, and the repeated part is already written and tested. The code is open and free to use, under the MIT license.",
  },
  technical: {
    summary:
      "Independent packages in plain Bun, installed one by one: a Postgres queue, e-mail, sign-in, AI with tools, MCP, realtime, agent workflows and a HubSpot client. You declare features with typed define functions, and what does not change between two features stays inside the package. The cores have no third-party dependencies, providers come with fakes, and several packages ship a conformance suite you can run against your own store or driver.",
  },
  principles: [
    {
      title: "A feature is a declaration",
      description: "What does not change between two features lives in the kit, once.",
    },
    {
      title: "No framework and no dependencies in the core",
      description: "Each platform gets a thin adapter.",
    },
    {
      title: "Every provider has a fake",
      description: "You test your feature without calling the real service.",
    },
    {
      title: "Built for coding agents",
      description:
        "Typed define functions, errors that tell you the fix, runnable examples and AI documentation generated from the code.",
    },
    {
      title: "Performance backed by numbers",
      description: "Package size and latency are measured on every hot path.",
    },
    {
      title: "Fixed in the kit",
      description:
        "A bug found by a project that uses the kit is fixed here, with a test that fails first.",
    },
  ],
};

export const ui: UiStrings = {
  siteTitle: "th-kit",
  packages: "Packages",
  performance: "Performance",
  languageName: "English",
  inEnglish: "in English",
  units: {
    bytes: "bytes",
    perSecond: "per second",
    millionPerSecond: "million per second",
    gzip: "gzip",
  },
  logoAlt: "Tropical Hub",
  homeTitle: "Tropical Hub libraries for Bun",
  skipToContent: "Skip to content",
  navigation: {
    label: "Main navigation",
    packages: "Packages",
    agents: "For agents",
    measured: "Numbers",
    repository: "GitHub",
    switchLanguage: "Read this page in English",
    home: "th-kit home",
  },
  copy: {
    idle: "Copy",
    done: "Copied",
    failed: "The browser blocked copying. The text is selected: press Ctrl+C.",
    command: "Copy the command",
    code: "Copy the code",
  },
  home: {
    exploreCta: "Meet the packages",
    skillsCaption: "Teach your coding agent to use the kit:",
    mapTitle: "How the pieces fit",
    mapIntro:
      "Each package solves one thing. The lines show which one leans on which: hover or focus a package to see the whole chain.",
    mapLayers: ["The base", "Built on the base", "On top"],
    mapStandalone: "Work on their own",
    aboutTitle: "What th-kit is",
    plainVoice: "In plain words",
    technicalVoice: "For developers",
    packagesTitle: (count) => `The ${count} packages`,
    packagesIntro:
      "Install only what you need. Each package has its own page, with the explanation, the code, the numbers and the documentation.",
    principlesTitle: "How it is built",
    agentsTitle: "For your coding agent",
    agentsIntro:
      "Each package ships a manual that teaches the agent to use it the right way, and the AI documentation is generated from the code itself. One command installs the manuals in your project and keeps them current.",
    agentsSkills: "Install the manuals in your project",
    llms: "Short index for AI",
    llmsFull: "Full documentation for AI",
    measuredTitle: "Measured, not promised",
    measuredIntro:
      "The size of each package once compressed, beside the limit the repository sets for it. The repository's checks enforce that limit.",
    sizeOf: (size, budget) => `${size} of ${budget}`,
  },
  environment: {
    title: "Where we measure",
    cpu: "Processor",
    threadsTerm: "Threads",
    memoryTerm: "Memory",
    runtimeTerm: "Bun",
    databaseTerm: "Postgres",
    methodTerm: "Method",
    threads: (count) => `${count}`,
    ram: (gigabytes) => `${gigabytes} GB`,
    repeats: (count) => `median of ${count} runs`,
  },
  package: {
    back: "All packages",
    summary: "In short",
    scenario: "An ordinary day",
    withoutIt: "Without it",
    capabilities: "What it does",
    technicalNote: "Technical note",
    howItWorks: "How it works inside",
    avoidWhen: "When not to use it",
    example: "A real example",
    viewSource: "See the file on GitHub",
    performanceIntro:
      "Measurements from the repository, with their conditions beside them. The numbers hold for the machine described, not for yours.",
    noPerformance:
      "The repository publishes no timing measurements for this package. Its size is right below.",
    sizes: "Size",
    sizesIntro: "Gzip-compressed, per entry point, beside the limit the checks enforce.",
    notAnImport: "not imported: runs on its own",
    budget: (budget) => `limit ${budget}`,
    conformance: "Conformance suites",
    conformanceIntro:
      "Run these suites against your own store or driver to check that it behaves like the kit's.",
    connections: "Connections",
    uses: "Uses",
    usedBy: "Used by",
    standalone: "Works on its own: it depends on no other kit package, and none depends on it.",
    changelog: (version) => `What is new in ${version}`,
    readme: "Full documentation",
    readmeOpen: "Open the README",
    spec: "Spec sheet",
    install: "Install",
    version: "Version",
    license: "License",
    entryPoints: "Entry points",
    links: "Links",
    onThisPage: "On this page",
    previous: "Previous",
    next: "Next",
  },
  links: {
    npm: "Package on npm",
    github: "Code on GitHub",
    llms: "Package llms.txt",
    skill: "Agent manual",
    changelog: "Version history",
  },
  footer: {
    madeBy: "A Tropical Hub project, made in Brazil.",
    license: (license) => `Open source under the ${license} license.`,
    brand: "The Tropical Hub name, logo and brand are not covered by the license.",
  },
};
