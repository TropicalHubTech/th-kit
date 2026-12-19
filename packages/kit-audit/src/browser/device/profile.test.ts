import { describe, expect, it } from "bun:test";
import { vi } from "../../test-kit/vi.ts";
import { DEVICE_FIELDS, formatDeviceLine, parseDeviceLine } from "../../core/index.ts";
import { deviceHealthPtBR } from "../../core/locale/pt-br.ts";
import { collectProfile, parseUserAgent } from "./profile.ts";
import { createFakeBrowser } from "./test-kit/kit.ts";

const inputs = { recording: "base" as const, gpu: true };

describe("collectProfile", () => {
  it("reduces everything to the allowlist: bands, families, no raw text", async () => {
    const { env } = createFakeBrowser({
      createWebgl: () => ({
        gl: {
          getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 37446 }),
          getParameter: () => "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)",
        },
        release: () => undefined,
      }),
    });
    env.window!.innerWidth = 1363;
    env.navigator!.storage = {
      estimate: async () => ({ quota: 120 * 1024 ** 3, usage: 300 * 1024 ** 2 }),
    };
    const profile = await collectProfile(env, { ...inputs, benchIndex: 160 });
    const line = formatDeviceLine(profile, deviceHealthPtBR);

    expect(profile).toMatchObject({
      cpu: 8,
      ram_gb: 8,
      br: "Chrome",
      brv: "141",
      os: "Linux",
      gpu: "nvidia",
      gpuCls: "discrete",
      hwAccel: true,
      quota: "500g",
      usage: "500m",
      vpW: 1360,
      devClass: "A",
      rec: "base",
    });
    // Nothing outside the schema, and no raw text of the browser or the graphics card.
    for (const key of Object.keys(profile)) expect(DEVICE_FIELDS).toHaveProperty(key);
    expect(line).not.toMatch(/Mozilla|ANGLE|RTX|4070|x86_64/);
    expect(parseDeviceLine(line)).toMatchObject({ cpu: 8, gpu: "nvidia" });
  });

  it("a missing API becomes an entry of `na` and never throws", async () => {
    const { env } = createFakeBrowser({
      navigator: undefined,
      window: undefined,
      document: undefined,
    });
    const profile = await collectProfile(env, inputs);
    expect(profile.na).toEqual(expect.arrayContaining(["cpu", "ram_gb", "gpu", "quota"]));
    expect(profile.cpu).toBeUndefined();
    expect(profile.devClass).toBeUndefined();
  });

  it("a throwing API leaves only its own signal out", async () => {
    const { env } = createFakeBrowser();
    env.window!.matchMedia = () => {
      throw new Error("blocked");
    };
    env.navigator!.userAgentData = {
      getHighEntropyValues: () => Promise.reject(new Error("denied")),
    };
    const profile = await collectProfile(env, inputs);
    expect(profile.cpu).toBe(8);
    expect(profile.scheme).toBeUndefined();
    expect(profile.arch).toBeUndefined();
    expect(profile.na).toContain("scheme");
  });

  it("reads the monitors only when the permission is already granted, and never asks for it", async () => {
    const getScreenDetails = vi.fn(async () => ({ screens: [{}, {}] }));
    const query = vi.fn(async () => ({ state: "prompt" }));
    const { env } = createFakeBrowser();
    env.window!.getScreenDetails = getScreenDetails;
    env.navigator!.permissions = { query };
    expect((await collectProfile(env, inputs)).mon).toBeUndefined();
    expect(getScreenDetails).not.toHaveBeenCalled();

    query.mockResolvedValue({ state: "granted" });
    expect((await collectProfile(env, inputs)).mon).toBe(2);
  });

  it("asks for the architecture and bitness only, and releases the graphics context", async () => {
    const hints: string[][] = [];
    const release = vi.fn();
    const { env } = createFakeBrowser({
      createWebgl: () => ({
        gl: { getExtension: () => null, getParameter: () => "" },
        release,
      }),
    });
    env.navigator!.userAgentData = {
      brands: [{ brand: "Google Chrome", version: "141" }],
      mobile: false,
      platform: "Windows",
      getHighEntropyValues: async (list) => {
        hints.push(list);
        return {
          architecture: "x86",
          bitness: "64",
          platformVersion: "15.0.0",
          model: "X",
        };
      },
    };
    const profile = await collectProfile(env, inputs);
    expect(hints).toEqual([["architecture", "bitness"]]);
    expect(release).toHaveBeenCalledOnce();
    expect(profile).toMatchObject({ arch: "x86", bits: 64, os: "Windows" });
    expect(profile.gpu).toBeUndefined();
  });

  it("a software renderer is a class, not a model", async () => {
    const { env } = createFakeBrowser({
      createWebgl: () => ({
        gl: {
          getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
          getParameter: () => "Google SwiftShader",
        },
        release: () => undefined,
      }),
    });
    const profile = await collectProfile(env, inputs);
    expect(profile).toMatchObject({ gpuCls: "software", hwAccel: false });
    expect(JSON.stringify(profile)).not.toMatch(/SwiftShader/);
  });
});

describe("GPU sub-group (opt-in)", () => {
  const webgl = () => {
    const release = vi.fn();
    const created = vi.fn(() => ({
      gl: {
        getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
        getParameter: () => "NVIDIA GeForce RTX 4070",
      },
      release,
    }));
    return { created, release };
  };

  it('without the sub-group no WebGL context is ever created and the GPU keys are not "missing"', async () => {
    const { created } = webgl();
    const { env } = createFakeBrowser({ createWebgl: created });
    const profile = await collectProfile(env, { recording: "base" });
    expect(created).not.toHaveBeenCalled();
    expect(profile.gpu).toBeUndefined();
    expect(profile.na ?? []).not.toContain("gpu");
  });

  it("leaves a page that already draws on several canvases alone", async () => {
    const { created } = webgl();
    const { env } = createFakeBrowser({ createWebgl: created });
    env.document!.getElementsByTagName = () => ({ length: 9 });
    const profile = await collectProfile(env, inputs);
    expect(created).not.toHaveBeenCalled();
    expect(profile.gpu).toBeUndefined();
  });

  it("a read that throws before its first await still yields a line", async () => {
    const { env } = createFakeBrowser();
    env.navigator!.userAgentData = {
      getHighEntropyValues: () => {
        throw new Error("blocked");
      },
    };
    env.navigator!.permissions = {
      query: () => {
        throw new Error("blocked");
      },
    };
    env.window!.getScreenDetails = () => {
      throw new Error("blocked");
    };
    await expect(collectProfile(env, inputs)).resolves.toMatchObject({
      cpu: 8,
    });
  });
});

describe("parseUserAgent", () => {
  it("keeps the family and the major version, never the text", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/17.4 Safari/605",
      ),
    ).toEqual({ br: "Safari", brv: "17", os: "macOS", mob: false });
    expect(
      parseUserAgent("Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0"),
    ).toMatchObject({
      br: "Firefox",
      os: "Android",
      mob: true,
    });
    expect(parseUserAgent(undefined)).toEqual({});
  });
});
