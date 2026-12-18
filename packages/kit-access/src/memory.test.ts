import { createMemoryAccessStore } from "./store.ts";
import { runAccessConformance } from "./testing.ts";

runAccessConformance("memory", async () => ({ store: createMemoryAccessStore() }));
