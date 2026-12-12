import { expect, test } from "bun:test";
import { otherLocale, routePath } from "./locales.ts";

test("Portuguese is served at the base and English under /en/, with the same slugs", () => {
  const route = { page: "package", slug: "kit-queue" } as const;

  expect(routePath("pt-BR", { page: "home" }, "/")).toBe("/");
  expect(routePath("en", { page: "home" }, "/")).toBe("/en/");
  expect(routePath("pt-BR", route, "/th-kit/")).toBe("/th-kit/packages/kit-queue/");
  expect(routePath(otherLocale("pt-BR"), route, "/th-kit")).toBe("/th-kit/en/packages/kit-queue/");
});
