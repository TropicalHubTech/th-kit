#!/usr/bin/env bash
# encode.sh <film> <music.wav> <out.mp4>: the frames of full/ and the music in one file, at -15 LUFS and under -1 dBTP.
set -euo pipefail
film=$1 music=$2 out=$3
target="loudnorm=I=-15:TP=-1.5:LRA=11"
measured=$(ffmpeg -hide_banner -nostats -i "$music" -af "$target:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
value() { sed -n "s/.*\"$1\" : \"\(.*\)\".*/\1/p" <<<"$measured"; }
sound="$target:measured_I=$(value input_i):measured_TP=$(value input_tp):measured_LRA=$(value input_lra):measured_thresh=$(value input_thresh):offset=$(value target_offset):linear=true,alimiter=limit=0.79:attack=2:release=60:level=false,aresample=48000"
ffmpeg -v error -stats_period 5 -progress - -y -framerate 60 -i "$film/full/%05d.jpg" -i "$music" -af "$sound" \
  -vf "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p" -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -c:v libx264 -preset medium -crf 18 -c:a aac -b:a 256k -shortest -movflags +faststart "$out" | grep --line-buffered '^frame='
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,duration -of csv=p=0 "$out"
ffmpeg -hide_banner -nostats -i "$out" -vn -af ebur128=peak=true -f null - 2>&1 | grep -E 'I:|Peak:' | tail -2
