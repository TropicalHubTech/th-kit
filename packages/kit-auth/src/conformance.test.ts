import { createMemoryAuthStore } from "./memory.ts";
import { runAuthConformance } from "./testing.ts";

runAuthConformance("memory", async () => ({ store: createMemoryAuthStore() }));
