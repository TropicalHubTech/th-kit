import { describe, expect, test } from "bun:test";
import {
  createToolRegistry,
  defineTool,
  type ToolAnnotations,
  type ToolIcon,
} from "@tropicalhub/kit-tools";
import { createMcpServer, type McpPresentation } from "./index.ts";
import { LEGACY_VERSIONS, MODERN_VERSION } from "./protocol.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const icons: McpPresentation["icons"] = [
  {
    src: "https://app.example.com/brand/leaf-light-48.png",
    mimeType: "image/png",
    sizes: ["48x48"],
    theme: "light",
  },
  {
    src: "https://app.example.com/brand/leaf-dark-48.png",
    mimeType: "image/png",
    sizes: ["48x48"],
    theme: "dark",
  },
];
const presentation: McpPresentation = {
  title: "Example App",
  description: "Tasks of the example app.",
  websiteUrl: "https://app.example.com",
  icons,
};

const makeTool = (
  name: string,
  extra: { title?: string; icons?: ToolIcon[]; annotations?: ToolAnnotations } = {},
) =>
  defineTool({
    name,
    description: "Does a thing.",
    access: "public",
    inputSchema: { type: "object", additionalProperties: false },
    outputSchema: { type: "object" },
    execute: async () => ({}),
    ...extra,
  });
const reader = makeTool("read_things", {
  title: "Read things",
  icons: [{ src: PNG, mimeType: "image/png", sizes: ["48x48"] }],
  annotations: { readOnlyHint: true, openWorldHint: false },
});

const build = (options: Partial<Parameters<typeof createMcpServer>[0]> = {}) =>
  createMcpServer({
    name: "example",
    version: "2.0.0",
    registry: createToolRegistry([reader]),
    ...options,
  });

const legacyCall = async (
  server: ReturnType<typeof build>,
  method: string,
  params: Record<string, unknown>,
  version?: string,
) => {
  const response = await server.fetch(
    new Request("http://x/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(version ? { "mcp-protocol-version": version } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return (await response.json()).result;
};

describe("presentation is checked when the server is created", () => {
  const refused = (change: Partial<McpPresentation>) => () =>
    build({ presentation: { ...presentation, ...change } });

  test("a valid one boots", () => {
    expect(build({ presentation })).toBeDefined();
  });
  test("an icon over plain http is refused, with the fix", () => {
    expect(
      refused({ icons: [{ ...icons[0]!, src: "http://app.example.com/a.png" }, icons[1]!] }),
    ).toThrow("must be an absolute https URL or a data:image");
  });
  test("a relative icon URL is refused: a client cannot resolve it", () => {
    expect(refused({ icons: [{ ...icons[0]!, src: "/brand/a.png" }, icons[1]!] })).toThrow(
      "absolute https URL",
    );
  });
  test("localhost over http is allowed, for development", () => {
    expect(
      build({
        presentation: {
          ...presentation,
          websiteUrl: "http://localhost:3000",
          icons: [{ src: "http://localhost:3000/a.png", mimeType: "image/png", sizes: ["48x48"] }],
        },
      }),
    ).toBeDefined();
  });
  test("a size that is not WIDTHxHEIGHT is refused", () => {
    expect(refused({ icons: [{ ...icons[0]!, sizes: ["48 96"] as never }, icons[1]!] })).toThrow(
      '"48 96" must be "WIDTHxHEIGHT"',
    );
  });
  test("without an icon of 48x48 or bigger it is refused", () => {
    expect(
      refused({
        icons: [
          { ...icons[0]!, sizes: ["32x32"] },
          { ...icons[1]!, sizes: ["32x32"] },
        ],
      }),
    ).toThrow("none is 48x48 or bigger");
  });
  test("a scalable icon counts as big enough", () => {
    expect(
      build({
        presentation: {
          ...presentation,
          icons: [
            { src: "https://app.example.com/a.svg", mimeType: "image/svg+xml", sizes: ["any"] },
          ],
        },
      }),
    ).toBeDefined();
  });
  test("themes need both light and dark", () => {
    expect(refused({ icons: [icons[0]!] })).toThrow("add an icon for the dark theme too");
    expect(refused({ icons: [icons[1]!] })).toThrow("add an icon for the light theme too");
  });
  test("a mime type that differs from the data URI is refused", () => {
    expect(refused({ icons: [{ src: PNG, mimeType: "image/jpeg", sizes: ["48x48"] }] })).toThrow(
      "differs from the data URI",
    );
  });
  test("a huge data URI is refused: it would travel in every listing", () => {
    const huge = `data:image/png;base64,${"A".repeat(40_000)}`;
    expect(refused({ icons: [{ src: huge, mimeType: "image/png", sizes: ["48x48"] }] })).toThrow(
      "serve the file over https",
    );
  });
  test("no icon at all, an empty title and a bad site are refused, all listed together", () => {
    expect(refused({ icons: [], title: " ", websiteUrl: "ftp://x" })).toThrow(
      /title:[\s\S]*websiteUrl:[\s\S]*icons: give at least one/,
    );
  });
  test("an invalid icon on a tool is refused too", () => {
    const tool = makeTool("read_things", {
      title: "Read",
      icons: [{ src: "http://app.example.com/a.png", sizes: ["48x48"] }],
      annotations: { readOnlyHint: true },
    });
    expect(() => build({ registry: createToolRegistry([tool]) })).toThrow(
      'tool "read_things" icons',
    );
  });
});

describe("each revision gets only the fields it defines", () => {
  const server = build({ presentation });

  test("2025-03-26 gets name and version", async () => {
    const result = await legacyCall(server, "initialize", { protocolVersion: "2025-03-26" });
    expect(result.serverInfo).toEqual({ name: "example", version: "2.0.0" });
  });
  test("2025-06-18 adds the title", async () => {
    const result = await legacyCall(server, "initialize", { protocolVersion: "2025-06-18" });
    expect(result.serverInfo).toEqual({ name: "example", title: "Example App", version: "2.0.0" });
  });
  test("2025-11-25 adds description, site and icons", async () => {
    const result = await legacyCall(server, "initialize", { protocolVersion: "2025-11-25" });
    expect(result.serverInfo).toEqual({
      name: "example",
      title: "Example App",
      version: "2.0.0",
      description: "Tasks of the example app.",
      websiteUrl: "https://app.example.com",
      icons,
    });
  });
  test("an unknown version is answered as the newest legacy revision, with the fields it defines", async () => {
    const result = await legacyCall(server, "initialize", { protocolVersion: "1999-01-01" });
    expect(result.protocolVersion).toBe(LEGACY_VERSIONS[0]);
  });
  test("the modern era carries the full identity in discover and in tools/list", async () => {
    const meta = {
      "io.modelcontextprotocol/protocolVersion": MODERN_VERSION,
    };
    const headers = (method: string) => ({
      "content-type": "application/json",
      "mcp-protocol-version": MODERN_VERSION,
      "mcp-method": method,
    });
    for (const method of ["server/discover", "tools/list"]) {
      const response = await server.fetch(
        new Request("http://x/mcp", {
          method: "POST",
          headers: headers(method),
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { _meta: meta } }),
        }),
      );
      const { result } = await response.json();
      expect(result._meta["io.modelcontextprotocol/serverInfo"].icons).toEqual(icons);
      expect(result._meta["io.modelcontextprotocol/serverInfo"].title).toBe("Example App");
    }
  });
  test("without a presentation nothing changes: name and version only", async () => {
    const result = await legacyCall(build(), "initialize", { protocolVersion: "2025-11-25" });
    expect(result.serverInfo).toEqual({ name: "example", version: "2.0.0" });
  });

  test("tools/list: 2025-03-26 has the title only inside annotations, no icons", async () => {
    const { tools } = await legacyCall(server, "tools/list", {});
    expect(tools[0].title).toBeUndefined();
    expect(tools[0].icons).toBeUndefined();
    expect(tools[0].annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: false,
      title: "Read things",
    });
  });
  test("tools/list: 2025-06-18 has the title, no icons", async () => {
    const { tools } = await legacyCall(server, "tools/list", {}, "2025-06-18");
    expect(tools[0].title).toBe("Read things");
    expect(tools[0].icons).toBeUndefined();
    expect(tools[0].annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
  });
  test("tools/list: 2025-11-25 has title, icons and hints", async () => {
    const { tools } = await legacyCall(server, "tools/list", {}, "2025-11-25");
    expect(tools[0]).toMatchObject({
      title: "Read things",
      icons: [{ src: PNG, mimeType: "image/png", sizes: ["48x48"] }],
      annotations: { readOnlyHint: true, openWorldHint: false },
    });
  });
});

describe("outputSchema and structuredContent only go to revisions that define them", () => {
  const server = build();
  const call = (version?: string) =>
    legacyCall(server, "tools/call", { name: "read_things", arguments: {} }, version);

  test("2025-03-26 (also what a request with no version header speaks) gets no outputSchema", async () => {
    expect((await legacyCall(server, "tools/list", {})).tools[0].outputSchema).toBeUndefined();
    expect(
      (await legacyCall(server, "tools/list", {}, "2025-03-26")).tools[0].outputSchema,
    ).toBeUndefined();
  });
  test("2025-03-26 gets the answer as text only, no structuredContent", async () => {
    for (const version of [undefined, "2025-03-26"]) {
      const result = await call(version);
      expect(result.structuredContent).toBeUndefined();
      expect(result.content).toEqual([{ type: "text", text: "{}" }]);
    }
  });
  test("2025-06-18 is the first revision with outputSchema and structuredContent", async () => {
    expect(
      (await legacyCall(server, "tools/list", {}, "2025-06-18")).tools[0].outputSchema,
    ).toEqual({
      type: "object",
    });
    expect((await call("2025-06-18")).structuredContent).toEqual({});
  });
  test("later revisions keep them", async () => {
    expect(
      (await legacyCall(server, "tools/list", {}, "2025-11-25")).tools[0].outputSchema,
    ).toBeDefined();
    expect((await call("2025-11-25")).structuredContent).toEqual({});
  });
});

describe("conformance: every tool has a title and explicit hints", () => {
  const warnings = (...tools: ReturnType<typeof makeTool>[]) => {
    const heard: string[] = [];
    build({ registry: createToolRegistry(tools), onWarning: (message) => heard.push(message) });
    return heard.join("\n");
  };

  test("a conforming read tool and a conforming write tool are silent", () => {
    const write = makeTool("change_things", {
      title: "Change things",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    });
    expect(warnings(reader, write)).toBe("");
  });
  test("a tool without a title is reported", () => {
    const tool = makeTool("read_things", { annotations: { readOnlyHint: true } });
    expect(warnings(tool)).toContain('tool "read_things" needs title:');
  });
  test("a tool without readOnlyHint is reported, even when other hints are set", () => {
    const tool = makeTool("read_things", { title: "Read", annotations: { openWorldHint: false } });
    expect(warnings(tool)).toContain("annotations.readOnlyHint");
  });
  test("a tool that is not read-only must say whether it destroys and whether a retry is safe", () => {
    const tool = makeTool("change_things", {
      title: "Change",
      annotations: { readOnlyHint: false },
    });
    const message = warnings(tool);
    expect(message).toContain("annotations.destructiveHint");
    expect(message).toContain("annotations.idempotentHint");
  });
  test("a read-only tool needs neither of those two", () => {
    expect(warnings(reader)).toBe("");
  });
  test("by default it only warns, so a server written before these fields keeps booting", () => {
    expect(() =>
      build({ registry: createToolRegistry([makeTool("read_things")]), onWarning: () => {} }),
    ).not.toThrow();
  });
  test('with conformance: "error" the server refuses to boot and lists every tool at fault', () => {
    const registry = createToolRegistry([makeTool("first_one"), makeTool("second_one")]);
    expect(() => build({ registry, conformance: "error" })).toThrow(
      /2 tool\(s\)[\s\S]*first_one[\s\S]*second_one/,
    );
  });
});
