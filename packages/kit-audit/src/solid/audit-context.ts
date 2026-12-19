/** The context shared by `AuditProvider` and the test provider. Not exported from the package entry. */
import { createContext, type Accessor } from "solid-js";
import type { BrowserAudit } from "../browser/index.ts";

export const AuditContext = createContext<Accessor<BrowserAudit | undefined>>();
