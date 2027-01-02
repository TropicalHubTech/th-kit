#!/usr/bin/env bun
// Photographs the screens of a running app on a computer, a tablet, a phone and 320 px, light and dark, and counts what
// `references/visual-refinement.md` can measure, plus accessibility, focus with no mark and errors of the page.
// Playwright comes from the project it is run in, and so does axe-core; without axe-core, accessibility is not counted.
// Usage: bun screens.ts <base url> <path>... [--state=<storage state .json>] [--out=<dir>] [--wait=1500] [--brand=<name>]...
// "/clients/1 > Install" opens the path and presses that button: panels and dialogs have brands too.
// The dark pictures ask for dark in both ways: the setting of the device and `data-theme` on <html>.
// Ends with 1 when a known brand is named with no logo beside it in any panel, form, row or section of the screens.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const DEVICES = [
  { name: "computer", width: 1440, height: 900, isMobile: false },
  { name: "tablet", width: 820, height: 1180, isMobile: true },
  { name: "phone", width: 390, height: 844, isMobile: true },
  { name: "narrow", width: 320, height: 640, isMobile: true },
];
const THEMES = ["light", "dark"] as const;
const TALLEST = 5_000;
const TABS = 40;
const PRESS_MS = 5_000;
const SHOWN = 12;
const UNNAMED = "brand with a picture that does not say whose it is";
const MISSING = "brand with no logo";
/** As they are written on a screen. What a project has beyond these comes in `--brand`. */
const BRANDS = [
  ..."HubSpot GitHub GitLab Bitbucket Slack Discord WhatsApp Telegram Gmail Outlook Zoom Notion Figma Canva Jira".split(
    " ",
  ),
  ..."Trello Asana Zendesk Intercom Salesforce Pipedrive SAP TOTVS Oracle Shopify Stripe PayPal Pix Visa".split(
    " ",
  ),
  ..."Mastercard Claude Anthropic ChatGPT OpenAI Gemini Copilot Cursor Grok Windows Linux Ubuntu macOS Android iOS".split(
    " ",
  ),
  ..."Chrome Safari Firefox Instagram Facebook LinkedIn YouTube TikTok AWS Azure Vercel Cloudflare Sentry".split(
    " ",
  ),
  ..."Docker PDF Excel PowerPoint".split(" "),
  "Google Drive",
  "Google Calendar",
  "Microsoft Teams",
];

type Counts = Record<string, number>;
type Audit = Record<string, Counts>;

const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    state: { type: "string" },
    out: { type: "string", default: "screens" },
    wait: { type: "string", default: "1500" },
    brand: { type: "string", multiple: true, default: [] },
  },
});
const [base, ...paths] = positionals;
if (!base || paths.length === 0) {
  console.error("Usage: bun screens.ts <base url> <path>... [--state=login.json] [--out=<dir>]");
  process.exit(1);
}
const BRAND_CHECK = { brands: [...BRANDS, ...values.brand], missing: MISSING, unnamed: UNNAMED };
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

/** Runs in the page. Every count is a clue for a person to look at, not a verdict. */
function audit({
  brands,
  missing,
  unnamed,
  isTouch,
}: typeof BRAND_CHECK & { isTouch: boolean }): Audit {
  const SCALE = new Set([0, 1, 2, 4, 8, 12, 16, 24, 32, 48]);
  const CLEAR = "rgba(0, 0, 0, 0)";
  const PICTURE = "svg, img, picture, [data-brand]";
  const found: Audit = {
    "corner by kind and height": {},
    "space off the scale": {},
    "weight of the texts": {},
    "size of the texts": {},
    "icon size": {},
    "icon with a background": {},
    shadow: {},
    gradient: {},
    "card inside a card": {},
    "sideways scroll": {},
    "card with only text": {},
    "corner that does not follow the one around it": {},
    "text cut with no ellipsis": {},
    "control with something painted over it": {},
    "control cut by what holds it": {},
    "target under 44 px on touch": {},
    [unnamed]: {},
    [missing]: {},
  };
  const add = (list: string, key: string) => {
    const counts = found[list];
    if (counts) counts[key] = (counts[key] ?? 0) + 1;
  };
  const nameOf = (element: Element) =>
    (element.getAttribute("class") ?? "").split(" ")[0] || element.tagName.toLowerCase();
  const isCard = (element: Element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return (
      box.width > 160 &&
      box.height > 48 &&
      box.height < innerHeight * 2 &&
      Number.parseFloat(style.borderTopLeftRadius) > 0 &&
      (style.backgroundColor !== CLEAR || Number.parseFloat(style.borderTopWidth) > 0) &&
      !/^(BUTTON|INPUT|TEXTAREA|SELECT|A|MAIN|DIALOG)$/.test(element.tagName)
    );
  };
  for (const element of document.querySelectorAll("body *")) {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility === "hidden") continue;
    if (element.tagName === "svg") {
      add("icon size", `${Math.round(box.width)} px`);
      const holder = element.parentElement;
      const around = holder?.getBoundingClientRect();
      if (holder && around && around.width <= 56 && !holder.closest("button, a"))
        if (getComputedStyle(holder).backgroundColor !== CLEAR)
          add("icon with a background", nameOf(holder));
      continue;
    }
    if (element.closest("svg")) continue;
    const corner = Number.parseFloat(style.borderTopLeftRadius);
    const isSeen =
      style.backgroundColor !== CLEAR ||
      style.backgroundImage !== "none" ||
      style.boxShadow !== "none" ||
      Number.parseFloat(style.borderTopWidth) > 0;
    if (corner && isSeen)
      add(
        "corner by kind and height",
        `${corner >= box.height / 2 ? "round" : `${corner} px`}, ${nameOf(element)}, ${Math.round(box.height)} high`,
      );
    for (const side of ["paddingTop", "paddingLeft", "rowGap", "columnGap", "marginTop"] as const) {
      const value = Math.abs(Number.parseFloat(style[side]));
      if (value && !SCALE.has(value) && value < 96)
        add("space off the scale", `${value} px, ${side}, ${nameOf(element)}`);
    }
    const hasWords = [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    );
    if (hasWords) {
      add("weight of the texts", style.fontWeight);
      add("size of the texts", style.fontSize);
      if (
        element.scrollWidth > element.clientWidth + 1 &&
        element.clientWidth > 1 &&
        /hidden|clip/.test(style.overflowX) &&
        style.textOverflow !== "ellipsis"
      )
        add("text cut with no ellipsis", (element.textContent ?? "").trim().slice(0, 40));
    }
    // A ring has no blur and no distance: it is an outline, not a shadow.
    if (
      style.boxShadow !== "none" &&
      !style.boxShadow.includes("inset") &&
      !/ 0px 0px 0px \d/.test(style.boxShadow)
    )
      add("shadow", `${nameOf(element)}: ${style.boxShadow}`);
    if (style.backgroundImage.includes("gradient")) add("gradient", nameOf(element));
    if (isCard(element)) {
      let above = element.parentElement;
      while (above && !isCard(above)) above = above.parentElement;
      if (above) add("card inside a card", `${nameOf(above)} > ${nameOf(element)}`);
      if (!element.querySelector(PICTURE)) add("card with only text", nameOf(element));
    }
  }
  const CONTROL = "button, a[href], input:not([type=hidden]), select, textarea, [role=button]";
  const wordsIn = (element: Element) =>
    (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40) ||
    nameOf(element);
  const isPainted = (element: Element) =>
    [undefined, "::before", "::after"].some((part) => {
      const style = getComputedStyle(element, part);
      if (part && style.content === "none") return false;
      return style.backgroundColor !== CLEAR || style.backgroundImage !== "none";
    });
  // What lets the pointer through can still hide what is under it: for this check, everything takes the pointer.
  const solid = document.createElement("style");
  solid.textContent = "* { pointer-events: auto !important }";
  for (const control of document.querySelectorAll(CONTROL)) {
    const box = control.getBoundingClientRect();
    if (
      !box.width ||
      !box.height ||
      !control.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    )
      continue;
    const corner = Number.parseFloat(getComputedStyle(control).borderTopRightRadius);
    let around = control.parentElement;
    while (around && !isCard(around)) around = around.parentElement;
    if (around && corner && corner < box.height / 2) {
      const outer = around.getBoundingClientRect();
      const outerCorner = Number.parseFloat(getComputedStyle(around).borderTopRightRadius);
      const gap = Math.max(outer.right - box.right, box.top - outer.top);
      if (gap > 0 && gap < outerCorner && corner > outerCorner - gap + 2)
        add(
          "corner that does not follow the one around it",
          `${corner} px inside ${outerCorner} px, ${Math.round(gap)} px apart: ${wordsIn(control)}`,
        );
    }
    // At rest nobody sees it: the cut shows in the background of the hover and in the ring of the focus.
    let holder = control.parentElement;
    while (holder && getComputedStyle(holder).overflowX === "visible")
      holder = holder.parentElement;
    if (holder && holder !== document.body && holder.scrollWidth <= holder.clientWidth + 48) {
      const edge = holder.getBoundingClientRect();
      const cut = Math.round(Math.max(edge.left - box.left, box.right - edge.right));
      if (cut > 1 && cut < box.width)
        add("control cut by what holds it", `${cut} px: ${wordsIn(control)}`);
    }
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const isOwn = (element: Element | null) =>
      element !== null && (control.contains(element) || element.contains(control));
    document.head.append(solid);
    const stack = document.elementsFromPoint(x, y);
    solid.remove();
    const above = stack.slice(0, Math.max(0, stack.indexOf(control)));
    const cover = above.find(
      (element) =>
        !isOwn(element) && element.checkVisibility({ opacityProperty: true }) && isPainted(element),
    );
    if (cover)
      add("control with something painted over it", `${wordsIn(control)}, under ${nameOf(cover)}`);
    // A link in the middle of a sentence has the height of the line.
    const isInSentence = [...(control.parentElement?.childNodes ?? [])].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    );
    if (!isTouch || isInSentence || control.closest("label")) continue;
    // The area can be larger than the drawing, so what counts is who answers 21 px from the center.
    const answers = (atX: number, atY: number) =>
      control.contains(document.elementFromPoint(atX, atY));
    const isNarrow = box.width < 44 && !(answers(x - 21, y) && answers(x + 21, y));
    const isLow = box.height < 44 && !(answers(x, y - 21) && answers(x, y + 21));
    if (isNarrow || isLow)
      add(
        "target under 44 px on touch",
        `${Math.round(box.width)} × ${Math.round(box.height)}: ${wordsIn(control)}`,
      );
  }
  // A label names the thing (title, button, option, row); a sentence that mentions it in passing asks for no logo.
  const labels = [...document.querySelectorAll("body *")].filter((element) => {
    const words = element.textContent?.trim() ?? "";
    const isOwn = [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    );
    return (
      isOwn &&
      words.length <= 40 &&
      !/[.!?:]$/.test(words) &&
      !element.closest("svg, script, style, pre, code") &&
      element.checkVisibility({ visibilityProperty: true })
    );
  });
  // A logo in one place does not excuse another: each panel, form, row and section answers for itself.
  const PLACE = "dialog, [role=dialog], form, li, tr, article, section, main";
  const places = new Map<Element, Element[]>();
  for (const label of labels) {
    const place = label.closest(PLACE) ?? document.body;
    places.set(place, [...(places.get(place) ?? []), label]);
  }
  // Two names of one thing: the logo is that of the second.
  const wordsOf = (label: Element) =>
    (label.textContent ?? "").replaceAll("GitHub Copilot", "Copilot");
  for (const [brand, inPlace] of brands.flatMap((each) =>
    [...places.values()].map((group) => [each, group] as const),
  )) {
    const name = new RegExp(`(^|[^\\p{L}\\d])${brand}($|[^\\p{L}\\d])`, "u");
    const naming = inPlace.filter((label) => name.test(wordsOf(label)));
    if (naming.length === 0) continue;
    // The picture is in the same line as the label, a few elements up at most.
    const pictures = naming.flatMap((label) => {
      const line = label.getBoundingClientRect();
      let holder: Element = label;
      for (let up = 0; up < 3 && holder.parentElement; up++) holder = holder.parentElement;
      return [...holder.querySelectorAll(PICTURE)].filter((picture) => {
        const box = picture.getBoundingClientRect();
        return box.width > 0 && box.bottom > line.top - 8 && box.top < line.bottom + 8;
      });
    });
    const label = `${brand}: "${naming[0]?.textContent?.trim()}"`;
    if (pictures.length === 0) add(missing, label);
    else {
      const key = brand.toLowerCase().replaceAll(" ", "");
      const isNamed = pictures.some((picture) =>
        [picture, picture.parentElement].some((element) =>
          [
            ...(element?.getAttributeNames() ?? [])
              .filter((attribute) => attribute !== "d")
              .map((attribute) => element?.getAttribute(attribute) ?? ""),
            element?.querySelector("title")?.textContent ?? "",
          ].some((value) =>
            value
              .toLowerCase()
              .replaceAll(/[\s_-]/g, "")
              .includes(key),
          ),
        ),
      );
      if (!isNamed) add(unnamed, label);
    }
  }
  const extra = document.documentElement.scrollWidth - innerWidth;
  if (extra > 0) add("sideways scroll", `${extra} px`);
  return found;
}

type Place = { control: Element; words: string; x: number };
type Marked = typeof globalThis & { places?: Place[] };

/** Runs in the page, before a press: where each control is. */
function markPlaces(): void {
  (globalThis as Marked).places = [...document.querySelectorAll("button, a[href], input")].map(
    (control) => ({
      control,
      words: (control.getAttribute("aria-label") ?? control.textContent ?? "").trim().slice(0, 40),
      x: control.getBoundingClientRect().left,
    }),
  );
}
/** Runs in the page, after it: what stayed and went sideways. Down is where a panel pushes things. */
function movedSideways(): string[] {
  return ((globalThis as Marked).places ?? []).flatMap(({ control, words, x }) => {
    const box = control.getBoundingClientRect();
    const by = Math.round(box.left - x);
    return box.width > 0 && Math.abs(by) > 1 ? [`${by} px: ${words}`] : [];
  });
}

/** Runs in the page: how the focused one looks with the focus and without it. True when nothing changes. */
function isFocusUnseen(): string | null {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || element === document.body) return null;
  const lookOf = () =>
    [element, element.parentElement, element.parentElement?.parentElement]
      .filter((each) => each instanceof Element)
      .flatMap((each) =>
        [undefined, "::before", "::after"].map((part) => {
          const style = getComputedStyle(each, part);
          return `${style.outline} ${style.boxShadow} ${style.borderColor} ${style.backgroundColor} ${style.textDecoration}`;
        }),
      )
      .join("|");
  const focused = lookOf();
  element.blur();
  if (focused !== lookOf()) return "";
  return (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40);
}

const axe = await (async () => {
  try {
    return await Bun.file(Bun.resolveSync("axe-core/axe.min.js", process.cwd())).text();
  } catch {
    return null;
  }
})();
type Violation = { id: string; help: string; nodes: { target: string[] }[] };
/** Runs in the page. */
async function accessibility(): Promise<Violation[]> {
  const { axe: checker } = globalThis as unknown as {
    axe: { run: (options: object) => Promise<{ violations: Violation[] }> };
  };
  const { violations } = await checker.run({
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  });
  return violations.map(({ id, help, nodes }) => ({
    id,
    help,
    nodes: nodes.map(({ target }) => ({ target })),
  }));
}

const { chromium } = await import(Bun.resolveSync("playwright", process.cwd()));
const browser = await chromium.launch();
const audits: Record<string, Audit> = {};
const pictures = new Map<string, Buffer>();
/** Panels nobody saw: an open question, not a clean screen. */
const unpressed = new Set<string>();

await Promise.all(
  DEVICES.flatMap((device) =>
    THEMES.map(async (theme) => {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        isMobile: device.isMobile,
        hasTouch: device.isMobile,
        colorScheme: theme,
        reducedMotion: "reduce",
        ...(values.state && { storageState: values.state }),
      });
      for (const path of paths) {
        const page = await context.newPage();
        const errors: Counts = {};
        const note = (error: string) => {
          errors[error] = (errors[error] ?? 0) + 1;
        };
        page.on("pageerror", (error: Error) => note(error.message.slice(0, 160)));
        page.on("console", (message: { type: () => string; text: () => string }) => {
          // A failed request is told below, with its address.
          if (message.type() === "error" && !message.text().startsWith("Failed to load resource"))
            note(message.text().slice(0, 160));
        });
        page.on("response", (response: { status: () => number; url: () => string }) => {
          if (response.status() >= 400)
            note(`${response.status()} ${new URL(response.url()).pathname}`);
        });
        const [address = "/", ...presses] = path.split(" > ");
        await page.goto(new URL(address, base).href);
        await page.waitForTimeout(Number(values.wait));
        // Many apps follow the choice of the person, not the device.
        await page.evaluate((chosen) => {
          document.documentElement.dataset.theme = chosen;
        }, theme);
        const moved: Counts = {};
        for (const press of presses) {
          await page.evaluate(markPlaces);
          try {
            await page.getByRole("button", { name: press }).first().click({ timeout: PRESS_MS });
          } catch {
            unpressed.add(`${press}, on ${address}, ${device.name}`);
            break;
          }
          await page.waitForTimeout(600);
          for (const each of await page.evaluate(movedSideways)) moved[each] = 1;
        }
        const name = `${path.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${device.name}`;
        if (theme === "light")
          audits[name] = {
            ...(await page.evaluate(audit, { ...BRAND_CHECK, isTouch: device.isMobile })),
            "control that went sideways after a press": moved,
          };
        const violations: Counts = {};
        if (axe) {
          await page.evaluate(axe);
          for (const { id, help, nodes } of (await page.evaluate(accessibility)) as Violation[])
            violations[`${id}: ${help}, ${theme}, ${nodes[0]?.target.join(" ")}`] = nodes.length;
        }
        pictures.set(
          `${name}-${theme}`,
          await page.screenshot({ path: join(out, `${name}-${theme}.png`) }),
        );
        // An app scrolls inside a panel, which a full page picture cuts: the window grows to hold it.
        const height = await page.evaluate(() =>
          Math.max(
            document.documentElement.scrollHeight,
            ...[...document.querySelectorAll("body *")]
              .filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY))
              .filter((element) => element.clientWidth > innerWidth / 2)
              .map((element) => element.scrollHeight + element.getBoundingClientRect().top),
          ),
        );
        if (height > device.height + 20) {
          await page.setViewportSize({
            width: device.width,
            height: Math.min(Math.ceil(height), TALLEST),
          });
          await page.waitForTimeout(300);
          await page.screenshot({ path: join(out, `${name}-${theme}-whole.png`) });
        }
        const unseen: Counts = {};
        if (theme === "light" && !device.isMobile)
          for (let tab = 0; tab < TABS; tab++) {
            await page.keyboard.press("Tab");
            const name = (await page.evaluate(isFocusUnseen)) as string | null;
            if (name === null) break;
            if (name) unseen[name] = 1;
          }
        // The dark one is counted only for what depends on the color, and for what broke.
        const inDark = theme === "dark" ? `${name} dark` : name;
        audits[inDark] = {
          ...audits[inDark],
          "accessibility (axe)": violations,
          "focus with no mark": unseen,
          "error of the page": errors,
        };
        await page.close();
      }
      await context.close();
    }),
  ),
);
await browser.close();
writeFileSync(join(out, "audit.json"), JSON.stringify(audits, null, 2));

const total: Audit = {};
for (const screen of Object.values(audits))
  for (const [list, counts] of Object.entries(screen))
    for (const [key, count] of Object.entries(counts)) {
      const sums = (total[list] ??= {});
      sums[key] = (sums[key] ?? 0) + count;
    }
for (const [list, counts] of Object.entries(total)) {
  const sorted = Object.entries(counts).toSorted(([, one], [, other]) => other - one);
  console.log(`\n${list}`);
  if (sorted.length === 0) console.log("  none");
  for (const [key, count] of sorted.slice(0, SHOWN)) console.log(`  ${count} × ${key}`);
  if (sorted.length > SHOWN) console.log(`  and ${sorted.length - SHOWN} more in audit.json`);
}
if (unpressed.size > 0)
  console.log(
    `\nbutton not found, so what it opens was NOT seen\n  ${[...unpressed].join("\n  ")}`,
  );
if (!axe) console.log("\naxe-core is not in this folder: accessibility was NOT counted");
const screens = Object.keys(audits).filter((name) => !name.endsWith(" dark"));
const same = screens.filter((name) => {
  const light = pictures.get(`${name}-light`);
  return light && pictures.get(`${name}-dark`)?.equals(light);
});
if (same.length > 0)
  console.log(
    `\ndark is the same picture as light: a screen with one look, or dark was not seen\n  ${same.join("\n  ")}`,
  );
console.log(`\n${screens.length} screens in ${out}`);
if (Object.keys(total[MISSING] ?? {}).length > 0) process.exitCode = 1;
