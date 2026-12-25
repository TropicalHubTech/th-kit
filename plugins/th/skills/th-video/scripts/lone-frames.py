# A few frames unlike what comes before and after them, which are alike: a flash, a take out of its place, a window drawn in pieces.
# Looked at region by region, because the rest of the picture may be moving meanwhile.
import subprocess, sys
import numpy as np
W, H, LONGEST, REGIONS = 96, 54, 6, 3
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", sys.argv[1], "-vf", f"scale={W}:{H},format=gray", "-f", "rawvideo", "-"], capture_output=True).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.int16)
far = lambda a, b: np.abs(a - b).reshape(6, 9, 8, 12).mean(axis=(1, 3))
steps = [far(frames[i], frames[i + 1]) for i in range(len(frames) - 1)]
found = []
i = 1
while i < len(frames) - 1:
    # Something jumped in these regions, and a moment later it is all back as it was.
    jumped = steps[i - 1] > 16
    if jumped.sum() >= REGIONS:
        for n in range(1, LONGEST + 1):
            if i + n >= len(frames): break
            back = jumped & (steps[i + n - 1] > 16) & (far(frames[i - 1], frames[i + n]) < 4)
            if back.sum() >= REGIONS:
                found.append((i, n, int(back.sum()))); i += n; break
    i += 1
print(len(frames), "frames; out of place (first frame, how many, regions):", found)
