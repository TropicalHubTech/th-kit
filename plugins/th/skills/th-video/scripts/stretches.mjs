// What of a film has to be drawn: node stretches.mjs <folder of the cut> <built composition>
// One line for each stretch between two dry cuts: "<from>-<to> <sign>". The sign is made of what the renderer will read: the page that was
// built, every file in it and the cut, with the instants counted from the beginning of the stretch, so a scene that only moved is the same.
// The same sign is the same picture: `render-changed.sh` keeps the file of each one and only draws the signs it does not have.
// What it can't tell to be of one scene is of all of them: drawing too much costs minutes, a stale scene goes on the air.
//
// `cut.js` leaves `globalThis.CUT`:
//   seconds   how long the film is
//   shots     [{ id, from, to, planes: [{ take, window, ... }], ... }]
//   words     [{ text, from, to }], the phrases alone on the screen (optional)
//   cuts      where the stretches begin, all of them dry cuts (optional: where each phrase begins)
//   code      { "<file of the composition>": ["<key of a shot that reads it>"] }. One that is not here is of every scene. [] is of no picture (sound)
//   perTake   files that are `window.X = { "<take>": ... }`: of each one only what is of the takes of the scene counts (optional)
//   times     names of keys that hold instants of the film, besides the usual ones (optional)
// Nothing drawn may depend on the position of the shot in the list: a new scene would change the others without a sign of it.
// SETTINGS (from `render-changed.sh`): how it is drawn, also part of the sign.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const [folder, built] = process.argv.slice(2).map((one) => resolve(one));
const before = new Set(Object.keys(globalThis));
await import(`${folder}/cut.js`);
// What the cut calculates for the scenes to draw with, such as the rhythm of who types.
const helpers = Object.keys(globalThis).filter((key) => !before.has(key) && typeof globalThis[key] === "function").sort().map((key) => [key, String(globalThis[key])]);
const { shots, words = [], seconds, cuts: given, code = {}, perTake = [], times = [] } = globalThis.CUT;
const TIMES = new Set(["from", "to", "at", "start", "sent", "hit", "typed", "press", "downs", "drop", "drops", "opens", "closes", "moves", ...times]);
// A list under one of these is a place, [x, y], and not two instants.
const PLACES = new Set(["from", "to"]);
/** Every instant counted from the beginning of the stretch, and written as one, so that it is never taken for a place. A take begins before it. */
const counted = (value, zero, key) => {
  if (typeof value === "number") return TIMES.has(key) && value >= zero - 5 ? `t${Math.round((value - zero) * 1000) / 1000}` : value;
  if (Array.isArray(value)) return value.map((one) => (typeof one === "object" ? counted(one, zero, key) : counted(one, zero, PLACES.has(key) ? undefined : key)));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, counted(one, zero, name)]));
  return value;
};
const sha = (data) => createHash("sha1").update(data).digest("hex");
const kept = new Map();
const signOf = (path) => kept.get(path) ?? kept.set(path, sha(readFileSync(path))).get(path);
const walk = (at = "") => readdirSync(`${built}/${at}`, { withFileTypes: true }).flatMap((entry) => (entry.name === "node_modules" ? [] : entry.isDirectory() ? walk(`${at}${entry.name}/`) : [`${at}${entry.name}`]));
const files = walk().sort();
// A page built before the last change would be kept under the sign of the new one.
for (const name of readdirSync(folder)) if (files.includes(name) && signOf(`${folder}/${name}`) !== signOf(`${built}/${name}`)) throw new Error(`${name} changed after the page was built: build it again`);
for (const [name, keys] of Object.entries(code)) {
  if (!files.includes(name)) throw new Error(`code: ${name} is not in the composition`);
  for (const key of keys) if (!shots.some((shot) => has([shot], key))) throw new Error(`code: ${name} is of "${key}", and no scene has it`);
}
function has(list, key) {
  return list.some((one) => one[key] || one.planes?.some((plane) => plane[key]));
}
const page = readFileSync(`${built}/index.html`, "utf8");
const read = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const VIDEO = /<video\b[^>]*>\s*<\/video>/g;
const videos = [...page.matchAll(VIDEO)].map(([tag]) => ({ src: read(tag, "src"), start: Number(read(tag, "data-start")), lasts: Number(read(tag, "data-duration")), media: Number(read(tag, "data-media-start")), look: read(tag, "style") }));
const others = files.filter((name) => name !== "index.html" && name !== "cut.js" && !perTake.includes(name) && !videos.some(({ src }) => src === name));
const tables = perTake.map((name) => [name, JSON.parse(readFileSync(`${built}/${name}`, "utf8").replace(/^[^{]*/, "").replace(/;\s*$/, ""))]);
const cuts = given ?? [0, ...words.map(({ from }) => from).filter((from) => from > 0)];
for (const [index, from] of cuts.entries()) {
  const to = cuts[index + 1] ?? seconds;
  const isInside = ({ from: at }) => at >= from - 1e-6 && at < to - 1e-6;
  const own = shots.filter(isInside);
  for (const shot of own) if (shot.to > to + 1e-6) throw new Error(`${shot.id} crosses the cut at ${to}`);
  const shown = videos.filter(({ start, lasts }) => start < to - 1e-6 && start + lasts > from + 1e-6);
  // The page without the videos, the instants and the lines of other scenes.
  const lines = page.replace(VIDEO, "").split("\n").filter((line) => {
    const shot = read(line, "data-shot");
    return !shot || own.some(({ id }) => id === shot);
  }).join("\n").replace(/ data-(start|duration|track-index)="[^"]*"/g, "");
  const made = [
    process.env.SETTINGS ?? "",
    Math.round((to - from) * 1000),
    counted(own, from),
    counted(words.filter(isInside), from),
    helpers,
    sha(lines),
    shown.map(({ src, start, lasts, media, look }) => [src, signOf(`${built}/${src}`), Math.round((start - from) * 1000), Math.round(lasts * 1000), media, look]),
    tables.map(([name, table]) => [name, Object.entries(table).filter(([take]) => shown.some(({ src }) => src.split("/").at(-1).startsWith(`${take}-`)))]),
    others.filter((name) => !code[name] || code[name].some((key) => has(own, key))).map((name) => [name, signOf(`${built}/${name}`)]),
  ];
  console.log(`${from}-${to} ${sha(JSON.stringify(made)).slice(0, 12)}`);
}
