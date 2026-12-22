import { MouseButton } from "@opentui/core";
import type { CliRenderer, RGBA } from "@opentui/core";
import { KITS, SCOPE } from "../catalog.ts";
import type { Motion } from "./motion.ts";
import { Panel } from "./panel.ts";
import type { Choice } from "./state.ts";
import { cellWidth, countKits } from "./text.ts";
import { COLOR, kitColor } from "./theme.ts";

export type Action =
  | "move"
  | "choose"
  | "search"
  | "details"
  | "code"
  | "guides"
  | "install"
  | "leave";

interface Hint {
  key: string;
  does: string;
  action: Action;
  /** The first to go when the window is narrow has the highest number. */
  spare: number;
}

interface Target {
  y: number;
  from: number;
  to: number;
  action: Action;
}

const TYPE_MS = 240;
const HINT_GAP = 3;
const GUIDES = "Guides for your coding agent";

/** The last rows: what is chosen, the command being built, and the keys that do something now. */
export class Footer extends Panel {
  /** Said once, in the place of the count, until the next key. */
  notice: string | null = null;
  isTyping = false;
  canOpenDetails = false;
  areDetailsOpen = false;
  /** The code of the kit is one more step to the right. */
  hasCodePage = false;
  #targets: Target[] = [];
  #command = "";
  /** How much of the command is already written. */
  #typed = Number.POSITIVE_INFINITY;

  constructor(
    renderer: CliRenderer,
    private readonly choice: Choice,
    private readonly motion: Motion,
    onAction: (action: Action) => void,
  ) {
    super(renderer);
    this.#command = choice.plan.command.join(" ");
    this.onMouseDown = (event) => {
      const [x, y] = [event.x - this.x, event.y - this.y];
      const target = this.#targets.find((one) => one.y === y && x >= one.from && x < one.to);
      if (target && event.button === MouseButton.LEFT) onAction(target.action);
    };
  }

  /** Writes what changed in the command, from the first letter that is different. */
  retype(): void {
    const next = this.choice.plan.command.join(" ");
    let same = 0;
    while (same < next.length && next[same] === this.#command[same]) same++;
    this.#command = next;
    this.motion.go(
      "command",
      { from: same, to: next.length, ms: TYPE_MS, ease: "outQuad" },
      (value) => {
        this.#typed = value >= next.length ? Number.POSITIVE_INFINITY : Math.round(value);
        this.requestRender();
      },
    );
  }

  protected override paint(): void {
    this.#targets = [];
    this.#paintStatus();
    this.#paintCommand(1, Math.min(2, this.area.height - 2));
    this.#paintKeys(this.area.height - 1);
  }

  #status(): string {
    const { choice } = this;
    const { kits, addedAlong } = choice.plan;
    if (kits.length === 0)
      return choice.isEverythingInstalled
        ? `All ${KITS.length} kits are already in your project`
        : "Nothing chosen yet";
    const along = addedAlong.length;
    return `${countKits(kits.length)} to install${along > 0 ? `, ${along} came along` : ""}`;
  }

  #paintStatus(): void {
    const label = this.area.width < 76 ? "Agent guides" : GUIDES;
    const mark = this.choice.hasGuides ? "●" : "○";
    const guidesWidth = cellWidth(`g ${mark} ${label}`);
    const from = this.area.width - guidesWidth;
    if (this.notice) {
      this.write(0, 0, this.notice, COLOR.orange, true);
      if (cellWidth(this.notice) + 2 > from) return;
    } else {
      const hasKits = this.choice.plan.kits.length > 0;
      this.write(0, 0, this.#status(), hasKits ? COLOR.cream : COLOR.soft, hasKits);
    }
    if (!this.choice.session.project) return;
    let x = this.write(from, 0, "g ", COLOR.cream);
    x = this.write(x, 0, `${mark} `, this.choice.hasGuides ? COLOR.pink : COLOR.mark);
    this.write(x, 0, label, COLOR.soft);
    this.#targets.push({ y: 0, from, to: this.area.width, action: "guides" });
  }

  #paintCommand(top: number, rows: number): void {
    const { kits, command } = this.choice.plan;
    if (this.choice.isEverythingInstalled) return;
    const verb = command.slice(0, command.length - kits.length).join(" ");
    const hasKits = kits.length > 0;
    let [x, y] = [this.write(0, top, verb, hasKits ? COLOR.cream : COLOR.mark), top];
    let written = verb.length;
    const typedTo = this.#typed;
    const put = (text: string, color: RGBA): void => {
      const shown = text.slice(0, Math.max(0, typedTo - written));
      written += text.length;
      x = this.write(x, y, shown, color);
    };
    for (const [index, kit] of kits.entries()) {
      const width = 1 + SCOPE.length + 1 + kit.slug.length;
      const left = kits.length - index;
      const isLastRow = y === top + rows - 1;
      const more = left > 1 ? ` and ${left - 1} more`.length : 0;
      if (x + width + (isLastRow ? more : 0) > this.area.width) {
        if (isLastRow) {
          this.write(x, y, ` and ${left} more`, COLOR.soft);
          return;
        }
        // Lines up under the first kit, as a shell command broken in two would.
        [x, y] = [verb.length, y + 1];
      }
      put(` ${SCOPE}/`, COLOR.soft);
      put(kit.slug, kitColor(kit.slug));
      if (written > typedTo) break;
    }
    if (Number.isFinite(typedTo)) this.write(x, y, "▌", COLOR.pink);
  }

  #paintKeys(y: number): void {
    if (this.isTyping) {
      this.#paintSearch(y);
      return;
    }
    let hints = this.#hints();
    const widthOf = (list: readonly Hint[]): number =>
      list.reduce(
        (sum, hint) => sum + hint.key.length + 1 + hint.does.length + HINT_GAP,
        -HINT_GAP,
      );
    while (hints.length > 1 && widthOf(hints) > this.area.width) {
      const spare = Math.max(...hints.map((hint) => hint.spare));
      hints = hints.filter((hint) => hint.spare !== spare);
    }
    let x = 0;
    for (const hint of hints) {
      const from = x;
      x = this.write(x, y, hint.key, COLOR.cream);
      x = this.write(x + 1, y, hint.does, COLOR.soft);
      this.#targets.push({ y, from, to: x, action: hint.action });
      x += HINT_GAP;
    }
  }

  #paintSearch(y: number): void {
    const { query, visible } = this.choice;
    let x = this.write(0, y, "/ ", COLOR.pink, true);
    x = this.write(x, y, query, COLOR.cream, true);
    x = this.write(x, y, "▌", COLOR.pink);
    if (query === "") {
      this.write(x + 1, y, "Type what you need, like mail or login", COLOR.soft);
      return;
    }
    x = this.write(
      x + 2,
      y,
      visible.length === 0 ? "no kits" : countKits(visible.length),
      COLOR.soft,
    );
    if (visible.length > 0) {
      x = this.write(x + HINT_GAP, y, "enter", COLOR.cream);
      x = this.write(x + 1, y, visible.length === 1 ? "go to it" : "go to them", COLOR.soft);
    }
    x = this.write(x + HINT_GAP, y, "esc", COLOR.cream);
    this.write(x + 1, y, "clear", COLOR.soft);
  }

  #hints(): Hint[] {
    const { choice } = this;
    const { focused, plan } = choice;
    const hints: Hint[] = [];
    if (choice.visible.length > 1)
      hints.push({ key: "↑↓", does: "move", action: "move", spare: 5 });
    if (focused && choice.installedRange(focused.slug) === undefined) {
      const does = choice.isChosen(focused.slug) ? "take out" : "choose";
      hints.push({ key: "space", does, action: "choose", spare: 0 });
    }
    if (plan.kits.length > 0) {
      const does = choice.session.project ? "install" : "get the command";
      hints.push({ key: "enter", does, action: "install", spare: 0 });
    }
    if (focused && this.hasCodePage)
      hints.push({ key: "→", does: "code", action: "code", spare: 1 });
    if (focused && this.areDetailsOpen)
      hints.push({ key: "←", does: "back", action: "details", spare: 2 });
    else if (focused && this.canOpenDetails)
      hints.push({ key: "→", does: "details", action: "details", spare: 2 });
    if (choice.query === "") hints.push({ key: "/", does: "search", action: "search", spare: 3 });
    else hints.push({ key: "esc", does: `clear "${choice.query}"`, action: "leave", spare: 1 });
    if (choice.query === "") hints.push({ key: "q", does: "quit", action: "leave", spare: 4 });
    return hints;
  }
}
