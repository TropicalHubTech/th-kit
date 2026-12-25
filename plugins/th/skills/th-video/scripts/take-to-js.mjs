// Hands a take to a composition: copies the recorded windows and writes the timeline as a script the page can load.
//
//   node take-to-js.mjs --take <folder of record.mjs> --film <composition folder>
//
// Writes <film>/assets/<window>.mp4 and <film>/assets/take.js, which sets `window.TAKE`: { fps, seconds, windows, log }.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { take: { type: "string" }, film: { type: "string" } } });
if (!values.take || !values.film) {
  console.error("usage: node take-to-js.mjs --take <folder> --film <folder>");
  process.exit(1);
}
const { fps, seconds, windows, log } = JSON.parse(await readFile(`${values.take}/timeline.json`, "utf8"));
const assets = `${values.film}/assets`;
await mkdir(assets, { recursive: true });
const taken = {};
for (const [name, { width, height, file, pointer }] of Object.entries(windows)) {
  await copyFile(`${values.take}/${file}`, `${assets}/${file}`);
  taken[name] = { width, height, file, fps, samples: pointer };
}
await writeFile(`${assets}/take.js`, `window.TAKE = ${JSON.stringify({ fps, seconds, windows: taken, log })};\n`);
console.log(`${Object.keys(taken).join(", ")}: ${seconds} s at ${fps} fps`);
