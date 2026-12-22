const BAR_MIDDLE = 38;

/** The bar takes the colour of the ground under it, and stays green over the gradient. Written on the element so that it changes in the same frame as the page. */
export function syncBarTone(): void {
  const bar = document.querySelector<HTMLElement>("[data-bar]");
  if (!bar) return;
  const grounds = document.querySelectorAll<HTMLElement>(
    "main:not([hidden])[data-ground], main:not([hidden]) [data-ground]",
  );
  const under = [...grounds].find((node) => node.getBoundingClientRect().bottom > BAR_MIDDLE);
  bar.dataset.tone = under?.dataset.ground ?? "green";
}
