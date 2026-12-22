import type { ReactNode } from "react";
import "../../app/globals.scss";
import type { Language } from "../../content/kits";
import { Stage } from "../../features/stage/components/Stage";
import { HTML_LANG } from "../../lib/routes";
import { Document } from "../ui/Document";
import { bodyFont, displayFont } from "./fonts";

/**
 * The stage lives here and not in the pages, so that it stays mounted from one address to the next: a page only gives its
 * address the metadata.
 */
export function RootDocument({ language, children }: { language: Language; children: ReactNode }) {
  return (
    <Document
      language={HTML_LANG[language]}
      className={`${displayFont.variable} ${bodyFont.variable}`}
    >
      <Stage>{children}</Stage>
    </Document>
  );
}
