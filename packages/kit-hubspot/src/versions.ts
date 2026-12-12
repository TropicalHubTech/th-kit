// The only source of HubSpot API versions and end dates in the kit. Every date carries its official source.
// Unsupported does not mean switched off: HubSpot says such calls may still work, without fixes or stability guarantees.

/** The date-based version the typed operations call. */
export const PINNED_API_VERSION = "2026-09";

/** A call is warned about when its version ends within this many months. */
export const WARN_MONTHS = 6;

/** The monthly workflow of the kit fails when the pinned version has less than this many months left. */
export const MONITOR_MONTHS = 9;

const SUNSET_SOURCE =
  "https://developers.hubspot.com/changelog/legacy-apis-and-legacy-apps-whats-going-unsupported-and-when";
const VERSIONING_SOURCE =
  "https://developers.hubspot.com/docs/developer-tooling/platform/versioning";

export interface VersionEnd {
  version: string;
  /** `YYYY-MM-DD` used for arithmetic. When HubSpot names only a month it is the first day of it. */
  endsOn: string;
  /** What can honestly be said about the date. */
  label: string;
  /** True when the date is derived from the support rule, not announced for this version. */
  inferred: boolean;
  source: string;
}

const SEPTEMBER_2027 = {
  endsOn: "2027-09-01",
  label: "September 2027 (HubSpot names no day)",
  inferred: false,
  source: SUNSET_SOURCE,
};

const LEGACY_ENDS: Record<string, Omit<VersionEnd, "version">> = {
  v1: SEPTEMBER_2027,
  v2: SEPTEMBER_2027,
  v3: SEPTEMBER_2027,
  v4: { endsOn: "2027-03-30", label: "2027-03-30", inferred: false, source: SUNSET_SOURCE },
};

/** Date versions ship in March and September and become unsupported this long after general availability. */
const DATE_VERSION_SUPPORT_MONTHS = 18;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** `2027-03-30` plus or minus whole months, clamped to the end of the target month. */
export function addMonths(isoDay: string, months: number): string {
  const [year, month, day] = isoDay.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}

/** End of support of `v1` to `v4` or of a date version such as `2026-09`. Null for anything else. */
export function versionEnd(version: string): VersionEnd | null {
  const legacy = LEGACY_ENDS[version];
  if (legacy) return { version, ...legacy };
  const date = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(version);
  if (!date) return null;
  const endsOn = addMonths(`${version}-01`, DATE_VERSION_SUPPORT_MONTHS);
  const [year, month] = endsOn.split("-").map(Number) as [number, number];
  return {
    version,
    endsOn,
    label: `about ${MONTHS[month - 1]} ${year} (inferred: ${version} plus ${DATE_VERSION_SUPPORT_MONTHS} months)`,
    inferred: true,
    source: VERSIONING_SOURCE,
  };
}

/** True when `now` is inside the last `months` months of support, or past it. */
export function endsWithin(end: VersionEnd, months: number, now: number): boolean {
  return now >= Date.parse(`${addMonths(end.endsOn, -months)}T00:00:00Z`);
}

export function hasEnded(end: VersionEnd, now: number): boolean {
  return now >= Date.parse(`${end.endsOn}T00:00:00Z`);
}

/** One sentence: what ends, when, and that calls may still work without guarantees. */
export function describeEnd(end: VersionEnd, now: number): string {
  const preposition = /^\d/.test(end.label) ? "on" : "in";
  const when = hasEnded(end, now)
    ? `has been unsupported since ${end.label}`
    : `becomes unsupported ${preposition} ${end.label}`;
  return `HubSpot API ${end.version} ${when}; calls may still work, without fixes or stability guarantees (${end.source})`;
}
