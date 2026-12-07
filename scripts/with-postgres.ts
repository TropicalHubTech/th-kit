// Runs a command against a throwaway Postgres container and always removes it. With TEST_DATABASE_URL set it uses that server
// instead (CI provides one). With neither Docker nor a URL it runs the command anyway: database tests then skip and say so.
import { $ } from "bun";

const command = process.argv.slice(2);
if (command.length === 0) throw new Error("usage: bun scripts/with-postgres.ts <command...>");

async function run(env: Record<string, string | undefined>): Promise<number> {
  return (await $`${command}`.env(env).nothrow()).exitCode;
}

if (Bun.env.TEST_DATABASE_URL) process.exit(await run(Bun.env));

if ((await $`docker info`.quiet().nothrow()).exitCode !== 0) {
  console.log("with-postgres: no TEST_DATABASE_URL and no Docker; database tests will be skipped");
  process.exit(await run(Bun.env));
}

const name = `th-kit-pg-${process.pid}`;
await $`docker run -d --rm --name ${name} -e POSTGRES_PASSWORD=test -p 127.0.0.1::5432 postgres:17-alpine`.quiet();
let exitCode = 1;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    // -h 127.0.0.1: the image first runs a temporary server on the unix socket only; wait for the real one on TCP.
    ready =
      (await $`docker exec ${name} pg_isready -U postgres -h 127.0.0.1`.quiet().nothrow())
        .exitCode === 0;
    if (!ready) await Bun.sleep(500);
  }
  if (!ready) throw new Error("Postgres did not become ready");
  const port = (await $`docker port ${name} 5432/tcp`.text())
    .trim()
    .split("\n")[0]
    ?.split(":")
    .pop();
  exitCode = await run({
    ...Bun.env,
    TEST_DATABASE_URL: `postgres://postgres:test@127.0.0.1:${port}/postgres`,
  });
} finally {
  await $`docker stop ${name}`.quiet().nothrow();
}
process.exit(exitCode);
