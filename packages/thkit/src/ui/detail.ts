import type { CliRenderer, RGBA } from "@opentui/core";
import { KITS } from "../catalog.ts";
import type { Kit } from "../catalog.ts";
import { highlight } from "./code.ts";
import type { CodePiece } from "./code.ts";
import { Panel } from "./panel.ts";
import type { Choice } from "./state.ts";
import { listNames, wrap } from "./text.ts";
import { COLOR, kitColor } from "./theme.ts";

type Line = CodePiece[];

/** Below this a line of code would be cut, so the panel leaves the code for the open detail. */
const CODE_MIN_WIDTH = 36;

const plain = (text: string, color: RGBA): Line => [{ text, color }];

function careLines(kit: Kit, width: number): Line[] {
  return kit.care.flatMap((sentence) =>
    wrap(sentence, width - 2).map((line, index) => [
      { text: index === 0 ? "• " : "  ", color: kitColor(kit.slug) },
      { text: line, color: COLOR.cream },
    ]),
  );
}

function setupLines(kit: Kit, width: number): Line[] {
  const facts = [
    kit.needs.length > 0 ? `Needs ${listNames(kit.needs)}.` : "",
    kit.usedWith.length > 0 ? `Used together with ${listNames(kit.usedWith)}.` : "",
  ];
  return facts
    .filter(Boolean)
    .flatMap((fact) => wrap(fact, width).map((line) => plain(line, COLOR.soft)));
}

/** The ways to show a kit, from the airiest to the barest. The first ones have every part. */
const COMPLETE_VERSIONS = 3;

function versionsOf(kit: Kit, width: number, hasLine: boolean): Line[][] {
  const name = plain(kit.slug, kitColor(kit.slug));
  const intro = hasLine ? wrap(kit.line, width).map((line) => plain(line, COLOR.soft)) : [];
  const setup = setupLines(kit, width);
  const code = width < CODE_MIN_WIDTH ? [] : highlight(kit.sample, width);
  const care = careLines(kit, width);
  return [
    [[name, ...intro], care, setup, code],
    [[name, ...intro, ...care], setup, code],
    [[name, ...intro, ...care, ...setup], code],
    [[name, ...intro], care, setup],
    [[name, ...care, ...setup]],
    [[name, ...care]],
  ].map((parts) =>
    parts
      .filter((part) => part.length > 0)
      .flatMap((part, index) => (index === 0 ? part : [[], ...part])),
  );
}

/** Whether a panel of this size leaves nothing out, for any kit. */
export const showsEverything = (width: number, height: number, hasLine = false): boolean =>
  width >= CODE_MIN_WIDTH &&
  KITS.every((kit) =>
    versionsOf(kit, width, hasLine)
      .slice(0, COMPLETE_VERSIONS)
      .some((lines) => lines.length <= height),
  );

export class Detail extends Panel {
  /** In a low window the details take two pages, and the code is the second one. */
  page: "all" | "about" | "code" = "all";

  constructor(
    renderer: CliRenderer,
    private readonly choice: Choice,
    /** The table hides the line of the kit while this one covers it. */
    private readonly hasLine: boolean,
  ) {
    super(renderer);
  }

  protected override paint(): void {
    const kit = this.choice.focused;
    if (!kit) return;
    const isLineCovered = this.hasLine || this.choice.isAlong(kit.slug);
    const hasLine = isLineCovered || this.choice.installedRange(kit.slug) !== undefined;
    const lines = this.#linesOf(kit, hasLine);
    lines.slice(0, this.area.height).forEach((line, y) => {
      let x = 0;
      for (const piece of line) x = this.write(x, y, piece.text, piece.color, y === 0);
    });
  }

  #linesOf(kit: Kit, hasLine: boolean): Line[] {
    const { width, height } = this.area;
    if (this.page === "code")
      return [plain(kit.slug, kitColor(kit.slug)), [], ...highlight(kit.sample, width)];
    const versions = versionsOf(kit, width, hasLine);
    const allowed = this.page === "about" ? versions.slice(COMPLETE_VERSIONS) : versions;
    return allowed.find((lines) => lines.length <= height) ?? allowed.at(-1) ?? [];
  }
}
