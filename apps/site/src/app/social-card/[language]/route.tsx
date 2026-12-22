import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SocialCard } from "../../../components/ui/SocialCard";
import { COPY } from "../../../content/copy";
import type { Language } from "../../../content/kits";
import { LANGUAGES } from "../../../lib/routes";

export const dynamicParams = false;

export const generateStaticParams = () => LANGUAGES.map((language) => ({ language }));

const asset = (name: string) => readFile(join(process.cwd(), "assets", name));

/** The Open Graph image of each language: the logo and the title. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ language: string }> },
) {
  const language = (await params).language as Language;
  const [logo, font] = await Promise.all([
    asset("logo-cream.png"),
    asset("libre-baskerville-400.ttf"),
  ]);
  return new ImageResponse(
    <SocialCard
      logo={`data:image/png;base64,${logo.toString("base64")}`}
      lines={COPY[language].headline}
    />,
    { width: 1200, height: 630, fonts: [{ name: "Libre Baskerville", data: font, weight: 400 }] },
  );
}
