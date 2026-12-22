// The picker for a terminal where the full screen cannot open: no Bun around, no color, or `--simple`.
import {
  autocompleteMultiselect,
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  outro,
  spinner,
} from "@clack/prompts";
import { KITS, SCOPE, searchKits } from "./catalog.ts";
import type { PickerOutcome, PickerSession } from "./picker.ts";

export async function openSimplePicker(
  session: PickerSession,
  options: { guides: boolean },
): Promise<PickerOutcome> {
  const { project } = session;
  intro("THKit");
  if (project) log.info(`${project.name}, with ${project.packageManager}`);
  const available = KITS.filter((kit) => !project?.installed.has(kit.slug));
  if (available.length === 0) {
    outro("Every kit is already in this project.");
    return { kind: "closed" };
  }
  const nameWidth = Math.max(...available.map((kit) => kit.slug.length));
  const chosen = await autocompleteMultiselect({
    message: "Which kits does your app need?",
    placeholder: "Type to search",
    maxItems: 10,
    required: true,
    filter: (query, option) => searchKits(query).some((kit) => kit.slug === option.value),
    options: available.map((kit) => ({
      value: kit.slug,
      label: `${kit.slug.padEnd(nameWidth)}  ${kit.line}`,
    })),
  });
  if (isCancel(chosen)) {
    cancel("Nothing was installed.");
    return { kind: "closed" };
  }
  const plan = session.plan(chosen);
  if (!project) return { kind: "command", plan };
  if (plan.addedAlong.length > 0)
    log.info(`Added along: ${plan.addedAlong.map((kit) => kit.slug).join(", ")}`);
  // `--no-guides` already answered this.
  const guides =
    options.guides && (await confirm({ message: "Add the guides for your coding agent too?" }));
  if (isCancel(guides)) {
    cancel("Nothing was installed.");
    return { kind: "closed" };
  }
  const progress = spinner();
  progress.start(plan.command.join(" "));
  const running = session.install(plan, {
    guides,
    onEvent: (event) => {
      if (event.type === "arrived") progress.message(`${SCOPE}/${event.slug} ${event.version}`);
      if (event.type === "guides") progress.message("Copying the guides");
    },
  });
  const onInterrupt = (): void => running.cancel();
  process.once("SIGINT", onInterrupt);
  const report = await running.finished;
  process.off("SIGINT", onInterrupt);
  if (report.status === "installed") progress.stop("Installed");
  else progress.error(report.status === "failed" ? "Not installed" : "Cancelled");
  return { kind: "report", report };
}
