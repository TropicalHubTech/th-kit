# jumps.py <film> <scene>...: where the product itself changes the whole screen in one or two frames (a dialog that opens, a page that swaps).
# On a slow film that reads as a cut. The list goes to the timeline, and film.js spreads each of them over a quarter of a second.
import glob, json, os, subprocess, sys
import numpy as np

W, H, BIG, QUIET, LONGEST = 160, 90, 2.2, 0.35, 24
film = sys.argv[1]
for scene in sys.argv[2:]:
    path = f"{film}/tl/{scene}.json"
    timeline = json.load(open(path))
    for name, window in timeline["windows"].items():
        raw = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                f"{film}/frames/{scene}/{name}/%04d.jpg",
                "-vf",
                f"scale={W}:{H}:flags=area,format=gray",
                "-f",
                "rawvideo",
                "-",
            ],
            capture_output=True,
            check=True,
        ).stdout
        frames = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.int16)
        change = np.abs(np.diff(frames, axis=0)).mean(axis=(1, 2))
        jumps, i = [], 0
        while i < len(change):
            if change[i] < BIG or (i > 0 and change[i - 1] > change[i] / 3):  # Something already moving is not a jump.
                i += 1
                continue
            settled = i + 1
            while settled < min(len(change), i + LONGEST) and change[settled] > QUIET:
                settled += 1
            jumps.append([i, settled])  # The last frame before it, and the first one at rest.
            i = settled
        window["jumps"] = jumps
        print(f"{scene}/{name}: {[(round(a / 60, 2), b - a) for a, b in jumps]}")
    json.dump(timeline, open(path, "w"))
