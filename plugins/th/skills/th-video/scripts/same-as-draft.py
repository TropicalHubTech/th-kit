# The final against a draft of the same film, frame by frame: what the draft shows and the final lost (a picture, a canvas, a tile of the
# graphics card) is a block that differs a lot. same-as-draft.py <final 60 fps> <draft 30 fps> [from-to of the seconds that changed on purpose]...
import subprocess, sys
import numpy as np
W, H, B = 192, 108, 12
def frames(path):
    pipe = subprocess.Popen(["ffmpeg", "-v", "error", "-threads", "3", "-i", path, "-vf", f"fps=30,scale={W}:{H}:flags=area,format=gray", "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
    while len(raw := pipe.stdout.read(W * H)) == W * H:
        yield np.frombuffer(raw, np.uint8).reshape(H, W).astype(np.int16)
skip = [tuple(map(float, one.split("-"))) for one in sys.argv[3:]]
blocks = lambda a: a.reshape(H // B, B, W // B, B).mean(axis=(1, 3))
draft, final = (list(map(blocks, frames(path))) for path in (sys.argv[2], sys.argv[1]))
odd = []
for i, one in enumerate(final):
    if i >= len(draft) or any(a <= i / 30 <= b for a, b in skip): continue
    # A frame of difference in time is not a defect: the nearest of the draft counts.
    worst = min(np.abs(one - draft[j]).max() for j in range(max(0, i - 2), min(len(draft), i + 3)))
    if worst > 18: odd.append((round(i / 30, 2), round(float(worst))))
print(len(final), len(draft), "frames;", len(odd), "unlike the draft:", odd[:12], "..." if len(odd) > 12 else "")
