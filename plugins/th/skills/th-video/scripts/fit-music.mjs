// Cuts a track on a bar line and brings the piece to the loudness of the web. Measured on the piece, never on the whole track.
//
//   node fit-music.mjs --in track.mp3 --out music.wav --start 0.005 --seconds 12 [--fade 0.9] [--lufs=-15] [--peak=-2]
//
// `--start` is a strong beat, from `npx hyperframes audio track.mp3 --only bpm,downbeats --json`. WAV, so that the only lossy step is
// the one of the final file. The peak is held one decibel under the limit, for what AAC adds.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    in: { type: "string" },
    out: { type: "string" },
    start: { type: "string", default: "0" },
    seconds: { type: "string" },
    fade: { type: "string", default: "0.9" },
    lufs: { type: "string", default: "-15" },
    peak: { type: "string", default: "-2" },
  },
});
if (!values.in || !values.out || !values.seconds) {
  console.error("usage: node fit-music.mjs --in <track> --out <file.wav> --start <s> --seconds <s> [--fade s] [--lufs=-15] [--peak=-2]");
  process.exit(1);
}
const seconds = Number(values.seconds);
const fade = Number(values.fade);
const run = (args) => {
  const { status, stderr } = spawnSync("ffmpeg", ["-y", "-hide_banner", ...args], { encoding: "utf8" });
  if (status !== 0) throw new Error(stderr);
  return stderr;
};
const cut = ["-ss", values.start, "-t", String(seconds), "-i", values.in];
// The first milliseconds come up from silence, or a cut in the middle of a wave clicks.
const edges = `afade=t=in:d=0.008,afade=t=out:st=${seconds - fade}:d=${fade}`;
const measure = (args, filters = "") => {
  const report = run([...args, "-af", `${filters}ebur128=peak=true`, "-f", "null", "-"]);
  const last = (pattern) => Number([...report.matchAll(pattern)].at(-1)[1]);
  return { lufs: last(/I: +(-?[\d.]+) LUFS/g), peak: last(/Peak: +(-?[\d.]+) dBFS/g) };
};
const before = measure(cut, `${edges},`);
const gain = Number(values.lufs) - before.lufs;
const ceiling = 10 ** (Number(values.peak) / 20);
// The limiter works at four times the rate, where the peaks between two samples show.
const filters = `${edges},volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${ceiling.toFixed(4)}:level=false:attack=2:release=60,aresample=48000`;
run([...cut, "-af", filters, "-ar", "48000", "-c:a", "pcm_s24le", values.out]);
console.log("before", before, "gain", `${gain.toFixed(1)} dB`, "after", measure(["-i", values.out]));
