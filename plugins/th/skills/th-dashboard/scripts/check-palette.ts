// Checks the colors of the series of a chart: bun check-palette.ts --surface "#ffffff" "#2a6fdb" "#d9741a" "#0b6b4f"
// Every pair must be told apart with normal vision and with the two common color blindnesses, and stand out from the surface.
type Rgb = [number, number, number];

const DISTINCT = 15;
const DISTINCT_CVD = 8;
const CONTRAST = 3;

// Machado, Oliveira and Fernandes (2009), severity 1, on linear RGB.
const VISIONS: Record<string, number[][]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};

function parse(hex: string): Rgb {
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  const full = short ? short.slice(1).map((digit) => digit + digit).join("") : hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`not a color: ${hex}`);
  return [0, 2, 4].map((at) => {
    const channel = Number.parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
}

const seen = (color: Rgb, vision: string): Rgb =>
  VISIONS[vision]!.map((row) =>
    Math.min(1, Math.max(0, row[0]! * color[0] + row[1]! * color[1] + row[2]! * color[2])),
  ) as Rgb;

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const distance = (left: Rgb, right: Rgb): number => {
  const [a, b] = [oklab(left), oklab(right)];
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};
const luminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (left: Rgb, right: Rgb): number => {
  const [light, dark] = [luminance(left), luminance(right)].sort((a, b) => b - a) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

const args = Bun.argv.slice(2);
const at = args.indexOf("--surface");
const surface = at < 0 ? undefined : args[at + 1];
const colors = args.filter((_, index) => at < 0 || (index !== at && index !== at + 1));
if (!surface || colors.length === 0) {
  console.error('usage: bun check-palette.ts --surface "#ffffff" "#2a6fdb" "#d9741a" ...');
  process.exit(2);
}

let failures = 0;
const report = (isGood: boolean, text: string) => {
  if (!isGood) failures += 1;
  console.log(`${isGood ? "ok  " : "FAIL"} ${text}`);
};
for (const color of colors) {
  const ratio = contrast(parse(color), parse(surface));
  report(ratio >= CONTRAST, `${color} on ${surface}: contrast ${ratio.toFixed(2)} (at least ${CONTRAST})`);
}
for (const [index, left] of colors.entries())
  for (const right of colors.slice(index + 1))
    for (const vision of Object.keys(VISIONS)) {
      const apart = distance(seen(parse(left), vision), seen(parse(right), vision));
      const least = vision === "normal" ? DISTINCT : DISTINCT_CVD;
      report(apart >= least, `${left} and ${right}, ${vision}: ${apart.toFixed(1)} (at least ${least})`);
    }
console.log(failures === 0 ? "palette ok" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
