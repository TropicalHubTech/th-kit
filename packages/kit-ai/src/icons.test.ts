import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DRIVERS } from "./catalog.ts";
import { ModelIcon } from "./icons-react.ts";
import * as icons from "./icons.ts";

describe("icons", () => {
  test("every icon is data an svg can draw", () => {
    const all = Object.entries(icons).filter(([name]) => name.endsWith("Icon") && name.length > 4);
    const data = all.filter(([, value]) => typeof value === "object") as [
      string,
      icons.ModelIconData,
    ][];
    expect(data.length).toBeGreaterThan(30);
    for (const [name, icon] of data) {
      expect({ name, box: icon.viewBox }).toEqual({ name, box: "0 0 24 24" });
      expect(icon.paths.length).toBeGreaterThan(0);
      for (const path of icon.paths) expect(path).toMatch(/^[Mm][\d\sA-Za-z.,-]+$/);
    }
  });

  test("a model's line first, then its maker, then the neutral shape", () => {
    expect(icons.modelIcon({ maker: "anthropic", family: "opus" })).toBe(icons.claudeIcon);
    expect(icons.modelIcon({ maker: "google", family: "gemma-it" })).toBe(icons.gemmaIcon);
    expect(icons.modelIcon({ maker: "google", family: "gemini-flash" })).toBe(icons.geminiIcon);
    // A list that does not say the maker.
    expect(icons.modelIcon({ family: "llama-instruct" })).toBe(icons.metaIcon);
    expect(icons.modelIcon({ maker: "cohere", family: "command" })).toBe(icons.cohereIcon);
    expect(icons.modelIcon({ maker: "acme", family: "one" })).toBe(icons.unknownIcon);
    expect(icons.modelIcon({})).toBe(icons.unknownIcon);
    expect(icons.makerIcon("constructor")).toBe(icons.unknownIcon);
  });

  test("every driver of the catalog has one, but the plain compatible address", () => {
    const without = Object.keys(DRIVERS).filter(
      (driver) => icons.providerIcon(driver) === icons.unknownIcon,
    );
    expect(without).toEqual(["openai-compatible"]);
  });

  test("the component takes the text color and is decorative unless it has a title", () => {
    const plain = renderToStaticMarkup(createElement(ModelIcon, { icon: icons.claudeIcon }));
    expect(plain).toContain('fill="currentColor"');
    expect(plain).toContain('aria-hidden="true"');
    expect(plain).toContain('width="1em"');
    const named = renderToStaticMarkup(
      createElement(ModelIcon, { icon: icons.openaiIcon, size: 20, title: "OpenAI" }),
    );
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="OpenAI"');
    expect(named).not.toContain("aria-hidden");
    expect(named).toContain('height="20"');
  });
});
