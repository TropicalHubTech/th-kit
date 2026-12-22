import { findReadingPlace, keepReadingPlace } from "./reading-place";

const WAVE_MS = 770;
const OUT = "cubic-bezier(.2,.7,.1,1)";

interface Word {
  node: HTMLSpanElement;
  x: number;
  y: number;
}

export const isInView = (box: { top: number; bottom: number; height: number }): boolean =>
  box.height > 0 && box.bottom > 0 && box.top < innerHeight;

/** A copy of each visible word of an element, on the free layer, exactly over the word in the page. */
function wordsOf(element: HTMLElement): Word[] {
  const css = getComputedStyle(element);
  const range = document.createRange();
  const text = element.firstChild;
  if (!(text instanceof Text)) return [];
  const words: Word[] = [];
  const add = (from: number, to: number) => {
    range.setStart(text, from);
    range.setEnd(text, to);
    const boxes = range.getClientRects();
    // a word broken at its hyphen is two words on screen
    if (boxes.length > 1 && to - from > 1 && text.data.slice(from, to - 1).includes("-")) {
      const cut = text.data.indexOf("-", from) + 1;
      add(from, cut);
      add(cut, to);
      return;
    }
    const box = boxes[0];
    if (!box || !isInView(box)) return;
    const node = document.createElement("span");
    node.textContent = text.data.slice(from, to);
    node.style.cssText = `left:${box.left + scrollX}px;top:${box.top + scrollY}px;font:${css.fontStyle} ${css.fontWeight} ${css.fontSize}/${box.height}px ${css.fontFamily};letter-spacing:${css.letterSpacing};color:${css.color}`;
    words.push({ node, x: box.left, y: box.top });
  };
  for (const match of text.data.matchAll(/\S+/g)) add(match.index, match.index + match[0].length);
  return words;
}

/**
 * Changes the words of a view in a wave that starts at the place being read. `commit` writes the new words at once; the place
 * stays at the same height. Returns a function that ends the wave early, or nothing when there is no movement.
 */
export function changeWords({
  view,
  layer,
  isStill,
  commit,
}: {
  view: HTMLElement;
  layer: HTMLElement;
  isStill: boolean;
  commit: () => void;
}): (() => void) | undefined {
  const texts = [...view.querySelectorAll<HTMLElement>("[data-words]")];
  const blocks = [...view.querySelectorAll<HTMLElement>("[data-block]")];
  const middle = innerHeight / 2;
  const place = findReadingPlace([...texts, ...blocks]);
  if (!place) {
    commit();
    return;
  }
  const was = place.getBoundingClientRect();
  const blockTops = blocks.map((node) => node.getBoundingClientRect().top);
  const old = isStill ? [] : texts.flatMap(wordsOf);
  const scrollBefore = scrollY;

  commit();
  keepReadingPlace(view, place, was.top);
  if (isStill) return;

  const slid = scrollY - scrollBefore;
  const fresh = texts.flatMap(wordsOf);
  const far = Math.hypot(innerWidth * 0.4, middle);
  const delayOf = ({ x, y }: Word) =>
    Math.min(1, Math.hypot((x - was.left) * 0.4, y - middle) / far) * 380;
  for (const { node } of old) node.style.top = `${parseFloat(node.style.top) + slid}px`;
  layer.replaceChildren(...old.map((word) => word.node), ...fresh.map((word) => word.node));
  for (const node of texts) node.style.opacity = "0";

  const moves = [
    ...old.map((word) =>
      word.node.animate(
        { opacity: [1, 0], transform: ["none", "translateY(-.3em)"] },
        { duration: 130, delay: delayOf(word), easing: "ease-in", fill: "both" },
      ),
    ),
    ...fresh.map((word) =>
      word.node.animate(
        { opacity: [0, 1], transform: ["translateY(.4em)", "none"] },
        { duration: 280, delay: delayOf(word) + 110, easing: OUT, fill: "both" },
      ),
    ),
  ];
  blocks.forEach((node, index) => {
    const box = node.getBoundingClientRect();
    const before = blockTops[index] ?? box.top;
    const delta = before - box.top;
    if (Math.abs(delta) <= 0.5 || Math.abs(delta) >= innerHeight) return;
    if (isInView(box) || isInView({ top: before, bottom: before + box.height, height: box.height }))
      node.animate(
        { transform: [`translateY(${delta}px)`, "none"] },
        { duration: 420, easing: OUT },
      );
  });

  let timer = 0;
  const settle = () => {
    clearTimeout(timer);
    for (const move of moves) move.cancel();
    layer.replaceChildren();
    for (const node of texts) node.style.opacity = "";
  };
  timer = window.setTimeout(settle, WAVE_MS);
  return settle;
}
