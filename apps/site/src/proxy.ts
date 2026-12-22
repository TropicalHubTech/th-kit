import { NextResponse, type NextRequest } from "next/server";
import { parsePath } from "./lib/routes";

/**
 * An unknown address gets the 404 page of its language, built ahead. `notFound()` would send an empty document and leave the
 * page to the browser: nothing to read without scripts, and no `lang`.
 */
export function proxy(request: NextRequest) {
  const { language, isMissing } = parsePath(request.nextUrl.pathname);
  if (!isMissing) return undefined;
  const page = language === "pt" ? "/pt/missing" : "/missing";
  return NextResponse.rewrite(new URL(page, request.url), { status: 404 });
}

export const config = {
  matcher: "/((?!_next/|brand/|pictures/|social-card/|icon.svg|robots.txt|sitemap.xml).*)",
};
