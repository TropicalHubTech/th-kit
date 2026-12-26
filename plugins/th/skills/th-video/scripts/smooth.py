# smooth.py <film.mp4> [bpm]: where the picture jolts, and whether the music ever stops.
#   A jolt is a frame that changes much more than the ones around it. In a film of slow moves each one needs a cause on the screen:
#   look at the frames of each second listed (ffmpeg -ss <second> -i <film> -frames:v 3 ...).
#   The energy of each bar shows a hole in the music, which sounds like a mistake even when it was composed.
import subprocess, sys
import numpy as np

film, bpm = sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else None
W, H = 192, 108
rate = (
    subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", film],
        capture_output=True,
        text=True,
    )
    .stdout.strip()
    .split("/")
)
fps = int(rate[0]) / int(rate[1])
reader = subprocess.Popen(
    ["ffmpeg", "-v", "error", "-i", film, "-vf", f"scale={W}:{H}:flags=area,format=gray", "-f", "rawvideo", "-"], stdout=subprocess.PIPE
)
change, before = [], None
while len(data := reader.stdout.read(W * H)) == W * H:
    now = np.frombuffer(data, np.uint8).astype(np.int16)
    change.append(0.0 if before is None else float(np.abs(now - before).mean()))
    before = now
change = np.array(change)
jolts = []
for i in range(3, len(change) - 3):
    near = np.delete(change[i - 3 : i + 4], 3)
    if change[i] > 1.2 and change[i] > 3 * np.median(near) and change[i] >= near.max():
        jolts.append((round(i / fps, 2), round(float(change[i]), 1)))
print(f"{len(change)} frames at {fps:g}; jolts (second, size): {jolts or 'none'}")
if bpm:
    sound = (
        np.frombuffer(
            subprocess.run(
                ["ffmpeg", "-v", "error", "-i", film, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], capture_output=True
            ).stdout,
            np.int16,
        )
        / 32768
    )
    size = int(8000 * 240 / bpm)
    bars = [float(20 * np.log10(np.sqrt((sound[i : i + size] ** 2).mean()) + 1e-6)) for i in range(0, len(sound) - size, size)]
    middle = float(np.median(bars))
    print(
        f"median bar {middle:.1f} dB; bars 5 dB or more under it: {[(n, round(size * n / 8000, 1), round(b, 1)) for n, b in enumerate(bars) if b < middle - 5] or 'none'}"
    )
