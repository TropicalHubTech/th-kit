import { afterAll, beforeAll } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFolderFileStore } from "./folder.ts";
import { createMemoryFileStore, createMemoryUploadStore } from "./memory.ts";
import { createPostgresUploadStore } from "./postgres.ts";
import { createS3FileStore } from "./s3.ts";
import { runFileStoreConformance, runUploadStoreConformance } from "./testing.ts";

const url = Bun.env.TEST_DATABASE_URL;
const sql = (url ? new Bun.SQL(url) : undefined) as InstanceType<typeof Bun.SQL>;
let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kit-upload-"));
  if (url) await sql.unsafe(await Bun.file(new URL("../sql/upload.sql", import.meta.url)).text());
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  if (url) await sql.close();
});

runUploadStoreConformance("memory", async () => createMemoryUploadStore());
runUploadStoreConformance(
  "postgres",
  async () => {
    await sql`TRUNCATE kit_uploads`;
    return createPostgresUploadStore(sql);
  },
  { skip: !url },
);

runFileStoreConformance("memory", async () => createMemoryFileStore(), { sizes: [1, 70_001] });
runFileStoreConformance("folder", async () => createFolderFileStore(dir));

// Any server that speaks S3: `TEST_S3_ENDPOINT=http://127.0.0.1:8333`, with a bucket called `kit-upload`.
const endpoint = Bun.env.TEST_S3_ENDPOINT;
runFileStoreConformance(
  "s3",
  async () =>
    createS3FileStore({
      endpoint: endpoint as string,
      bucket: "kit-upload",
      region: "us-east-1",
      accessKeyId: Bun.env.TEST_S3_KEY ?? "test",
      secretAccessKey: Bun.env.TEST_S3_SECRET ?? "test-secret",
      prefix: "some folder/",
    }),
  { skip: !endpoint },
);
