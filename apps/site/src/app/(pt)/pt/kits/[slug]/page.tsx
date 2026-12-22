import { KITS } from "../../../../../content/kits";
import { pageMetadata } from "../../../../../lib/metadata";

export const dynamicParams = false;

export const generateStaticParams = () => KITS.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  return pageMetadata("pt", (await params).slug);
}

export default function Page() {
  return null;
}
