import { GROUPS, KITS, type Kit } from "../../content/kits";

/** The kits in the order the list shows them: group by group. */
export const ORDERED_KITS: readonly Kit[] = GROUPS.flatMap((group) =>
  KITS.filter((kit) => kit.group === group.id),
);

export const findKit = (slug: string): Kit | undefined => KITS.find((kit) => kit.slug === slug);

/** Opens the table where the person chooses the kits, in the terminal. */
export const CHOOSE_COMMAND = "bunx thkit";

export const installCommandOf = (slug: string): string =>
  findKit(slug)?.install ?? `bun add @tropicalhub/${slug}`;

export function nextKitAfter(slug: string): Kit {
  const index = ORDERED_KITS.findIndex((kit) => kit.slug === slug);
  return ORDERED_KITS[(index + 1) % ORDERED_KITS.length] as Kit;
}
