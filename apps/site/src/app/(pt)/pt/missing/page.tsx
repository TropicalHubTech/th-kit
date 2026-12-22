import { NotFoundView } from "../../../../components/layout/NotFoundView";
import { missingMetadata } from "../../../../lib/metadata";

export const metadata = missingMetadata("pt");

export default function Page() {
  return <NotFoundView language="pt" />;
}
