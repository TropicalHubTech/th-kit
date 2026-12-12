// One workflow worker process for the resume benchmark: the engine on the Postgres store, one job per step on kit-queue. With
// HANG=1 the "work" stage never returns, so the process can be killed in the middle of a step.
import { createWorker } from "../../packages/kit-queue/src/index.ts";
import {
  createPostgresDriver,
  createPostgresStore,
  fromBunSql as queueSql,
} from "../../packages/kit-queue/src/postgres.ts";
import { createWorkflowEngine } from "../../packages/kit-workflow/src/index.ts";
import { createPostgresEventStore, fromBunSql } from "../../packages/kit-workflow/src/postgres.ts";
import { createWorkflowQueue } from "../../packages/kit-workflow/src/queue.ts";
import { fakeProvider, checksWorkflow } from "./workflow-fixture.ts";

const url = Bun.env.DATABASE_URL as string;
const hang = Bun.env.HANG === "1";
const sql = new Bun.SQL(url, { max: 4 });
const workflow = checksWorkflow("resume_bench", 3, {
  hang: { stage: "step_2", hangs: () => hang },
});
const engine = createWorkflowEngine({
  workflow,
  store: createPostgresEventStore(fromBunSql(sql)),
  provider: fakeProvider(),
  autoAdvance: false,
});
const driver = createPostgresDriver({ url });
const queue = createWorkflowQueue({
  engine,
  store: createPostgresStore(queueSql(sql)),
  attempts: 2,
});
const worker = createWorker({
  driver,
  jobs: queue.jobs,
  queues: { workflow: 4 },
  timing: {
    leaseMs: Number(Bun.env.LEASE_MS),
    heartbeatMs: Number(Bun.env.HEARTBEAT_MS),
    sweepMs: Number(Bun.env.SWEEP_MS),
    pollMs: 250,
  },
});
// The rescuer is booted but only starts claiming when told (SIGUSR1), so it cannot take the step the victim must hold.
if (Bun.env.START_ON_SIGNAL === "1")
  await new Promise<void>((resolve) => process.once("SIGUSR1", () => resolve()));
await worker.start();
console.log("ready");
process.on("SIGTERM", async () => {
  await worker.stop(500);
  process.exit(0);
});
