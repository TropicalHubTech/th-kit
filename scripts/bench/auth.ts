// `bun run bench:auth`: what every signed-in request pays (`authenticate`) and what a code request costs, on the memory and the
// Postgres store. The account directory is the in-memory fake, so the application's own account query is not included. Writes the
// `auth` section of docs/bench-latest.json.
import {
  type AuthStore,
  createFakeDelivery,
  createMemoryAccounts,
  createMemoryAuthStore,
  defineAuth,
} from "../../packages/kit-auth/src/index.ts";
import { createPostgresAuthStore } from "../../packages/kit-auth/src/postgres.ts";
import {
  cleanRun,
  medianTree,
  mergeBenchResults,
  quantile,
  qualityLog,
  REPEATS,
  root,
  round,
  startPostgres,
} from "./lib.ts";

const AUTHENTICATIONS = Number(Bun.env.BENCH_SMOKE ? 50 : 5_000);
const CODE_REQUESTS = Number(Bun.env.BENCH_SMOKE ? 10 : 500);

async function latency(iterations: number, run: (index: number) => Promise<unknown>) {
  const warmup = Math.min(iterations, 500);
  for (let index = 0; index < warmup; index++) await run(index);
  const samples: number[] = [];
  const started = performance.now();
  for (let index = warmup; index < warmup + iterations; index++) {
    const before = performance.now();
    await run(index);
    samples.push((performance.now() - before) * 1000);
  }
  const elapsedSeconds = (performance.now() - started) / 1000;
  return {
    p50Micros: round(quantile(samples, 0.5), 1),
    p99Micros: round(quantile(samples, 0.99), 1),
    perSecond: Math.round(iterations / elapsedSeconds),
  };
}

async function setUp(store: AuthStore) {
  const directory = createMemoryAccounts();
  const delivery = createFakeDelivery();
  const auth = defineAuth({
    secret: "Hn5tV8qLc2WxR9pK4mZd7FjB3sYg6AeQ",
    allowFakes: true,
    store,
    accounts: directory.accounts,
    methods: { code: true },
    deliverCode: delivery.deliver,
    limits: { codeRequests: { maxPerNetwork: 1_000_000, maxPerSite: 1_000_000 } },
  });
  const email = "bench@example.test";
  directory.add(email);
  const { browserToken } = await auth.requestCode({
    email,
    ip: "198.51.100.1",
    browserToken: null,
  });
  await auth.settled();
  const { token } = await auth.verifyCode({
    email,
    code: delivery.codeFor(email),
    browserToken,
    ip: "198.51.100.1",
  });
  return { auth, token };
}

const memory = async () => {
  const { auth, token } = await setUp(createMemoryAuthStore());
  return { authenticate: await latency(AUTHENTICATIONS, () => auth.authenticate(token)) };
};

const database = await startPostgres();
const sql = new Bun.SQL(database.url);
try {
  await sql.unsafe(await Bun.file(`${root}packages/kit-auth/sql/auth.sql`).text());
  const postgres = async () => {
    await sql.unsafe("TRUNCATE kit_auth_attempts, kit_auth_codes, kit_auth_sessions");
    const { auth, token } = await setUp(createPostgresAuthStore(sql));
    const authenticate = await latency(AUTHENTICATIONS, () => auth.authenticate(token));
    const requestCode = await latency(CODE_REQUESTS, (index) =>
      auth.requestCode({
        email: `p${index}@example.test`,
        ip: "198.51.100.2",
        browserToken: null,
      }),
    );
    await auth.settled();
    return { authenticate, requestCode };
  };

  const runs = [];
  for (let run = 0; run < REPEATS; run++)
    runs.push(
      await cleanRun("auth", async () => ({ memory: await memory(), postgres: await postgres() })),
    );
  const results = medianTree(runs);
  console.log(JSON.stringify(results, null, 2));
  mergeBenchResults({
    auth: {
      ...results,
      postgresVersion: database.version,
      authentications: AUTHENTICATIONS,
      codeRequests: CODE_REQUESTS,
      quality: qualityLog,
    },
  });
} finally {
  await sql.close();
  await database.stop();
}
