import { CliRenderEvents, decodePasteBytes } from "@opentui/core";
import type { CliRenderer, KeyEvent, PasteEvent } from "@opentui/core";
import { KITS } from "../catalog.ts";
import type { Kit } from "../catalog.ts";
import type { InstallReport, RunningInstall } from "../install.ts";
import type { PickerOutcome, PickerSession } from "../picker.ts";
import { Detail, showsEverything } from "./detail.ts";
import { Footer } from "./footer.ts";
import type { Action } from "./footer.ts";
import { SMALLEST, pickerLayout } from "./layout.ts";
import { Motion } from "./motion.ts";
import type { Panel } from "./panel.ts";
import { ProjectNote } from "./project-note.ts";
import { Stage } from "./stage.ts";
import { Choice } from "./state.ts";
import { Table } from "./table.ts";
import { countKits, oneLine } from "./text.ts";
import { TooSmall } from "./too-small.ts";
import { Wordmark } from "./wordmark.ts";

const LONGEST_QUERY = 32;
/** How long the finished name stays before the screen closes by itself. */
const FAREWELL_MS = 800;

/** The whole screen: it holds the regions, gives each its place and turns keys into what happens. */
export class PickerScreen {
  readonly #choice: Choice;
  readonly #motion: Motion;
  readonly #wordmark: Wordmark;
  readonly #table: Table;
  readonly #rail: Detail;
  readonly #open: Detail;
  readonly #project: ProjectNote;
  readonly #footer: Footer;
  readonly #tooSmall: TooSmall;
  #stage: Stage | null = null;
  #running: RunningInstall | null = null;
  #report: InstallReport | null = null;
  #isOpen = false;
  /** The next key to leave leaves, even with kits chosen. */
  #isLeaving = false;
  #isStopping = false;
  #farewell: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly renderer: CliRenderer,
    private readonly session: PickerSession,
    options: { animate: boolean; guides?: boolean },
    private readonly events: {
      onEnd: (outcome: PickerOutcome) => void;
      onError: (error: unknown) => void;
    },
  ) {
    this.#choice = new Choice(session, options.guides ?? true);
    this.#motion = new Motion(renderer, options.animate);
    this.#wordmark = new Wordmark(renderer, this.#motion);
    this.#table = new Table(renderer, this.#choice, {
      onFocus: (kit) => this.#focus(kit),
      onToggle: (kit) => {
        this.#forget();
        this.#focus(kit);
        this.#toggle();
      },
    });
    this.#rail = new Detail(renderer, this.#choice, false);
    this.#open = new Detail(renderer, this.#choice, true);
    this.#project = new ProjectNote(renderer, session.project);
    this.#footer = new Footer(renderer, this.#choice, this.#motion, (action) => {
      const wasLeaving = this.#isLeaving;
      this.#forget();
      this.#isLeaving = wasLeaving;
      this.#act(action);
    });
    this.#tooSmall = new TooSmall(renderer);
    for (const panel of [...this.#pickerPanels(), this.#wordmark, this.#tooSmall])
      renderer.root.add(panel);

    renderer.on(CliRenderEvents.RESIZE, () => this.#guard(() => this.#place()));
    renderer.keyInput.on("keypress", (key) => this.#guard(() => this.#press(key)));
    renderer.keyInput.on("paste", (event) => this.#guard(() => this.#paste(event)));
    this.#place();
    this.#wordmark.draw({ fill: this.#choice.share, isWaiting: false });
  }

  /** The renderer was taken away, by a signal for example. A running install is stopped, and still reports. */
  detach(): void {
    if (this.#running && !this.#report) this.#cancel();
    else this.#leaveNow();
  }

  /** Ctrl+C. Asked twice while installing, the person leaves whatever the package manager answers. */
  #interrupt(): void {
    if (!this.#running || this.#report) return this.#leaveNow();
    if (!this.#isStopping) return this.#cancel();
    const { plan } = this.#choice;
    const report = { status: "cancelled", versions: new Map(), guides: null } as const;
    this.#end({ kind: "report", report: { ...report, plan, problem: null, output: [] } });
  }

  #leaveNow(): void {
    this.#end(this.#report ? { kind: "report", report: this.#report } : { kind: "closed" });
  }

  #cancel(): void {
    if (this.#isStopping) return;
    this.#isStopping = true;
    this.#stage?.stopping();
    this.#running?.cancel();
  }

  dispose(): void {
    if (this.#farewell) clearTimeout(this.#farewell);
    this.#motion.stopAll();
  }

  #pickerPanels(): Panel[] {
    return [this.#table, this.#rail, this.#open, this.#project, this.#footer];
  }

  #end(outcome: PickerOutcome): void {
    this.dispose();
    this.events.onEnd(outcome);
  }

  #guard(action: () => void): void {
    try {
      action();
    } catch (error) {
      this.dispose();
      this.events.onError(error);
    }
  }

  #place(): void {
    const { width, height } = this.renderer;
    const isTooSmall = width < SMALLEST.width || height < SMALLEST.height;
    this.#tooSmall.place(isTooSmall ? { x: 0, y: 0, width, height } : null);
    if (isTooSmall || this.#stage) for (const panel of this.#pickerPanels()) panel.place(null);
    if (isTooSmall) {
      this.#wordmark.place(null);
      this.#stage?.place(null);
      return;
    }
    if (this.#stage) {
      const layout = this.#stage.layout({ width, height });
      if (layout.wordmark) this.#wordmark.use(layout.wordmark.size);
      this.#wordmark.place(layout.wordmark?.rect ?? null);
      this.#stage.place(layout.text);
      return;
    }
    const layout = pickerLayout({ width, height }, this.session.project, this.#isOpen);
    const { rail } = layout;
    if (layout.wordmark) this.#wordmark.use(layout.wordmark.size);
    this.#wordmark.place(layout.wordmark?.rect ?? null);
    this.#table.isNarrow = this.#isOpen;
    this.#table.place(layout.table);
    this.#rail.place(rail);
    this.#open.place(layout.open);
    const { open } = layout;
    if (!open || showsEverything(open.width, open.height, true)) this.#open.page = "all";
    else if (this.#open.page === "all") this.#open.page = "about";
    this.#footer.hasCodePage = this.#open.page === "about";
    this.#project.place(layout.project);
    this.#footer.canOpenDetails = !rail || !showsEverything(rail.width, rail.height);
    this.#footer.areDetailsOpen = this.#isOpen;
    this.#footer.place(layout.footer);
    this.#table.reveal();
  }

  #refresh(): void {
    for (const panel of this.#pickerPanels()) panel.requestRender();
  }

  /** A key other than the one that leaves takes back what was said and asked. */
  #forget(): void {
    this.#footer.notice = null;
    this.#isLeaving = false;
    this.#footer.requestRender();
  }

  #say(notice: string): void {
    this.#footer.notice = notice;
    this.#footer.requestRender();
  }

  #focus(kit: Kit): void {
    if (this.#choice.focused === kit) return;
    this.#choice.focused = kit;
    this.#refresh();
  }

  #move(steps: number): void {
    this.#choice.move(steps);
    this.#table.reveal();
    this.#refresh();
  }

  #toggle(): void {
    const kit = this.#choice.focused;
    if (!kit) return;
    if (!this.#choice.toggle(kit.slug)) {
      this.#say(`${kit.slug} is already in your project.`);
      return;
    }
    this.#footer.retype();
    this.#wordmark.fillTo(this.#choice.share);
    this.#refresh();
  }

  #search(query: string): void {
    this.#choice.search(query.slice(0, LONGEST_QUERY));
    this.#table.reveal();
    this.#refresh();
  }

  /** One step to the right: the details, and then the code when both do not fit together. */
  #goRight(): void {
    if (this.#isOpen && this.#open.page === "about") this.#turnTo("code");
    else this.#setOpen(true);
  }

  #goLeft(): void {
    if (this.#isOpen && this.#open.page === "code") this.#turnTo("about");
    else this.#setOpen(false);
  }

  #turnTo(page: Detail["page"]): void {
    this.#open.page = page;
    this.#footer.hasCodePage = page === "about";
    this.#refresh();
  }

  #setOpen(isOpen: boolean): void {
    if (isOpen === this.#isOpen || (isOpen && !this.#footer.canOpenDetails)) return;
    if (!isOpen) this.#open.page = "all";
    this.#isOpen = isOpen;
    this.#place();
    this.#refresh();
  }

  #act(action: Action): void {
    if (action === "move") this.#move(1);
    if (action === "choose") this.#toggle();
    if (action === "details") {
      if (this.#isOpen) this.#goLeft();
      else this.#goRight();
    }
    if (action === "code") this.#goRight();
    if (action === "install") this.#confirm();
    if (action === "leave") this.#stepBack();
    if (action === "search") {
      this.#footer.isTyping = true;
      this.#footer.requestRender();
    }
    if (action === "guides" && this.session.project) {
      this.#choice.hasGuides = !this.#choice.hasGuides;
      this.#footer.requestRender();
    }
  }

  #press(key: KeyEvent): void {
    if (key.ctrl && key.name === "c") return this.#interrupt();
    if (this.#report) return this.#leaveNow();
    if (this.#stage) return;
    if (this.#footer.isTyping) return this.#pressTyping(key);
    if (key.ctrl || key.meta) return;
    if (key.name === "escape" || key.name === "q") {
      if (key.name === "q") this.#leave();
      else this.#stepBack();
      return;
    }
    this.#forget();
    this.#pressPicking(key);
  }

  #pressPicking(key: KeyEvent): void {
    const last = KITS.length;
    const steps = new Map([
      ["up", -1],
      ["k", -1],
      ["down", 1],
      ["j", 1],
      ["home", -last],
      ["end", last],
      ["pageup", -this.#table.page],
      ["pagedown", this.#table.page],
    ]).get(key.name);
    if (steps !== undefined) this.#move(steps);
    else if (key.name === "space") this.#act("choose");
    else if (isEnter(key)) this.#act("install");
    else if (key.name === "g") this.#act("guides");
    else if (key.name === "right" || key.name === "l") this.#goRight();
    else if (key.name === "left" || key.name === "h") this.#goLeft();
    else if (key.name === "tab") this.#setOpen(!this.#isOpen);
    else if (key.sequence === "/" || key.name === "/") this.#act("search");
  }

  #pressTyping(key: KeyEvent): void {
    const { query } = this.#choice;
    if (key.name === "escape") this.#stopSearch("");
    else if (isEnter(key)) this.#stopSearch(this.#choice.visible.length === 0 ? null : query);
    else if (key.name === "up" || key.name === "down") {
      // The arrows go to what was found: from there on, space chooses.
      if (this.#choice.visible.length === 0) return;
      this.#stopSearch(query);
      this.#move(key.name === "up" ? -1 : 1);
    } else if (key.name === "backspace") {
      if (query === "") this.#stopSearch("");
      else this.#search(Array.from(query).slice(0, -1).join(""));
    } else {
      const typed = typedText(key);
      if (typed) this.#search(query + typed);
    }
  }

  /** Null keeps typing: there is nothing to go to. */
  #stopSearch(query: string | null): void {
    if (query === null) return;
    this.#footer.isTyping = false;
    this.#search(query);
  }

  #paste(event: PasteEvent): void {
    if (this.#footer.isTyping)
      this.#search(this.#choice.query + oneLine(decodePasteBytes(event.bytes)));
  }

  /** Esc undoes the nearest thing first, and leaves when there is nothing left to undo. */
  #stepBack(): void {
    if (this.#footer.isTyping || this.#choice.query !== "") {
      this.#forget();
      this.#stopSearch("");
    } else if (this.#isOpen) this.#goLeft();
    else this.#leave();
  }

  #leave(): void {
    const count = this.#choice.plan.kits.length;
    if (count === 0 || this.#isLeaving) return this.#end({ kind: "closed" });
    this.#isLeaving = true;
    this.#say(`${countKits(count)} chosen, not installed. Press q again to leave.`);
  }

  #confirm(): void {
    const { plan, focused, isEverythingInstalled } = this.#choice;
    if (plan.kits.length === 0) {
      const next = focused ? `Press space on ${focused.slug}, or on any other.` : "";
      this.#say(
        isEverythingInstalled ? "There is nothing left to install." : `Choose a kit first. ${next}`,
      );
      return;
    }
    if (!this.session.project) return this.#end({ kind: "command", plan });
    this.#install();
  }

  #install(): void {
    const { project } = this.session;
    if (!project) return;
    const { plan, hasGuides } = this.#choice;
    const stage = new Stage(this.renderer, project, plan, hasGuides);
    this.#stage = stage;
    this.renderer.root.add(stage);
    this.#motion.stopAll();
    this.#place();
    this.#wordmark.draw({ fill: 0, isWaiting: true });
    this.#wordmark.setWorking(true);
    this.#running = this.session.install(plan, {
      guides: hasGuides,
      onEvent: (event) => {
        if (this.#report) return;
        stage.receive(event);
        if (event.type === "arrived") this.#wordmark.fillTo(stage.share);
      },
    });
    this.#running.finished.then(
      (report) => this.#guard(() => this.#finish(report)),
      (error: unknown) =>
        this.#guard(() => {
          throw error;
        }),
    );
  }

  #finish(report: InstallReport): void {
    if (report.status === "cancelled") return this.#end({ kind: "report", report });
    this.#report = report;
    this.#stage?.end(report);
    this.#wordmark.setWorking(false);
    if (report.status === "failed") {
      this.#place();
      return;
    }
    const end = (): void => this.#end({ kind: "report", report });
    if (!this.#motion.isOn) return end();
    this.#wordmark.fillTo(1, () => {
      this.#farewell = setTimeout(end, FAREWELL_MS);
    });
  }
}

const isEnter = (key: KeyEvent): boolean =>
  ["return", "enter", "kpenter", "linefeed"].includes(key.name);

/** What a key writes, or nothing when it is a command. */
function typedText(key: KeyEvent): string {
  if (key.ctrl || key.meta) return "";
  if (key.name === "space") return " ";
  if (key.source === "kitty") {
    if (Array.from(key.name).length !== 1) return "";
    return key.shift ? key.name.toUpperCase() : key.name;
  }
  return /\p{Cc}/u.test(key.sequence) ? "" : key.sequence;
}
