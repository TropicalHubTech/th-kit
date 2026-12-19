// The core assumes only the timer globals every JavaScript host has, so it
// compiles with neither DOM nor Node typings.
declare function setTimeout(run: () => void, ms?: number): unknown;
declare function clearTimeout(handle: unknown): void;
declare function structuredClone<T>(value: T): T;
