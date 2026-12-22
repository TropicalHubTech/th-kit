/** The element nearest the middle of the screen: what the person is most likely reading. */
export function findReadingPlace(candidates: HTMLElement[]): HTMLElement | undefined {
  const middle = innerHeight / 2;
  const distance = (node: HTMLElement) => {
    const box = node.getBoundingClientRect();
    return box.height ? Math.max(0, box.top - middle, middle - box.bottom) : Infinity;
  };
  return candidates.reduce<HTMLElement | undefined>(
    (nearest, node) => (!nearest || distance(node) < distance(nearest) ? node : nearest),
    undefined,
  );
}

let releaseReserve: (() => void) | undefined;

/**
 * Scrolls so that `place` is back at `top`. Near the end of a page that became shorter there is not enough left to scroll:
 * the view then keeps the missing height, until the person scrolls far enough up not to see it go.
 */
export function keepReadingPlace(view: HTMLElement, place: HTMLElement, top: number): void {
  releaseReserve?.();
  const wanted = scrollY + place.getBoundingClientRect().top - top;
  const missing = wanted - (document.documentElement.scrollHeight - innerHeight);
  if (missing > 0.5) {
    view.style.minHeight = `${view.getBoundingClientRect().height + missing}px`;
    const onScroll = () => {
      if (scrollY + innerHeight <= document.documentElement.scrollHeight - missing)
        releaseReserve?.();
    };
    releaseReserve = () => {
      removeEventListener("scroll", onScroll);
      view.style.minHeight = "";
      releaseReserve = undefined;
    };
    addEventListener("scroll", onScroll, { passive: true });
  }
  scrollTo({ top: wanted, behavior: "instant" });
}

/** Gives back any height kept for a view that is being left. */
export function forgetReadingPlace(): void {
  releaseReserve?.();
}
