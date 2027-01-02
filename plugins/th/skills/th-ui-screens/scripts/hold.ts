#!/usr/bin/env bun
// What a button that sends something does while the answer does not come, when it fails, and when it fails again.
// Nothing reaches the server: whatever is not a GET is held and then refused here, in the browser.
// Usage: bun hold.ts <base url> "/clients/1 > Connect > Save" [...] [--fill="Name=Shop"]... [--state=<storage state .json>]
//        [--hold=1000] [--status=500] [--out=<dir>]
// The last button of each path is the one that sends; `--fill` writes in the field with that label before it.
// Ends with 1 when it finds something.

import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const DEVICES = [
  { name: "computer", width: 1440, height: 900, isMobile: false },
  { name: "phone", width: 390, height: 844, isMobile: true },
];
const PRESS_MS = 5_000;
const SETTLE_MS = 700;
/** More than this is seen. */
const MOVED_PX = 2;

const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    state: { type: "string" },
    fill: { type: "string", multiple: true, default: [] },
    hold: { type: "string", default: "1000" },
    status: { type: "string", default: "500" },
    out: { type: "string", default: "hold" },
  },
});
const [base, ...paths] = positionals;
if (!base || paths.length === 0) {
  console.error('Usage: bun hold.ts <base url> "/path > Button" [...] [--fill="Label=text"]...');
  process.exit(1);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const HOLD_MS = Number(values.hold);

type Look = {
  top: number;
  left: number;
  width: number;
  isBusy: boolean;
  isThere: boolean;
  openFields: string[];
  hasFocus: boolean;
  alerts: string[];
};
/** Runs in the page, with the button that was pressed. */
function look(button: Element): Look {
  const box = button.getBoundingClientRect();
  const isInView = (element: Element) => {
    const { top, bottom, height } = element.getBoundingClientRect();
    return height > 0 && top < innerHeight && bottom > 0;
  };
  const scope = button.closest("dialog, [role=dialog], form") ?? document.createElement("div");
  return {
    top: box.top,
    left: box.left,
    width: box.width,
    isThere: button.isConnected && box.height > 0,
    isBusy:
      button.matches(":disabled, [aria-disabled=true], [aria-busy=true]") ||
      button.closest("[aria-busy=true], [inert]") !== null,
    openFields: [...scope.querySelectorAll("input, textarea, select")]
      .filter((field) => isInView(field) && !field.matches(":disabled, :read-only, [readonly]"))
      .map((field) => field.getAttribute("aria-label") ?? field.getAttribute("name") ?? field.id),
    hasFocus: document.activeElement !== null && document.activeElement !== document.body,
    alerts: [...document.querySelectorAll("[role=alert], [role=status], [aria-live]")]
      .filter((element) => isInView(element) && element.textContent?.trim())
      .map((element) => element.textContent?.trim() ?? ""),
  };
}

const { chromium } = await import(Bun.resolveSync("playwright", process.cwd()));
const browser = await chromium.launch();
const findings: string[] = [];

await Promise.all(
  paths.flatMap((path, place) =>
    DEVICES.map(async (device) => {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        isMobile: device.isMobile,
        hasTouch: device.isMobile,
        reducedMotion: "reduce",
        ...(values.state && { storageState: values.state }),
      });
      const page = await context.newPage();
      const found = (what: string) => findings.push(`${path}, ${device.name}: ${what}`);
      let isArmed = false;
      let sent = 0;
      await page.route("**/*", async (route: any) => {
        if (["GET", "HEAD", "OPTIONS"].includes(route.request().method())) return route.continue();
        // What the page sends on its own before the press is not counted, and does not leave either.
        if (isArmed) sent++;
        await Bun.sleep(HOLD_MS);
        await route
          .fulfill({
            status: Number(values.status),
            contentType: "application/json",
            body: '{"error":{"code":"held"}}',
          })
          .catch(() => undefined);
      });
      const shoot = (moment: string) =>
        page.screenshot({ path: join(out, `${place + 1}-${device.name}-${moment}.png`) });
      try {
        const [address = "/", ...presses] = path.split(" > ");
        const last = presses.pop();
        if (!last) throw new Error("no button in the path");
        await page.goto(new URL(address, base).href);
        await page.waitForTimeout(1_500);
        for (const press of presses) {
          await page.getByRole("button", { name: press }).first().click({ timeout: PRESS_MS });
          await page.waitForTimeout(SETTLE_MS);
        }
        for (const each of values.fill) {
          const [label = "", ...text] = each.split("=");
          // The label can name a button or a section too, and the one in the dialog comes last.
          for (const field of (await page.getByLabel(label).all()).reverse())
            if (await field.evaluate((one: Element) => one.matches("input, textarea, select")))
              if (await field.isVisible()) {
                await field.fill(text.join("="));
                break;
              }
        }
        // The dialog that is open answers first: the page behind it may have a button of the same name.
        const named = page.getByRole("button", { name: last });
        const inDialog = page
          .locator("dialog[open], [role=dialog]")
          .getByRole("button", { name: last });
        const button = await ((await inDialog.count()) > 0 ? inDialog : named)
          .last()
          .elementHandle({ timeout: PRESS_MS });
        await button.scrollIntoViewIfNeeded();
        const before: Look = await button.evaluate(look);
        // Other words make it wider, and that is fine while it is still under the finger.
        const middle = before.left + before.width / 2;
        const movedFrom = (now: Look) => {
          const isUnder = middle > now.left && middle < now.left + now.width;
          return Math.round(Math.hypot(now.top - before.top, isUnder ? 0 : now.left - before.left));
        };
        for (const round of ["first", "second"]) {
          sent = 0;
          isArmed = true;
          // Two quick presses, as of somebody in a hurry.
          const box = await button.boundingBox();
          if (!box) {
            found(`the button is gone before the ${round} try`);
            break;
          }
          await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
          await page.waitForTimeout(HOLD_MS / 2);
          const waiting: Look = await button.evaluate(look);
          await shoot(`${round}-waiting`);
          if (sent === 0) {
            found(`nothing was sent in the ${round} try: a field to fill, or another button?`);
            break;
          }
          if (sent > 1) found(`two quick presses sent ${sent} times`);
          if (!waiting.isThere) found("the button goes away before the answer");
          else if (!waiting.isBusy)
            found("nothing says it is on its way: the button looks the same");
          if (waiting.isThere && movedFrom(waiting) > MOVED_PX)
            found(`the button moves ${movedFrom(waiting)} px while it waits, ${round} try`);
          if (waiting.openFields.length > 0)
            found(`can still be written in while it goes: ${waiting.openFields.join(", ")}`);
          await page.waitForTimeout(HOLD_MS + SETTLE_MS);
          const failed: Look = await button.evaluate(look);
          await shoot(`${round}-failed`);
          if (!failed.isThere) {
            found("the button is gone after the failure, with no way to try again");
            break;
          }
          if (movedFrom(failed) > MOVED_PX)
            found(`the button moves ${movedFrom(failed)} px when it fails, ${round} try`);
          if (failed.isBusy) found("the button stays off after the failure");
          if (!failed.alerts.some((alert) => !before.alerts.includes(alert)))
            found(`the failure is not told in view, ${round} try`);
          if (!failed.hasFocus && !device.isMobile) found("the focus is lost after the failure");
        }
      } catch (error) {
        found(`NOT checked: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
      }
      await context.close();
    }),
  ),
);
await browser.close();

const unique = [...new Set(findings)].toSorted();
console.log(unique.length > 0 ? unique.join("\n") : "nothing found");
console.log(`\n${paths.length} buttons, pictures in ${out}`);
if (unique.length > 0) process.exitCode = 1;
