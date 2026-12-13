import type { KitContent, UiStrings } from "../types.ts";

export const kit: KitContent = {
  plain: {
    tagline: "Declare a feature. The kit delivers the rest.",
    summary:
      "th-kit is a set of libraries, which are ready-made pieces of program you use inside your own. It covers what most systems end up needing: signing in, sending e-mail, running work in the background, updating the screen by itself and using AI with a spending limit. Your team describes what is particular to its feature, and the repeated part is already written and tested. It is free to use, under the MIT license.",
  },
  technical: {
    summary:
      "Separate packages in plain Bun, installed one by one: a Postgres queue, e-mail, sign-in, AI with tools, MCP, realtime, agent workflows and a HubSpot client. You declare features with typed define functions, and what does not change between two features stays inside the package. The cores have no third-party dependencies, providers come with fakes, and several packages ship a conformance suite you can run against your own store or driver.",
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
      description: "Package size is measured, and so is latency on the main hot paths.",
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
    menu: "Menu",
  },
  copy: {
    idle: "Copy",
    done: "Copied",
    failed: "The browser blocked copying. The text is selected: press Ctrl+C.",
    command: "Copy the command",
    code: "Copy the code",
  },
  home: {
    exploreCta: "Explore the packages",
    skillsCaption: "Teach your coding agent to use the kit",
    packagesTitle: "Twelve pieces. Each does one thing.",
    packagesIntro: "Install only what you need.",
    watchHint: "Each object shows, in motion, the job its package does.",
    aboutTitle: "What th-kit is",
    plainVoice: "In plain words",
    technicalVoice: "For developers",
    principlesTitle: "How it is built",
    agentsTitle: "For your coding agent",
    agentsIntro:
      "Each library ships a manual that teaches the agent to use it the right way. One command installs the manuals, and running it again brings them up to date.",
    agentsSkills: "Install the manuals in your project",
    llms: "Short index for AI",
    llmsFull: "Full documentation for AI",
    numbersTitle: "Measured, not promised",
    numbersIntro:
      "How much the kit handles and what it costs, with the conditions of every measurement.",
    numbersCaveat:
      "Everything was measured on a single machine, described below, by the repository's own benchmarks. The numbers show the order of magnitude: on your machine and your network they will differ.",
    speed: {
      realtime: {
        unit: "notices delivered per second",
        lead: (ratio) =>
          `${ratio} times more than sending to each screen in turn, on the same server.`,
        condition: "A burst of 500 notices to 2,000 connected screens.",
        naiveLabel: "screen by screen",
      },
      queue: {
        unit: "tasks per second with 16 worker processes",
        condition:
          "Tasks that do nothing, Postgres 17 on the same machine, 8 at a time per process.",
        workers: (count) => (count === 1 ? "1 process" : `${count} processes`),
      },
      workflow: {
        unit: "milliseconds until the first step moves",
        lead: (p99) => `In 99 of every 100 runs, under ${p99} milliseconds.`,
        condition:
          "Through the queue on Postgres 17, from the process created to the first step starting.",
      },
      auth: {
        unit: "millisecond to recognise, on every request, someone already signed in",
        lead: (p99) => `In 99 of every 100 checks, under ${p99} millisecond.`,
        condition:
          "Session stored in Postgres 17, one request at a time, without the time of your own user lookup.",
      },
      mcp: {
        unit: "calls per second from AI assistants",
        lead: (overhead) =>
          `Each call uses ${overhead} more processor time than a minimal hand-written server.`,
        condition:
          "Simulated assistants on the same machine: 64 connections, no sign-in, a function that only echoes.",
      },
      ai: {
        unit: "millionth of a second: what the kit costs on each tool step",
        lead: (fullCall) =>
          `A full answer, with the spending ledger, costs the kit ${fullCall} millionths of a second. The time you wait is mostly the AI model's.`,
        condition: "A simulated AI model and spending kept in memory, to measure only the kit.",
      },
    },
    sizesTitle: "Light",
    sizesStatement: (total, count) =>
      `Counting only the main part of each, the ${count} packages add up to ${total} compressed.`,
    sizesNote:
      "Every package has a size limit, and the repository's check fails when it is exceeded.",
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
    notMeasured: "no size limit checked",
    budget: (budget) => `limit ${budget}`,
    conformance: "Conformance suites",
    conformanceIntro:
      "Run these suites against your own store, driver, client or channels to check that they follow the kit's rules.",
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
    license: (license) => `Free to use under the ${license} license.`,
    brand: "The Tropical Hub name, logo and brand are not covered by the license.",
  },
};
