// The composition with only the takes of one stretch: node only-stretch.mjs <built composition> <folder to write> <from> <to>
// The renderer takes the frames out of every video of the page before it draws the first one, also of the scenes it was not asked for.
// Prints how many takes the renderer has to open: `render-changed.sh` compares, because one that it can't read is left blank without an error.
// The folder to write is beside the composition, so the takes are hard links and take no room. Never symbolic ones: those are what it can't read.
import { cpSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const [from, to] = process.argv.slice(4).map(Number);
const [built, out] = process.argv.slice(2, 4).map((one) => resolve(one));
rmSync(out, { recursive: true, force: true });
const copy = (source, target) => {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const [a, b] = [`${source}/${entry.name}`, `${target}/${entry.name}`];
    if (entry.name === "index.html" && source === built) continue;
    if (entry.name === "node_modules") symlinkSync(a, b);
    else if (entry.isDirectory()) copy(a, b);
    else if (entry.isSymbolicLink()) cpSync(a, b, { dereference: true, recursive: true });
    else
      try {
        linkSync(a, b);
      } catch {
        cpSync(a, b);
      }
  }
};
copy(built, out);
const page = readFileSync(`${built}/index.html`, "utf8");
const read = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const takes = new Set();
const only = page.replace(/<video\b[^>]*>\s*<\/video>/g, (tag) => {
  const [start, length] = [Number(read(tag, "data-start")), Number(read(tag, "data-duration"))];
  if (start >= to || start + length <= from) return "";
  takes.add([read(tag, "src"), read(tag, "data-media-start"), length].join(" "));
  return tag;
});
writeFileSync(`${out}/index.html`, only);
console.log(takes.size);
