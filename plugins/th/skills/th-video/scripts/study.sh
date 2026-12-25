#!/usr/bin/env bash
# Studies a public launch video: frame sheet, length, big changes of picture (cuts and fast zooms) and brightness (0 black, 255 white).
# Usage: study.sh <name> <video url> [seconds between frames]. Needs uv and ffmpeg. The copy is for study: delete it afterwards.
set -euo pipefail
name=$1 url=$2 every=${3:-2}
uvx yt-dlp -q --no-warnings -f "bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480]/b" --merge-output-format mp4 -o "$name.%(ext)s" "$url"
length=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$name.mp4")
cuts=$(ffmpeg -hide_banner -i "$name.mp4" -an -vf "scale=320:-2,normalize=smoothing=0,select='gt(scene,0.12)',showinfo" -f null - 2>&1 | grep -c pts_time || true)
light=$(ffmpeg -hide_banner -i "$name.mp4" -an -vf "fps=1,scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG" -f null - 2>&1 | grep -oE 'YAVG=[0-9.]+' | cut -d= -f2 | awk '{ sum += $1 } END { printf "%.0f", sum / NR }')
ffmpeg -v error -y -i "$name.mp4" -an -vf "fps=1/$every,scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2,tile=6x5:padding=4" -frames:v 1 "$name.png"
echo "$name length=${length}s changes=$cuts light=$light sheet=$name.png"
