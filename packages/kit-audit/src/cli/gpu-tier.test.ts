import { describe, expect, it } from "bun:test";
import { gpuTierOf } from "./gpu-tier.ts";

describe("gpuTierOf", () => {
  it.each([
    ["Google SwiftShader", "software"],
    ["llvmpipe", "software"],
    ["Intel UHD Graphics", "integrated"],
    ["Intel Iris Xe", "integrated"],
    ["NVIDIA GeForce GT 710", "entry"],
    ["NVIDIA GeForce GTX 1060", "midrange"],
    ["NVIDIA GeForce RTX 4080", "high"],
    ["Radeon RX 7900", "high"],
    ["nvidia", "discrete"],
    ["geforce", "discrete"],
    ["nvidia_geforce", "discrete"],
    ["quadro", "discrete"],
    ["radeon rx", "discrete"],
    ["nvidia_geforce_rtx_4080", "high"],
    ["rtx", "discrete"],
    ["intel_uhd", "integrated"],
    ["apple_m", "integrated"],
    ["apple_m2", "midrange"],
    ["apple_m1", "midrange"],
    ["apple_m3_pro", "high"],
    ["apple m2 max", "high"],
    ["apple m4 ultra", "high"],
    ["apple", "integrated"],
    ["adreno", "mobile"],
    ["qualcomm", "mobile"],
    ["arm", "mobile"],
    ["imagination", "mobile"],
    ["amd", "unknown"],
    ["radeon", "unknown"],
    ["other", "unknown"],
    ["", "unknown"],
  ])("puts %s in %s", (renderer, tier) => {
    expect<string>(gpuTierOf(renderer)).toBe(tier);
  });

  it("falls back to the collected class only for software and integrated", () => {
    expect(gpuTierOf("Vendor X", "software")).toBe("software");
    expect(gpuTierOf(undefined, "integrated")).toBe("integrated");
    expect(gpuTierOf(undefined, "discrete")).toBe("discrete");
    expect(gpuTierOf("amd", "discrete")).toBe("discrete");
    expect(gpuTierOf("amd", "unknown")).toBe("unknown");
    expect(gpuTierOf("other", "mobile")).toBe("mobile");
  });
});
