import type { ReactNode } from "react";
import { RootDocument } from "../../components/layout/RootDocument";

export { viewport } from "../../lib/metadata";

export default function Layout({ children }: { children: ReactNode }) {
  return <RootDocument language="pt">{children}</RootDocument>;
}
