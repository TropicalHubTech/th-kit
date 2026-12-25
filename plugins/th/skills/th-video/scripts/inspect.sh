#!/usr/bin/env bash
# Looks at a finished film the way a reviewer does: the file, the sound, the pictures that repeat, and sheets to open.
# Usage: inspect.sh <film.mp4> <out folder> [t1,t2,... of the cuts, in seconds]
set -euo pipefail
export LC_ALL=C
film=$1 out=$2 cuts=${3:-}
mkdir -p "$out"
echo "== file"
ffprobe -v error -show_entries stream=codec_name,profile,width,height,pix_fmt,color_space,color_range,avg_frame_rate,nb_frames,sample_rate -show_entries format=duration,bit_rate,size -of compact "$film"
echo "== sound (wanted: -16 to -14 LUFS, peak up to -1 dBTP)"
ffmpeg -hide_banner -i "$film" -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|LRA|Peak):"
echo "== pictures equal to the one before, by second (still screens repeat; a moving one must not)"
ffmpeg -v error -i "$film" -an -vf "scale=960:-2,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=-" -f null - |
  awk -F'[:= ]+' '/pts_time/ { t = $NF } /YMAX/ { s = int(t); n[s]++; if ($NF <= 2) same[s]++; if (s > last) last = s }
    END { for (s = 0; s <= last; s++) printf "%d s: %d of %d%s", s, same[s], n[s], (s == last ? "\n" : " | ") }'
echo "== sheets in $out"
ffmpeg -v error -y -i "$film" -vf "fps=2,scale=640:-2,tile=4x6:padding=6" -frames:v 1 "$out/overview.png"
# The width of a phone: what cannot be read here was not said.
ffmpeg -v error -y -i "$film" -vf "fps=1,scale=360:-2,tile=4x3:padding=6" -frames:v 1 "$out/phone.png"
ffmpeg -v error -y -i "$film" -frames:v 1 "$out/first.png"
IFS=, read -ra list <<<"$cuts"
for cut in "${list[@]}"; do
  from=$(awk -v t="$cut" 'BEGIN { t -= 0.2; print (t < 0 ? 0 : t) }')
  ffmpeg -v error -y -ss "$from" -t 0.42 -i "$film" -vf "select='not(mod(n,2))',scale=640:-2,tile=4x3:padding=6" -fps_mode vfr -frames:v 1 "$out/cut-$cut.png"
done
ls "$out"
