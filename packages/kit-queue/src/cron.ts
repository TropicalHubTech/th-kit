import { QueueDeclarationError } from "./errors.ts";

// A five-field cron expression (minute hour day-of-month month day-of-week) with lists, ranges and steps, evaluated in a
// time zone. Next fire times are pure functions of the expression and the instant, so every process computes the same ones.

interface Field {
  values: Set<number>;
  /** True when the field was `*` (matters for the day-of-month / day-of-week rule). */
  any: boolean;
}

export interface CronSchedule {
  minute: Field;
  hour: Field;
  dayOfMonth: Field;
  month: Field;
  dayOfWeek: Field;
}

const RANGES = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day of month", 1, 31],
  ["month", 1, 12],
  ["day of week", 0, 7],
] as const;

function parseField(
  text: string,
  name: string,
  min: number,
  max: number,
  expression: string,
): Field {
  const bad = (why: string): never => {
    throw new QueueDeclarationError(
      `Invalid cron "${expression}": ${name} "${text}" ${why}. Use five fields like "0 3 * * *" (minute hour day-of-month month day-of-week).`,
    );
  };
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) bad("has a bad step");
    let from: number;
    let to: number;
    if (range === "*") {
      from = min;
      to = name === "day of week" ? 6 : max;
    } else {
      const [a, b] = range.split("-");
      from = Number(a);
      to = b === undefined ? (stepText === undefined ? from : max) : Number(b);
      if (!Number.isInteger(from) || !Number.isInteger(to) || a === "" || b === "")
        bad("is not numeric");
    }
    if (from < min || to > max || from > to) bad(`is outside ${min}-${max}`);
    for (let value = from; value <= to; value += step)
      values.add(name === "day of week" && value === 7 ? 0 : value);
  }
  return { values, any: text === "*" };
}

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5)
    throw new QueueDeclarationError(
      `Invalid cron "${expression}": expected 5 fields, got ${parts.length}. Example: "*/15 * * * *".`,
    );
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts.map((text, index) => {
    const [name, min, max] = RANGES[index] as (typeof RANGES)[number];
    return parseField(text, name, min, max, expression);
  }) as [Field, Field, Field, Field, Field];
  return { minute, hour, dayOfMonth, month, dayOfWeek };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(instant: number, timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    formatters.set(timeZone, formatter);
  }
  const fields: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant)) fields[part.type] = part.value;
  return {
    minute: Number(fields.minute),
    hour: Number(fields.hour) % 24,
    day: Number(fields.day),
    month: Number(fields.month),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(fields.weekday ?? ""),
  };
}

const MINUTE = 60_000;

/** Whether the clocks went back and this wall time already happened an hour ago. */
function isRepeated(instant: number, wall: ReturnType<typeof wallClock>, timeZone: string) {
  const before = wallClock(instant - 60 * MINUTE, timeZone);
  return before.hour === wall.hour && before.minute === wall.minute;
}

/** No zone moves its clocks by more than this at once. */
const LONGEST_CLOCK_CHANGE_MS = 180 * MINUTE;
const FIVE_YEARS_MS = 5 * 366 * 86_400_000;

/**
 * The first fire time strictly after `after`, on a minute boundary, in `timeZone` (default UTC). When daylight saving ends and an
 * hour happens twice, a schedule with chosen hours fires in the first one only; one for every hour fires in both.
 */
export function nextCronTime(schedule: CronSchedule | string, after: Date, timeZone = "UTC"): Date {
  const parsed = typeof schedule === "string" ? parseCron(schedule) : schedule;
  let instant = (Math.floor(after.getTime() / MINUTE) + 1) * MINUTE;
  const limit = instant + FIVE_YEARS_MS;
  let isAfterSkip = false;
  while (instant < limit) {
    const wall = wallClock(instant, timeZone);
    if (isAfterSkip) {
      isAfterSkip = false;
      // The day that was skipped had an hour less (daylight saving started), so the jump passed midnight: go back to it, unless
      // this day has no midnight because its own clocks changed there.
      const past = (wall.hour * 60 + wall.minute) * MINUTE;
      if (
        past > 0 &&
        past <= LONGEST_CLOCK_CHANGE_MS &&
        wallClock(instant - past, timeZone).day === wall.day
      ) {
        instant -= past;
        continue;
      }
    }
    const dayMatches =
      parsed.dayOfMonth.any || parsed.dayOfWeek.any
        ? parsed.dayOfMonth.values.has(wall.day) && parsed.dayOfWeek.values.has(wall.weekday)
        : parsed.dayOfMonth.values.has(wall.day) || parsed.dayOfWeek.values.has(wall.weekday);
    if (!parsed.month.values.has(wall.month) || !dayMatches) {
      // Skip to local midnight. A daylight-saving change on the way makes the jump land early (checked again) or late (corrected above).
      instant += (1440 - (wall.hour * 60 + wall.minute)) * MINUTE;
      isAfterSkip = true;
    } else if (!parsed.hour.values.has(wall.hour)) {
      instant += Math.max(1, 60 - wall.minute) * MINUTE;
    } else if (
      !parsed.minute.values.has(wall.minute) ||
      (parsed.hour.values.size < 24 && isRepeated(instant, wall, timeZone))
    ) {
      instant += MINUTE;
    } else return new Date(instant);
  }
  throw new QueueDeclarationError(
    "The cron expression never fires within five years (for example February 31).",
  );
}
