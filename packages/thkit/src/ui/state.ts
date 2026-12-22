import { KITS, findKit, searchKits } from "../catalog.ts";
import type { Kit } from "../catalog.ts";
import type { PickerSession } from "../picker.ts";
import type { Plan } from "../plan.ts";

/** What the person sees and chose while picking. It knows nothing about the screen. */
export class Choice {
  readonly #chosen = new Set<string>();
  visible: readonly Kit[] = KITS;
  /** The kit under the cursor; null when the search found nothing. */
  focused: Kit | null = KITS[0] ?? null;
  query = "";
  hasGuides: boolean;
  plan: Plan;

  constructor(
    readonly session: PickerSession,
    hasGuides: boolean,
  ) {
    this.hasGuides = hasGuides;
    this.plan = session.plan([]);
    this.focused = KITS.find((kit) => !this.installedRange(kit.slug)) ?? this.focused;
  }

  installedRange(slug: string): string | undefined {
    return this.session.project?.installed.get(slug);
  }

  get isEverythingInstalled(): boolean {
    return KITS.every((kit) => this.installedRange(kit.slug) !== undefined);
  }

  /** The part of the catalog the project will have. */
  get share(): number {
    const installed = KITS.filter((kit) => this.installedRange(kit.slug) !== undefined).length;
    return (installed + this.plan.kits.length) / KITS.length;
  }

  isChosen(slug: string): boolean {
    return this.#chosen.has(slug);
  }

  isAlong(slug: string): boolean {
    return this.plan.addedAlong.some((kit) => kit.slug === slug);
  }

  /** The chosen kits that bring this one. */
  bringersOf(slug: string): Kit[] {
    return [...this.#chosen]
      .filter((chosen) => this.session.plan([chosen]).addedAlong.some((kit) => kit.slug === slug))
      .map(findKit);
  }

  /** False when the project already has it. */
  toggle(slug: string): boolean {
    if (this.installedRange(slug) !== undefined) return false;
    if (!this.#chosen.delete(slug)) this.#chosen.add(slug);
    this.plan = this.session.plan(this.#chosen);
    return true;
  }

  move(steps: number): void {
    const last = this.visible.length - 1;
    const from = this.visible.findIndex((kit) => kit === this.focused);
    this.focused = this.visible[Math.min(last, Math.max(0, from + steps))] ?? null;
  }

  search(query: string): void {
    this.query = query;
    this.visible = searchKits(query);
    if (!this.focused || !this.visible.includes(this.focused))
      this.focused = this.visible[0] ?? null;
  }
}
