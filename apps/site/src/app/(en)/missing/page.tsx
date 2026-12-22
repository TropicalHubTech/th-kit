import { NotFoundView } from "../../../components/layout/NotFoundView";
import { missingMetadata } from "../../../lib/metadata";

export const metadata = missingMetadata("en");

/** What `proxy.ts` shows for an address with no page, with status 404. */
export default function Page() {
  return <NotFoundView language="en" />;
}
