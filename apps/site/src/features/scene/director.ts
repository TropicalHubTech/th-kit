import { SCENES, type SceneId } from "./scenes";
import { doneAtRest, type Step } from "./step";

/** How long the finished picture is held before its first telling, so that a page never resets as it appears. */
const FIRST_HOLD_MS = 1200;
/** Pictures this close to each other in distance from the middle are side by side, and take turns. */
const SIDE_BY_SIDE_PX = 40;

interface Player {
  node: HTMLElement;
  play: (whenOver: () => void, holdMs: number) => void;
  rest: () => void;
}

function createPlayer(node: HTMLElement, steps: readonly Step[]): Player {
  let timer = 0;
  let isPlaying = false;
  let onEnd = () => {};
  const enter = (index: number) => {
    const step = steps[index] as Step;
    node.dataset.done = step.clear ? "" : `${node.dataset.done} ${step.name}`.trim();
    node.dataset.now = step.name;
    timer = window.setTimeout(() => {
      if (index + 1 < steps.length) enter(index + 1);
      else {
        enter(0);
        onEnd();
      }
    }, step.ms);
  };
  return {
    node,
    play(whenOver, holdMs) {
      onEnd = whenOver;
      if (isPlaying) return;
      isPlaying = true;
      if (holdMs) timer = window.setTimeout(() => enter(0), holdMs);
      else enter(0);
    },
    rest() {
      isPlaying = false;
      clearTimeout(timer);
      node.dataset.done = doneAtRest(steps);
      node.dataset.now = "still";
    },
  };
}

/**
 * Only the picture nearest the middle of the window plays; none with the tab hidden, the view hidden or less motion asked
 * for. Returns a function that stops everything.
 */
export function directScenes(host: HTMLElement): () => void {
  const stillness = matchMedia("(prefers-reduced-motion: reduce)");
  const players = new Map<HTMLElement, Player>();
  let star: Player | undefined;
  let holdMs = FIRST_HOLD_MS;

  const playerOf = (node: HTMLElement): Player => {
    const known = players.get(node);
    if (known) return known;
    const player = createPlayer(node, SCENES[node.dataset.scene as SceneId]);
    players.set(node, player);
    return player;
  };

  const distanceOf = (node: HTMLElement) => {
    const box = node.getBoundingClientRect();
    const seen = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
    return box.height && seen > Math.min(160, box.height * 0.3)
      ? Math.abs(box.top + box.height / 2 - innerHeight / 2)
      : Infinity;
  };

  const nearest = (): Player[] => {
    if (document.hidden || stillness.matches) return [];
    const list = [...host.querySelectorAll<HTMLElement>("[data-scene]")].map((node) => ({
      node,
      distance: distanceOf(node),
    }));
    const least = Math.min(...list.map((item) => item.distance));
    if (least === Infinity) return [];
    return list
      .filter((item) => item.distance - least < SIDE_BY_SIDE_PX)
      .map((item) => playerOf(item.node));
  };

  const give = (player: Player | undefined) => {
    if (player !== star) {
      star?.rest();
      star = player;
    }
    star?.play(() => {
      const level = nearest();
      if (star && level.length > 1) give(level[(level.indexOf(star) + 1) % level.length]);
    }, holdMs);
    if (star) holdMs = 0;
  };

  const choose = () => {
    const level = nearest();
    if (!star || !level.includes(star)) give(level[0]);
  };

  addEventListener("scroll", choose, { passive: true });
  addEventListener("resize", choose);
  document.addEventListener("visibilitychange", choose);
  stillness.addEventListener("change", choose);
  // the view hidden behind a details page has no size
  const sizes = new ResizeObserver(choose);
  sizes.observe(host);

  return () => {
    removeEventListener("scroll", choose);
    removeEventListener("resize", choose);
    document.removeEventListener("visibilitychange", choose);
    stillness.removeEventListener("change", choose);
    sizes.disconnect();
    for (const player of players.values()) player.rest();
  };
}
