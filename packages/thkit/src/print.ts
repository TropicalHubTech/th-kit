import { GROUPS, KITS } from "./catalog.ts";
import type { InstallReport } from "./install.ts";
import type { Plan } from "./plan.ts";
import type { Project } from "./project.ts";
import type { Style } from "./style.ts";

const names = (slugs: readonly string[]): string =>
  slugs.length < 2
    ? (slugs[0] ?? "")
    : `${slugs.slice(0, -1).join(", ")} and ${slugs[slugs.length - 1]}`;

/** The table of kits, for `thkit list` and for a place with no keyboard. */
export function printTable(project: Project | null, style: Style): string {
  const nameWidth = Math.max(...KITS.map((kit) => kit.slug.length));
  const lines: string[] = [""];
  for (const group of GROUPS) {
    lines.push(`  ${style.strong(group.name)}`);
    for (const kit of KITS.filter((entry) => entry.group === group.id)) {
      const range = project?.installed.get(kit.slug);
      const mark = range === undefined ? " " : style.good("✓");
      const installed = range === undefined ? "" : `  ${style.quiet(range)}`;
      lines.push(`  ${mark} ${style.kit(kit.slug.padEnd(nameWidth))}  ${kit.line}${installed}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** What is said before the package manager runs. */
export function printPlan(plan: Plan, style: Style): string {
  const lines: string[] = [];
  if (plan.alreadyInstalled.length > 0)
    lines.push(
      style.quiet(
        `Already in this project: ${names(plan.alreadyInstalled.map((kit) => kit.slug))}.`,
      ),
    );
  if (plan.addedAlong.length > 0)
    lines.push(
      style.quiet(
        `Added along, to use with them: ${names(plan.addedAlong.map((kit) => kit.slug))}.`,
      ),
    );
  if (plan.kits.length > 0) lines.push(`${style.quiet("$")} ${plan.command.join(" ")}`);
  return lines.join("\n");
}

/** The receipt that stays on the terminal after everything ended. */
export function printReport(report: InstallReport, style: Style): string {
  const { plan, versions } = report;
  if (report.status === "cancelled")
    return `\n  Cancelled. ${plan.command[0]} may have written part of it: run thkit again to finish.\n`;
  if (report.status === "failed")
    return [
      "",
      `  ${style.bad("Not installed.")} ${report.problem ?? ""}`,
      "",
      ...report.output.slice(-12).map((line) => `  ${style.quiet(line)}`),
      "",
      `  Try it yourself: ${plan.command.join(" ")}`,
      "",
    ].join("\n");
  const nameWidth = Math.max(0, ...plan.kits.map((kit) => kit.slug.length));
  const lines = [""];
  for (const kit of plan.kits)
    lines.push(
      `  ${style.good("✓")} ${style.kit(kit.slug.padEnd(nameWidth))}  ${style.quiet(versions.get(kit.slug) ?? "")}`,
    );
  if (plan.kits.length === 0) lines.push("  Every kit you chose was already here.");
  if (report.guides !== null && report.guides > 0)
    lines.push(`  ${style.good("✓")} ${report.guides} guide(s) for your coding agent`);
  if (report.problem)
    lines.push(`  ${style.bad("!")} The guides need attention: ${report.problem}`);
  if (plan.kits.some((kit) => kit.needs.includes("Postgres")))
    lines.push(
      "",
      style.quiet("  Some of them keep data in Postgres. Each README has the SQL to run first."),
    );
  // The README of something the person chose, not of a kit that only came along.
  const first = plan.kits.find((kit) => !plan.addedAlong.includes(kit));
  if (first)
    lines.push(
      "",
      `  Start here: ${style.strong(`https://www.npmjs.com/package/@tropicalhub/${first.slug}`)}`,
    );
  return [...lines, ""].join("\n");
}

/** Chosen with no project around: the way to do it later. */
export function printCommandForLater(plan: Plan, style: Style): string {
  return [
    "",
    "  There is no package.json here, so nothing was installed.",
    "  Start a project, then add the kits you chose:",
    "",
    `  ${style.quiet("$")} bun init`,
    `  ${style.quiet("$")} ${plan.command.join(" ")}`,
    "",
  ].join("\n");
}
