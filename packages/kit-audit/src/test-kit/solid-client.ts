/**
 * Under Bun, `solid-js` resolves to its server build, where effects never run. The contract tested here is about effects, so the
 * tests of `src/solid` import this file first: it puts the client build in place.
 */
import { mock } from "bun:test";

const client = (await import("solid-js/dist/solid.js" as string)) as Record<string, unknown>;
void mock.module("solid-js", () => client);
