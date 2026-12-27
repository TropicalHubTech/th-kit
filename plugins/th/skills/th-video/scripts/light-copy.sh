#!/usr/bin/env bash
# light-copy.sh <film.mp4> <out.mp4> [MB]: the copy for the phone, in 720p at 30 frames, always under that size (10 MB).
# It comes from the full film, never from another light copy. Look at a frame with small text before it goes out.
set -euo pipefail
film=$1 out=$2 limit=${3:-10}
work=$(mktemp -d)
seconds=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$film")
rate=$(awk -v mb="$limit" -v s="$seconds" 'BEGIN { print int(mb * 8000 * 0.93 / s - 80) }')
if ((rate < 150)); then
  echo "the film is too long to be read in $limit MB: ${rate} kb/s would be left for the picture" >&2
  exit 1
fi
((rate > 2500)) && rate=2500
picture=(-vf "fps=30,scale=1280:720:flags=lanczos" -c:v libx264 -preset medium -tune animation -profile:v high -pix_fmt yuv420p
  -b:v "${rate}k" -maxrate "$((rate * 4))k" -bufsize "$((rate * 8))k" -g 150 -passlogfile "$work/pass")
ffmpeg -v error -stats_period 5 -progress - -y -i "$film" "${picture[@]}" -pass 1 -an -f null - | grep --line-buffered '^frame='
ffmpeg -v error -stats_period 5 -progress - -y -i "$film" "${picture[@]}" -pass 2 -c:a aac -b:a 80k -movflags +faststart "$out" |
  grep --line-buffered '^frame='
rm -r "${work:?}"
ls -l "$out" | awk '{ printf "%.1f MB\n", $5 / 1e6 }'
