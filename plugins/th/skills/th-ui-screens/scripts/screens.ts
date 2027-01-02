#!/usr/bin/env bun
// Photographs the screens of a running app on a computer, a tablet and a phone, light and dark, and counts what
// `references/visual-refinement.md` can measure. Playwright comes from the project it is run in.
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
];
const THEMES = ["light", "dark"] as const;
const TALLEST = 5_000;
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
function audit({ brands, missing, unnamed }: typeof BRAND_CHECK): Audit {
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

const { chromium } = await import(Bun.resolveSync("playwright", process.cwd()));
const browser = await chromium.launch();
const audits: Record<string, Audit> = {};
const pictures = new Map<string, Buffer>();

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
        const [address = "/", ...presses] = path.split(" > ");
        await page.goto(new URL(address, base).href);
        await page.waitForTimeout(Number(values.wait));
        // Many apps follow the choice of the person, not the device.
        await page.evaluate((chosen) => {
          document.documentElement.dataset.theme = chosen;
        }, theme);
        for (const press of presses) {
          await page.getByRole("button", { name: press }).first().click();
          await page.waitForTimeout(600);
        }
        const name = `${path.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${device.name}`;
        if (theme === "light") audits[name] = await page.evaluate(audit, BRAND_CHECK);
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
const same = Object.keys(audits).filter((name) => {
  const light = pictures.get(`${name}-light`);
  return light && pictures.get(`${name}-dark`)?.equals(light);
});
if (same.length > 0)
  console.log(`\ndark is the same picture as light: a screen with one look, or dark was not seen\n  ${same.join("\n  ")}`);
console.log(`\n${Object.keys(audits).length} screens in ${out}`);
if (Object.keys(total[MISSING] ?? {}).length > 0) process.exitCode = 1;
