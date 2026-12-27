// One film, in order: everything that belongs to it is here (words, scenes, camera, brand). `film.js` only knows how things move.
// Copy it to plan.js. Times inside a chapter are the ones of its recording, in seconds; `m` holds the marks the recording left.
//   rect: [from, seconds, x, y, w, h]   where the window is on the film. The first one is where it starts.
//   cam:  [from, seconds, zoom, x, y]   zoom is px of film for each px of the window; x and y are the point of the window in the middle.
// The frame of the window stays still and the camera moves inside it. A window that only watches starts and ends with FULL.
export const look = {
  name: "Produto",
  font: "Brand",
  ink: "#10312B",
  paper: "#FDF5EB",
  night: "#0D2621",
  keySide: "#D9CFC0",
  click: "#F0127A",
  accent: ["#FF4800", "#FD353F", "#F8235F", "#F0127A", "#E40694"],
  symbol: "symbol.png",
  logo: "logo.png",
  // The base of the backdrop, and its spots of light: x, y, radius, colour.
  light: [
    "#FAF0E3",
    [
      [640, 40, 1300, "#FFFEFBff"],
      [1920, 1080, 950, "#F8D6C95e"],
      [0, 1080, 900, "#E4E3CC80"],
    ],
  ],
  dark: [
    "#081A17",
    [
      [640, 0, 1300, "#17443Bcc"],
      [1920, 1080, 950, "#4a143a66"],
    ],
  ],
  people: ["first", "second"], // faces/<name>.jpg, square
  captures: ["board", "mention"], // tl/<name>.json and frames/<name>/<window>/0001.jpg, made by frames.sh
  switchKeys: ["Alt", "Tab"],
};

export const FPS = 60;
export const BEAT = 60 / 108; // The same tempo as the music.
const BAR = BEAT * 4;
const OVERLAP = 0.28; // A scene begins before the one in front has gone.

const PAGE = { width: 1440, height: 810 };
const WHOLE = [160, 138, 1600, 900];
const FULL = [WHOLE[2] / PAGE.width, PAGE.width / 2, PAGE.height / 2];
const still = (values) => [0, 0, ...values];

const takes = {};
export const load = async (captures) => {
  for (const name of captures) {
    const response = await fetch(`tl/${name}.json`);
    if (response.ok) takes[name] = await response.json();
  }
  return takes;
};
const marksOf = (name) => {
  const marks = {};
  for (const line of takes[name].log) if (line.kind === "mark" || line.kind === "seen") marks[line.what] ??= line.t;
  return marks;
};

export const build = () => {
  const scenes = [
    { kind: "open", d: 4.4 }, // The symbol opens and the name comes out of it.
    {
      kind: "hero",
      d: 4.2,
      lines: ["O trabalho do time", "*num lugar só*"],
      screens: [
        ["mention", "first", 1e4],
        ["mention", "second", 1e4],
        ["board", "first", 0],
      ],
    },
  ];
  // A capture that was not recorded yet is left out, so a draft can be seen before everything is ready.
  const chapter = (cap, title, make) => {
    if (!takes[cap]) return;
    const scene = { kind: "chapter", cap, title, lead: 1.4, ...make(marksOf(cap), takes[cap].frames / FPS) };
    scenes.push({ ...scene, d: scene.lead + (scene.length ?? scene.to - scene.from) });
  };

  // One window: whole, near the gesture, whole again to see the result in its place.
  chapter("board", ["Cada tarefa", "*no seu lugar*"], (m, end) => ({
    from: 0.3,
    to: end - 0.3,
    actors: [{ win: "first", rect: [still(WHOLE)], cam: [still(FULL), [m.aim, 1.4, 1.7, 1180, 470], [m.done + 0.6, 1.4, ...FULL]] }],
    // A caption that comes with what it explains, clear of the gesture and of what has to be read.
    notes: [{ from: m.done + 0.3, to: end - 0.5, lines: ["Muda para todos"] }],
  }));

  // Two people: the first window gives room when the second one comes in, just before what it is there to receive.
  chapter("mention", ["Marcou alguém?", "Chega *na hora*"], (m, end) => ({
    from: 0.4,
    to: end - 0.1,
    actors: [
      {
        win: "first",
        name: "Ana",
        who: "first",
        rect: [still(WHOLE), [m.sent - 1.5, 1.3, 85, 236, 860, 760]],
        cam: [still(FULL), [0.6, 1.5, 1.7, 1180, 640], [m.sent - 1.5, 1.3, 1.24, 1100, 510]],
      },
      {
        win: "second",
        name: "Caio",
        who: "second",
        in: m.sent - 1.4,
        enter: "right",
        rect: [still([975, 236, 860, 760])],
        cam: [still([0.95, 690, 380]), [m.sent - 0.15, 1.3, 1.45, 1180, 640]],
      },
    ],
  }));
  // Others that film.js knows: `switches` (from one program to another), `chip` (a clock that goes on while the other window is in front),
  // `keys` (a shortcut; `also` names it in the other system), `carry` (files that come from outside), `voters` (faces of who acted), `wipe` (light to dark), `bar` (a drawn window).

  scenes.push({ kind: "say", d: 2.9, lines: ["Todo mundo", "*na mesma página*"] }, { kind: "end", d: 4.6 });
  // Every scene begins on a beat, and the logo falls on the first beat of a bar: the music is made from these times.
  let end = 0;
  scenes.forEach((scene, i) => {
    const grid = scene.kind === "end" ? BAR : BEAT;
    scene.at = i === 0 ? 0 : Math.ceil((end - OVERLAP) / grid - 1e-6) * grid;
    if (i > 0) scenes[i - 1].d = scene.at + OVERLAP - scenes[i - 1].at;
    end = scene.at + scene.d;
  });
  return { scenes, seconds: end };
};
