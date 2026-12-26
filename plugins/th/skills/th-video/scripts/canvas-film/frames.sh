#!/usr/bin/env bash
# frames.sh <captures> <film> <scene>...: the pictures and the timeline of each recorded scene, where film.js reads them.
set -euo pipefail
captures=$1 film=$2
shift 2
mkdir -p "$film/tl"
for scene in "$@"; do
  cp "$captures/$scene/timeline.json" "$film/tl/$scene.json"
  for take in "$captures/$scene"/*.mp4; do
    window=$(basename "$take" .mp4)
    mkdir -p "$film/frames/$scene/$window"
    ffmpeg -v error -y -i "$take" -q:v 3 "$film/frames/$scene/$window/%04d.jpg"
    echo "$scene/$window: $(find "$film/frames/$scene/$window" -name '*.jpg' | wc -l) frames"
  done
done
uv run --with numpy python "$(dirname "$0")/jumps.py" "$film" "$@"
