/** Runs under Node: `node <bundle> <fixtures folder>`. Prints how many fixtures matched byte for byte. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replayGolden, type GoldenFixture } from "./golden.ts";

const folder = process.argv[2] as string;
const files = readdirSync(folder).filter((file) => file.endsWith(".json"));
for (const file of files)
  replayGolden(JSON.parse(readFileSync(join(folder, file), "utf8")) as GoldenFixture, "bytes");
console.log(`${process.versions.bun ? "bun" : "node"} ${files.length}`);
