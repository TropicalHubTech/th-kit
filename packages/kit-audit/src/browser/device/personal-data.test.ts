import { describe, expect, it } from "bun:test";
import { resourceLoad } from "./navigation.ts";
import { scriptName } from "./signals-perf.ts";

describe("names that leave the browser carry no data about a person", () => {
  it("lists only scripts and style sheets among the slowest; API calls are counted, never named", () => {
    const load = resourceLoad([
      {
        name: "https://app.example.com/api/customers/12345678909/orders",
        initiatorType: "fetch",
        duration: 5_000,
      },
      {
        name: "https://app.example.com/api/customers/maria-silva/orders",
        initiatorType: "xmlhttprequest",
        duration: 4_000,
      },
      {
        name: "https://cdn.example.com/assets/app.js",
        initiatorType: "script",
        duration: 300,
      },
    ]);
    expect(load.apiN).toBe(2);
    expect(load.apiMs).toBe(9_000);
    expect(load.slowTop).toEqual([{ name: "/assets/app.js", ms: 300 }]);
  });

  it("a script of the page itself is `inline`, never the address or file of the page", () => {
    const page = "https://app.example.com/orders/12345/index.html?q=1";
    expect(scriptName({ sourceURL: page }, page)).toBe("inline");
    expect(scriptName({ sourceURL: `${page}#top` }, page)).toBe("inline");
    expect(scriptName({ sourceURL: "https://app.example.com/orders/12345" }, page)).toBe("inline");
    expect(scriptName({ sourceURL: "https://cdn.example.com/a/main.js?x=1" }, page)).toBe(
      "https://cdn.example.com/a/main.js?x=1",
    );
    expect(scriptName({ sourceFunctionName: "renderGrid" }, page)).toBe("renderGrid");
  });
});
