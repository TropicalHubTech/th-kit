// What an id or a timestamp may look like before it is put into a request: one id, never a list ("U1,U2" would open a group
// conversation with people nobody named).
import { SlackError } from "./errors.ts";

const ID = /^[A-Z][A-Z0-9]{2,40}$/;
const TS = /^\d{1,12}\.\d{1,9}$/;

const refuse = (what: string): never => {
  throw new SlackError({
    kind: "validation",
    operation: "input",
    hint: `${what} is not a Slack id: one id, uppercase letters and digits.`,
  });
};

/** A conversation, person or file id. */
export function checkId(value: string, what = "an id"): string {
  return typeof value === "string" && ID.test(value) ? value : refuse(what);
}

/** A message timestamp such as `1700000000.000100`. */
export function checkTs(value: string, what = "a timestamp"): string {
  if (typeof value === "string" && TS.test(value)) return value;
  throw new SlackError({
    kind: "validation",
    operation: "input",
    hint: `${what} is not a Slack timestamp such as 1700000000.000100.`,
  });
}

/** An owner (or principal) is a non-blank string: an empty one is a value that did not arrive, never a person. */
export const isOwnerId = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
