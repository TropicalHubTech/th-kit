# Watch animation frame by frame

Do not approve an animation from a single capture or from reading the code. Record the frames, open every sheet, and look at every frame.

## Run

The page must be up (dev server or published). The script uses Bun and the installed Chrome, with no dependencies, and shuts down its own Chrome when it finishes.

The script is `scripts/frames.ts`, next to this skill's `SKILL.md`. Run it from that folder. Examples:

```bash
# from the skill folder
bun scripts/frames.ts <url> \
  --selector=<css> [--selector=<css>] [--name-from=<css>] \
  [--step=100] [--width=1440] [--height=900] [--duration=<ms>] \
  [--reduced-motion] [--mode=auto|seek|virtual] --out=<folder>
```

- Each element that matches a selector is recorded separately, only its box. With no selector, it records the whole window.
- `--name-from` names each object's folder after the text that identifies it next to it (caption, card title).
- Use one output folder per run (normal, reduced motion, narrow width), in the scratchpad: `report.json` is overwritten.
- `seek` mode: CSS, WAAPI, and SVG animations are stopped and positioned at each instant, and the result repeats. `virtual` mode: the motion comes from timers or `requestAnimationFrame`, and Chrome's clock is controlled. `auto` chooses, and the report says which one it was.
- Force `--mode=virtual` when the entrance animation plays only once or when timers fire at long intervals. In virtual mode with no repetition detected, 10 s are recorded; adjust with `--duration` for an exact cycle.

Output: `<folder>/<object>/frame-NNN.png`, `sheet-NN.png` (number and time in each cell, red header on flagged frames), and `<folder>/report.json`. With `--reduced-motion` you also get `overview-NN.png`, with the still state of every object.

## Required runs

1. A full cycle at desktop width.
2. `--reduced-motion`, for the still state.
3. Narrow width (`--width=360`) by sampling, with a larger step.
4. If the same object appears at another size or on another page, at least one pass there.

## Look

Open **every** sheet with the image reading tool, in order, and go through every frame. The flags do not replace this. For each object, answer:

- Does the motion act out the object's function, in the right order, without needing a caption?
- Does anything teleport, blink, overlap something else, get clipped, sit dead for no reason, or restart abruptly?
- Do pieces that are connected (line and dot, track and item, pointer and mark) move together in every frame?
- Does the end of the cycle return to the start without a cut?
- Is the still state complete: does everything the animation builds appear, with nothing left halfway?
- Does any piece go past the frame it should stay inside (door beyond the jamb, item beyond the container)? Prove it instead of eyeballing it: pause the animation, step through time in 16 ms increments, and compare the piece's box with the frame's box at each step.
- Between two neighboring frames, does the piece move much more than in the others (jump), or stop dead while still at speed? The end decelerates and settles.
- Is the duration within the range in `motion-and-transitions.md` for the size of the movement? A frequent gesture above 300 ms or a large travel below 200 ms is a defect.

A faint defect does not show on the scaled-down sheet: compare the brightness of the same item across neighboring frames (two layers crossing at half transparency produce a blink) and the tone and thickness along a line made of segments, especially at narrow width. When in doubt, zoom into the original `frame-NNN.png` or run again with `--step=20` and `--duration`.

## Read the flags

They are clues, not a verdict. Confirm each one in the frames before reporting it.

| Flag | Means | Caveat |
|---|---|---|
| `jump` | one step changes far more than its neighbors | an intentional instant appearance also shows up |
| `seam` | cut between the last and the first frame | |
| `frozen` | identical frames for 2 s or more | a reading pause on the final state is normal |
| `no-motion` | nothing changes | check the mode used and `--duration` |
| `edge` | something changes on the border of the box | may be a shadow or glow |
| `outside-box` | a moving element goes past the box | |
| `loop-mismatch` | one cycle later the image does not repeat | the computed length is wrong; pass `--duration` |
| `moves-under-reduced-motion` | there is still motion under reduced motion | SVG with SMIL does not obey the preference on its own |
| `console-error` | error in the page console | |

Jumps and seams are judged only with a step of up to 250 ms. Overlap, wrong order, movement that is too small, and the sense of the staging are not detected: only your eyes catch them.

## Report

For each object: the sheet paths, the flags confirmed and dismissed (with the reason), and what you saw, citing frame number and time. Separate visible defects from design opinion. A defect within the scope of the delivery is fixed and recorded again before delivering.
