#!/usr/bin/env bun
// Run monthly, outside pull request CI: fails while there is still time to move the kit to a newer HubSpot date version.
//   bun scripts/hubspot/check-versions.ts [YYYY-MM-DD]
import {
  describeEnd,
  endsWithin,
  MONITOR_MONTHS,
  PINNED_API_VERSION,
  versionEnd,
  type VersionEnd,
} from "../../packages/kit-hubspot/src/versions.ts";

const day = process.argv[2];
const now = day ? Date.parse(`${day}T00:00:00Z`) : Date.now();
if (Number.isNaN(now)) throw new Error("check-versions: the date is YYYY-MM-DD");

const end = versionEnd(PINNED_API_VERSION) as VersionEnd;
if (endsWithin(end, MONITOR_MONTHS, now)) {
  console.error(
    `check-versions: less than ${MONITOR_MONTHS} months of support left. ${describeEnd(end, now)}. Fix: move PINNED_API_VERSION in packages/kit-hubspot/src/versions.ts to the newest generally available version, run \`bun scripts/hubspot/prove-migration.ts\` and release.`,
  );
  process.exit(1);
}
console.log(
  `check-versions: ${PINNED_API_VERSION} has more than ${MONITOR_MONTHS} months of support left (${end.label}).`,
);
