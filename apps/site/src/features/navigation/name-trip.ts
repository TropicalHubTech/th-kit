import styles from "../kits/components/kit.module.scss";

/** The name that travels: its copy flies from where it is to where it will be, while the view behind it changes. */
export async function travelName({
  near,
  leaving,
  layer,
  isLit,
  isCurrent,
  show,
}: {
  /** The ink of the name in the view being left. */
  near: HTMLElement;
  leaving: HTMLElement;
  layer: HTMLElement;
  isLit: boolean;
  /** False once another trip has started. */
  isCurrent: () => boolean;
  /** Changes the view and gives the ink of the name in the new one. */
  show: () => { end: HTMLElement; entering: HTMLElement } | undefined;
}): Promise<void> {
  const from = near.getBoundingClientRect();
  const css = getComputedStyle(near);
  const size = css.fontSize;
  // a name in the list travels whole; a title is dressed as one
  const name = near.closest("[data-name]");
  const traveller = name ? (name.cloneNode(true) as HTMLElement) : document.createElement("span");
  if (!name) {
    traveller.className = styles.name ?? "";
    traveller.append(near.cloneNode(true));
  }
  traveller.classList.add(styles.traveller ?? "");
  if (isLit) traveller.dataset.lit = "";
  const spacing =
    css.letterSpacing === "normal"
      ? "normal"
      : `${parseFloat(css.letterSpacing) / parseFloat(size)}em`;
  const put = (box: DOMRect, fontSize: string) => {
    traveller.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;font-size:${fontSize};line-height:${box.height}px;letter-spacing:${spacing}`;
  };
  put(from, size);
  layer.append(traveller);
  near.style.visibility = "hidden";
  document.body.dataset.moving = "";

  await leaving
    .animate({ opacity: [1, 0] }, { duration: 120, easing: "ease-out" })
    .finished.catch(() => {});
  near.style.visibility = "";
  if (!isCurrent()) return;

  const shown = show();
  if (!shown) {
    traveller.remove();
    delete document.body.dataset.moving;
    return;
  }
  const { end, entering } = shown;
  const to = end.getBoundingClientRect();
  put(to, getComputedStyle(end).fontSize);
  end.style.visibility = "hidden";
  entering.animate(
    { opacity: [0, 1] },
    { duration: 320, delay: 20, easing: "ease-out", fill: "backwards" },
  );
  if (isLit) {
    // the colours it carried drain back into ink on the way
    traveller.children[1]?.animate({ opacity: [1, 0] }, { duration: 380, fill: "both" });
    traveller.children[0]?.animate({ opacity: [0, 1] }, { duration: 380, fill: "both" });
  }
  await traveller
    .animate(
      {
        transform: [
          `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width})`,
          "none",
        ],
      },
      { duration: 460, easing: "cubic-bezier(.3,0,.1,1)" },
    )
    .finished.catch(() => {});
  end.style.visibility = "";
  traveller.remove();
  if (isCurrent()) delete document.body.dataset.moving;
}
