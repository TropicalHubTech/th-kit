import { createTimeline, getTimelineEngine } from "@opentui/core";
import type { CliRenderer, EasingFunctions, Timeline } from "@opentui/core";

/** Every movement of the screen. The renderer only runs while one of them does. */
export class Motion {
  readonly #running = new Map<string, Timeline>();

  constructor(
    private readonly renderer: CliRenderer,
    private readonly isWanted: boolean,
  ) {}

  /** A signal can destroy the renderer in the middle of a movement: from there on, everything just ends. */
  get isOn(): boolean {
    return this.isWanted && !this.renderer.isDestroyed;
  }

  /** Goes from one value to another; a movement with the same name replaces the one before it. */
  go(
    name: string,
    options: { from: number; to: number; ms: number; ease?: EasingFunctions },
    onStep: (value: number) => void,
    onEnd: () => void = () => {},
  ): void {
    this.stop(name);
    const { from, to, ms, ease = "outQuad" } = options;
    if (!this.isOn) {
      onStep(to);
      onEnd();
      return;
    }
    const moving = { value: from };
    const timeline = createTimeline({ duration: ms }, this.renderer);
    this.#running.set(name, timeline);
    timeline.add(moving, {
      value: to,
      duration: ms,
      ease,
      onUpdate: () => onStep(moving.value),
      onComplete: () => {
        this.stop(name);
        onEnd();
      },
    });
  }

  /** Repeats from 0 to 1 until it is stopped. Only for work that is really going on. */
  repeat(
    name: string,
    options: { ms: number; fps: number },
    onStep: (value: number) => void,
  ): void {
    this.stop(name);
    if (!this.isOn) return;
    const moving = { value: 0 };
    const timeline = createTimeline(
      { duration: options.ms, loop: true, frameRate: options.fps },
      this.renderer,
    );
    this.#running.set(name, timeline);
    timeline.add(moving, {
      value: 1,
      duration: options.ms,
      ease: "linear",
      onUpdate: () => onStep(moving.value),
    });
  }

  stop(name: string): void {
    const timeline = this.#running.get(name);
    if (!timeline) return;
    this.#running.delete(name);
    timeline.pause();
    if (!this.renderer.isDestroyed) getTimelineEngine(this.renderer).unregister(timeline);
  }

  stopAll(): void {
    for (const name of this.#running.keys()) this.stop(name);
  }
}
