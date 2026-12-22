import type { CliRenderer } from "@opentui/core";
import type { Project } from "../project.ts";
import { Panel } from "./panel.ts";
import { fitEnd, homeShort, oneLine, wrap } from "./text.ts";
import { COLOR } from "./theme.ts";

const ROOT_NOTE = "Monorepo root. Kits usually go in one of its apps.";
const NO_PROJECT = "No package.json here.";
const NO_PROJECT_NOTE = "Choose kits and leave with the command to run in your project.";

/** Where the kits will go. */
export class ProjectNote extends Panel {
  constructor(
    renderer: CliRenderer,
    private readonly project: Project | null,
  ) {
    super(renderer);
  }

  /** How many rows it takes at a width. */
  static rowsFor(project: Project | null, width: number): number {
    if (!project) return 1 + wrap(NO_PROJECT_NOTE, width).length;
    return 2 + (project.isWorkspaceRoot ? wrap(ROOT_NOTE, width).length : 0);
  }

  protected override paint(): void {
    const { project } = this;
    const { width, height } = this.area;
    if (!project) {
      const end = this.write(0, 0, NO_PROJECT, COLOR.cream, true);
      if (height === 1) this.write(end + 2, 0, NO_PROJECT_NOTE, COLOR.soft);
      else this.#paintNote(NO_PROJECT_NOTE, 1);
      return;
    }
    const manager = `with ${project.packageManager}`;
    // In a window with no room for the drawn name, it is written here.
    const start = height === 1 ? this.write(0, 0, "THKit", COLOR.pink, true) + 2 : 0;
    const nameEnd = this.write(start, 0, oneLine(project.name), COLOR.cream, true);
    const managerEnd = this.write(nameEnd + 1, 0, manager, COLOR.soft);
    const folder = homeShort(project.dir);
    if (height === 1) {
      const room = width - managerEnd - 2;
      if (room > 6) this.write(managerEnd + 2, 0, fitEnd(folder, room), COLOR.soft);
      return;
    }
    this.write(0, 1, fitEnd(folder, width), COLOR.soft);
    if (project.isWorkspaceRoot) this.#paintNote(ROOT_NOTE, 2);
  }

  #paintNote(note: string, top: number): void {
    const color = this.project ? COLOR.orange : COLOR.soft;
    wrap(note, this.area.width).forEach((line, index) => this.write(0, top + index, line, color));
  }
}
