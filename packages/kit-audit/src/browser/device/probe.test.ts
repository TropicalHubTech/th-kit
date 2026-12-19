import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { probeTarget } from "./probe.ts";
import { boot } from "./test-kit/harness.ts";

const api = ["https://api.example.com"];

describe("probeTarget (cross-origin)", () => {
  it("accepts an absolute URL only from an explicitly allowed origin, dropping query and fragment", () => {
    expect(probeTarget("https://api.example.com/ping?token=x#f", api)).toEqual({
      href: "https://api.example.com/ping",
      path: "/ping",
      origin: "https://api.example.com",
    });
  });

  it("refuses, without throwing, what is not listed or not safe", () => {
    expect(probeTarget("https://api.example.com/ping")).toBeUndefined();
    expect(probeTarget("https://evil.example.net/ping", api)).toBeUndefined();
    expect(probeTarget("https://api.example.com.evil.net/p", api)).toBeUndefined();
    expect(probeTarget("http://api.example.com/ping", api)).toBeUndefined();
    expect(probeTarget("https://user:pw@api.example.com/ping", api)).toBeUndefined();
    expect(probeTarget("//api.example.com/ping", api)).toBeUndefined();
    expect(probeTarget("not a url", api)).toBeUndefined();
    expect(
      probeTarget(() => {
        throw new Error("no url yet");
      }, api),
    ).toBeUndefined();
  });

  it("ignores allow-list entries that are not bare secure origins", () => {
    expect(probeTarget("http://api.example.com/p", ["http://api.example.com"])).toBeUndefined();
    expect(
      probeTarget("https://api.example.com/p", ["https://api.example.com/v1"]),
    ).toBeUndefined();
  });

  it("allows plain http only on loopback", () => {
    expect(probeTarget("http://localhost:3000/ping", ["http://localhost:3000"])?.href).toBe(
      "http://localhost:3000/ping",
    );
  });

  it("refuses non-http(s) schemes whose origin looks allowed", () => {
    expect(probeTarget("blob:https://api.example.com/uuid", api)).toBeUndefined();
  });
});

describe("probe request", () => {
  it("never sends the page URL as referrer", async () => {
    const fetchSpy = vi.fn(async () => ({ status: 200 }));
    const { clock, collector } = boot(
      {
        allGroups: false,
        groups: { health: true, probe: true },
        probe: { url: "https://api.example.com/ping", allowedOrigins: api },
      },
      { fetch: fetchSpy as never },
    );
    await clock.advance(40_000);
    expect(fetchSpy).toHaveBeenCalled();
    const init = (fetchSpy.mock.calls[0] as unknown[])[1];
    expect(init).toMatchObject({
      referrerPolicy: "no-referrer",
      credentials: "omit",
    });
    collector.stop();
  });
});
