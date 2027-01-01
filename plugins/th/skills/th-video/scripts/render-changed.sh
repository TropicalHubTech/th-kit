#!/usr/bin/env bash
# The film again, drawing only the scenes that changed: render-changed.sh <folder of the cut> <built composition> \
#   <store> <music> <film.mp4> [light.mp4]
# It builds the page first, with `build.mjs --out` of the folder of the cut, so that what is drawn is always the cut of now.
# The store, outside of /tmp, keeps each stretch by its sign (`stretches.mjs`), already as good as the film: joining them is only a copy, and
# a scene that comes back to what it was is not drawn again.
# It shows its own progress, by frames.
#   ADOPT=1     the engine changed, not the scenes: compares the page that drew what is kept with the page of now,
#               and keeps the file of the scenes that are equal; what it found goes to `adopted.log`
#   LIST=1      says what it would draw, and stops
#   light.mp4   a smaller copy, only when the person asked for one: it takes longer than drawing a short scene
#   LIGHT_MB=27 how large the light copy may be
#   FPS=60 WORKERS=1 CRF=16
set -euo pipefail
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1 LC_ALL=C
[ $# = 5 ] || [ $# = 6 ] || { sed -n '2,14p' "$0"; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
cut=$(realpath "$1"); build=$(realpath -m "$2"); store=$(realpath -m "$3"); music=$(realpath -m "$4"); film=$(realpath -m "$5"); light=${6:+$(realpath -m "$6")}
fps=${FPS:-60}; crf=${CRF:-16}
mkdir -p "$store/tmp"; export TMPDIR=$store/tmp
colour=(-pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -profile:v high -movflags +faststart)
count() { ffprobe -v error -count_packets -select_streams v -show_entries stream=nb_read_packets -of csv=p=0 "$1"; }
if [ -z "${SHOWN:-}" ] && [ -f "$cut/build.mjs" ]; then echo "Building the page"; (cd "$cut" && node build.mjs --out "$build"); fi
drawer=$(node -p "require('$build/node_modules/hyperframes/package.json').version")
export SETTINGS="$fps fps, crf $crf, hyperframes $drawer"
stretches=$(node "$here/stretches.mjs" "$cut" "$build")
if [ -n "${ADOPT:-}" ] && [ -z "${SHOWN:-}" ]; then
  echo "Comparing with what is stored"
  pairs=$(while read -r range sign; do
    old=$(awk -v r="$range" '$1 == r { print $2 }' "$store/last.txt")
    if [ ! -f "$store/$sign.mp4" ] && [ -n "$old" ] && [ -f "$store/$old.mp4" ]; then echo "$range $old $sign"; fi
  done <<<"$stretches")
  found=$([ -z "$pairs" ] || cut -d' ' -f1 <<<"$pairs" | xargs -P 3 -I{} sh -c 'node "$1" "$2" "$3" "${4%-*}" "${4#*-}" || true' _ "$here/same-picture.mjs" "$store/page" "$build" {})
  echo "$found" | sort -n | tee -a "$store/adopted.log"
  while read -r range old sign; do
    if grep -q "^$range same" <<<"$found"; then ln "$store/$old.mp4" "$store/$sign.mp4"; fi
  done <<<"$pairs"
fi
missing=$(while read -r range sign; do [ -f "$store/$sign.mp4" ] || echo "$range"; done <<<"$stretches")
echo "Stretches: $(wc -l <<<"$stretches"), to draw: $(grep -c . <<<"$missing" || true) (${missing//$'\n'/, })"
[ -z "${LIST:-}" ] || exit 0
# How long each stretch is, in frames, and what is ready of the ones being drawn: the bar goes by frames, never by stretches.
length() { awk -v r="$1" -v f="$fps" 'BEGIN { split(r, a, "-"); printf "%d", (a[2] - a[1]) * f + 0.5 }'; }
progress=
for one in "$here/../../th-visible-progress"; do
  [ -n "$progress" ] || [ ! -f "$one/scripts/progress.py" ] || progress=$one/scripts/progress.py
done
[ -n "$progress" ] || echo "No progress bar: progress.py of th-visible-progress was not found"
if [ -z "${SHOWN:-}" ] && [ -n "$progress" ] && [ -n "$missing" ]; then
  total=0; while read -r range; do total=$((total + $(length "$range"))); done <<<"$missing"
  echo 0 >"$store/done"
  export SHOWN=1
  exec python3 "$progress" --total "$total" --unit frames --step '^(Preparing|Drawing|Joining|Making|Done)' --log "$store/render.log" \
    --count "echo \$((\$(cat '$store/done') + \$(find '$store' -path '*/captured-frames/*' -type f -newer '$store/done' 2>/dev/null | wc -l)))" -- "$0" "$@"
fi
while read -r range sign <&3; do
  [ -f "$store/$sign.mp4" ] && continue
  echo "Preparing $range"
  if [ ! -f "$store/$sign.raw.mp4" ]; then
    page=$build-stretch; opened=$store/frames
    takes_in=$(node "$here/only-stretch.mjs" "$build" "$page" "${range%-*}" "${range#*-}")
    [ ! -d "$opened" ] || rm -r "${opened:?}"
    echo "Drawing $range"
    (cd "$page" && ./node_modules/.bin/hyperframes render -o "$store/$sign.new.mp4" --fps "$fps" --crf 10 --video-frame-format png \
      --frames-cache-dir "$opened" --workers "${WORKERS:-1}" --start "${range%-*}" --end "${range#*-}" --sdr --quiet </dev/null)
    # A take that the renderer can't read leaves a blank window and no error: what it opened has to be what the page has.
    found=$(find "$opened" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial*' 2>/dev/null | wc -l)
    [ "$found" = "$takes_in" ] || { echo "$range: the page has $takes_in takes and the renderer opened $found"; exit 1; }
    [ ! -d "$opened" ] || rm -r "${opened:?}"; rm -r "${page:?}"
    mv "$store/$sign.new.mp4" "$store/$sign.raw.mp4"
  fi
  ffmpeg -nostdin -v error -y -i "$store/$sign.raw.mp4" -an -r "$fps" -c:v libx264 -preset faster -crf "$crf" "${colour[@]}" "$store/$sign.new.mp4"
  wanted=$(length "$range")
  [ "$(count "$store/$sign.new.mp4")" = "$wanted" ] || { echo "$range: frames are missing"; exit 1; }
  mv "$store/$sign.new.mp4" "$store/$sign.mp4"; rm "${store:?}/$sign.raw.mp4"
  echo $(($(cat "$store/done" 2>/dev/null || echo 0) + wanted)) >"$store/done"
done 3<<<"$stretches"
echo "Joining the stretches with the music"
while read -r _ sign; do echo "file '$store/$sign.mp4'"; done <<<"$stretches" >"$store/list.txt"
echo "$stretches" >"$store/last.txt"
# The page that drew them, without the takes, for `ADOPT`.
[ ! -d "$store/page" ] || rm -r "${store:?}/page"
mkdir "$store/page"
(cd "$build" && find . -path ./node_modules -prune -o -type f ! -name '*.mp4' ! -name '*.wav' -print0 | xargs -0 cp --parents -t "$store/page" && find assets -name '*.mp4' -print0 | xargs -0 sha1sum >"$store/page/takes.sha1")
ffmpeg -nostdin -v error -y -f concat -safe 0 -i "$store/list.txt" -i "$music" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 -movflags +faststart "$film"
[ -n "$light" ] || { echo "Done: $(count "$film") frames"; exit 0; }
echo "Making the light copy"
cd "$store"
rate=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$film" | awk -v mb="${LIGHT_MB:-27}" '{ printf "%d", mb * 8000 / $1 - 165 }')
for pass in 1 2; do
  if [ $pass = 1 ]; then out=(-an -f null /dev/null); else out=("${colour[@]}" -c:a aac -b:a 160k "$light"); fi
  ffmpeg -nostdin -v error -y -i "$film" -c:v libx264 -preset medium -b:v "${rate}k" -pass $pass "${out[@]}"
done
echo "Done: $(count "$film") frames"
