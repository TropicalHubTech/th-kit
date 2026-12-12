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
  units: { bytes: "bytes", perSecond: "per second", millionPerSecond: "million per second" },
};
