const runs = [
  ["bun", "test", "--timeout", "45000", "--concurrent", "./packages/kit-audit/e2e/device.e2e.ts"],
  [
    "bun",
    "test",
    "--timeout",
    "45000",
    "--parallel=3",
    "./packages/kit-audit/e2e/browser.e2e.ts",
    "./packages/kit-audit/e2e/vitals.e2e.ts",
    "./packages/kit-upload/e2e/pictures.e2e.ts",
  ],
];

const codes = await Promise.all(
  runs.map(async (args) => {
    const child = Bun.spawn(args, { stdout: "inherit", stderr: "inherit" });
    return child.exited;
  }),
);

process.exit(codes.some((code) => code !== 0) ? 1 : 0);

export {};
