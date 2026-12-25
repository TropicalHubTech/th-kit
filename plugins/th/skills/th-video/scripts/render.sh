#!/usr/bin/env bash
# Renders a HyperFrames project and says how long it took and how much memory its processes held at the worst moment.
# Usage: render.sh <film folder> <out.mp4> [fps] [workers]. Waits while the machine has under 6 GB free.
set -euo pipefail
export LC_ALL=C
film=$1 out=$(realpath -m "$2") fps=${3:-60} workers=${4:-2}
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1
free_mb() { awk '/MemAvailable/ { print int($2 / 1024) }' /proc/meminfo; }
until [ "$(free_mb)" -gt 6000 ]; do echo "waiting: $(free_mb) MB free"; sleep 15; done
cd "$film"
start=$(date +%s)
# A session of its own, so every browser and ffmpeg it opens can be added up.
setsid ./node_modules/.bin/hyperframes render -o "$out" --fps "$fps" --quality high --workers "$workers" --video-frame-format png --sdr --quiet &
pid=$!
peak=0
while kill -0 "$pid" 2>/dev/null; do
  now=$({ ps -o pss= -s "$pid" 2>/dev/null || true; } | awk '{ sum += $1 } END { print int(sum / 1024) }')
  [ "${now:-0}" -gt "$peak" ] && peak=$now
  sleep 1
done
wait "$pid"
echo "rendered in $(($(date +%s) - start)) s, peak ${peak} MB, $(du -h "$out" | cut -f1)"
