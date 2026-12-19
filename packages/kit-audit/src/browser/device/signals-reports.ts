/**
 * Browser reports (group `reports`, explicit opt-in, low value): how many
 * `intervention` and `deprecation` reports the page received in the window and
 * which ones. Only the kind and the `id` of the report body are read (the name
 * of the intervention or of the deprecated feature); the URL, the source file,
 * the line and the free-text message are never touched.
 *
 * Nothing is retroactive (`buffered: false`). Support: Chromium. Crash reports
 * never reach the observer, and Firefox and Safari may not emit these types at
 * all; without the API the group is inert and `reports` goes to `na`.
 */
import { safeLabel } from "../../core/index.ts";
import type { ReportLike } from "./env.ts";
import type { GroupInstaller, Installed } from "./types.ts";

const noop: Installed = { stop: () => undefined };
const KINDS: Readonly<Record<string, string>> = {
  intervention: "int",
  deprecation: "dep",
};
/** Longest report id kept, after the 4-character kind prefix. */
const MAX_ID_CHARS = 19;
/** Distinct ids kept per window: more of them are only counted in the total. */
const MAX_DISTINCT = 50;
const NAME = "reports";

/** Counts intervention and deprecation reports per id; removed by `stop`. */
export const installReports: GroupInstaller = (ctx) => {
  const { env, aggregator, guard } = ctx;
  const Ctor = env.ReportingObserver;
  if (!Ctor) {
    ctx.markUnavailable(NAME);
    return noop;
  }
  let total = 0;
  const byId = new Map<string, number>();
  let observer: InstanceType<typeof Ctor>;
  try {
    observer = new Ctor(
      (reports: ReportLike[]) =>
        guard(() => {
          for (const report of reports) {
            const type = String(report.type);
            if (!Object.hasOwn(KINDS, type)) continue;
            const kind = KINDS[type];
            if (kind === undefined) continue;
            total += 1;
            // Only the id: the closed shape of a safe label, never a message or a place in the code.
            const id = safeLabel(report.body?.id, MAX_ID_CHARS) || "other";
            const name = `${kind}_${id}`;
            if (byId.has(name) || byId.size < MAX_DISTINCT) {
              byId.set(name, (byId.get(name) ?? 0) + 1);
            }
          }
        }),
      { types: Object.keys(KINDS), buffered: false },
    );
    observer.observe();
  } catch {
    ctx.markUnavailable(NAME);
    return noop;
  }
  return {
    stop() {
      try {
        observer.disconnect();
      } catch {
        // Already gone.
      }
    },
    beforeClose() {
      if (total > 0) {
        const top = [...byId]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 3)
          .map(([name, n]) => ({ name, n }));
        aggregator.setSnapshot({ reports_n: total, reports: top });
      }
      total = 0;
      byId.clear();
    },
  };
};
