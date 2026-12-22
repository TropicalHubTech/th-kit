import { CliRenderEvents, createCliRenderer } from "@opentui/core";
import type { CliRenderer, CliRendererErrorEvent } from "@opentui/core";
import type { PickerOutcome, PickerSession } from "../picker.ts";
import { PickerScreen } from "./screen.ts";
import { COLOR } from "./theme.ts";

export interface PickerOptions {
  /** False: every state appears finished, with no movement at all. */
  animate: boolean;
  /** Whether the guides for coding agents start on. The person can still change it. On by default. */
  guides?: boolean;
  /** For tests: the renderer to draw on. Without it, one is created on the alternate screen. */
  renderer?: CliRenderer;
}

const createScreenRenderer = (): Promise<CliRenderer> =>
  createCliRenderer({
    screenMode: "alternate-screen",
    useMouse: true,
    exitOnCtrlC: false,
    targetFps: 60,
    maxFps: 60,
    consoleMode: "disabled",
    backgroundColor: COLOR.ground,
  });

/** Opens the full screen where the person chooses kits and watches them arrive. */
export async function openPicker(
  session: PickerSession,
  options: PickerOptions,
): Promise<PickerOutcome> {
  const renderer = options.renderer ?? (await createScreenRenderer());
  let screen: PickerScreen | null = null;
  try {
    renderer.setBackgroundColor(COLOR.ground);
    return await new Promise<PickerOutcome>((resolve, reject) => {
      screen = new PickerScreen(renderer, session, options, { onEnd: resolve, onError: reject });
      renderer.on(CliRenderEvents.RENDER_ERROR, ({ error }: CliRendererErrorEvent) =>
        reject(error),
      );
      // A signal can take the renderer away before the person ends anything.
      renderer.on(CliRenderEvents.DESTROY, () => screen?.detach());
    });
  } finally {
    (screen as PickerScreen | null)?.dispose();
    renderer.destroy();
    await renderer.closed;
  }
}
